import { spawn } from 'node:child_process';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RequestBodyTooLargeError } from '../BoundedRequestBody';
import { captionMediaIdentity } from '../DatasetCaptionSources';
import { writeDatasetConceptSettings } from '../DatasetConceptSettingsFile';
import { withDatasetConceptLocks, DatasetLockError } from '../DatasetConceptLock';
import type { createCaptionJobs } from '../DatasetTaggingProgress';
import { copyFileExclusive } from '../FsTransferCopy';
import {
  autoCaptionOwner, captionOptions, captionSnapshots, createCaptionBatch, planFlatCaptions,
  prependDatasetCaptions, publishAutoCaptions, type AutoCaptionWrite, type FlatCaptionPlan,
} from '../native/CaptionRules';
import type { createCaptionRuntime } from '../native/CaptionRuntime';
import { CoreError } from '../native/CoreError';
import { datasetSelection } from '../native/DatasetSelection';
import { captionSelection, captionSelectionIssue, collectCaptionResults } from '../native/MetadataCaption';
import {
  captionFolder, captionHelper, captionReceipt, captionRequest, captionWork, flatRequest, helperOutcome,
} from '../native/AutoTagPolicy';

type Runtime = ReturnType<typeof createCaptionRuntime>;
type Launch = (command: string, args: string[], cwd: string, report: (message: string) => void) => Promise<number | null>;
interface Host {
  root: string;
  json(data: unknown, status?: number): Response;
  readJsonObject(req: Request, allowEmpty: boolean, limit: number): Promise<Record<string, unknown> | null>;
  resolveDatasetPathSafe(dataset: string): Promise<string | null>;
  resolveDatasetConceptPathSafe(dataset: string, concept: string): Promise<string | null>;
  pathAccessible(path: string): Promise<boolean>;
  describe(filename: string, sibling: string): string;
  progress: ReturnType<typeof createCaptionJobs>;
  catalog: Parameters<typeof createCaptionBatch>[1];
  tag: Runtime['runTaggerBatch'];
  natural: Runtime['caption'];
  python: Runtime['getPythonCommandCandidates'];
  notify(event: 'caption_progress' | 'caption_complete', data: object): void;
  launch?: Launch;
}

const launch: Launch = (command, args, cwd, report) => {
  const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  return new Promise((resolve, reject) => {
    child.stdout.on('data', chunk => report(chunk.toString().trim()));
    child.stderr.on('data', chunk => report(chunk.toString().trim()));
    child.once('error', reject);
    child.once('close', resolve);
  });
};

async function mediaHash(directory: string, filename: string, signal: AbortSignal) {
  return (await captionMediaIdentity(directory, filename, signal)).sha256;
}

async function checkOwner(directory: string, expected: string) {
  if (await autoCaptionOwner(directory) !== expected) throw new DatasetLockError();
}

// Only the helper's private directory receives an unrestricted .txt writer.
// Verify ownership before consuming or removing it, including after errors.
async function temporaryFolder() {
  const path = await fs.mkdtemp(join(tmpdir(), 'umbra-caption-'));
  const owner = await fs.lstat(path, { bigint: true });
  const matches = async () => {
    const current = await fs.lstat(path, { bigint: true }).catch(() => null);
    return current?.isDirectory() && current.dev === owner.dev && current.ino === owner.ino
      && current.birthtimeNs === owner.birthtimeNs;
  };
  return {
    path,
    async check() { if (!await matches()) throw new DatasetLockError(); },
    async close() { if (await matches()) await fs.rm(path, { recursive: true, force: true }); },
  };
}

export function createDatasetAutoTagRoutes(host: Host) {
  const { json, pathAccessible } = host;
  let active = 0;
  function failure(req: Request, error: any) {
    if (req.signal.aborted) return new Response(null, { status: 499 });
    return json({ error: error.message }, error instanceof CoreError ? error.status
      : error instanceof RequestBodyTooLargeError ? 413 : 500);
  }

  async function tag(req: Request) {
    const signal = req.signal;
    let release: (() => void) | undefined;
    try {
      const { body, dataset, concept } = captionRequest(await host.readJsonObject(req, false, 512 * 1024));
      const directory = captionFolder(await host.resolveDatasetConceptPathSafe(dataset, concept), false);
      const check = async () => {
        signal.throwIfAborted();
        if (await host.resolveDatasetConceptPathSafe(dataset, concept) !== directory) throw new DatasetLockError();
      };
      return await withDatasetConceptLocks([directory], async () => {
        captionFolder(directory, false, await pathAccessible(directory));
        await check();
        const owner = await autoCaptionOwner(directory);
        const options = await captionOptions(body);
        const { captionMode } = options;
        const selection = captionSelection(options, body.images);
        if ('error' in selection) return json({ error: selection.error }, 400);
        const { images, siblings, missing } = await datasetSelection(directory, 'caption', selection.requested);
        const issue = captionSelectionIssue(images, siblings, missing, host.describe);
        if (issue) return json({ error: issue.error }, issue.status);
        signal.throwIfAborted();
        const slot = host.progress.begin(body.progressId, images.length, options.preserveExisting, captionMode === 'natural');
        if (slot.status !== 200) return json({ error: slot.error }, slot.status);
        const { progress, mode } = slot;
        release = slot.release;
        const work = captionWork(mode, body.persistSettings);
        if (work.persist) {
          await check();
          await checkOwner(directory, owner);
          signal.throwIfAborted();
          await writeDatasetConceptSettings(directory, concept, { ...options, triggerTags: String(body.triggerTags ?? ''),
            prependTags: String(body.prependTags ?? '') }).catch(error => {
            console.warn('[Datasets] Failed to persist concept auto-tag settings:', error);
          });
        }

        // Pin all versions before launching. A snapshot read after the model
        // returned would silently accept a concurrent manual edit.
        signal.throwIfAborted();
        await checkOwner(directory, owner);
        const snapshots = await captionSnapshots(directory, images);
        const hashes = new Map<string, string>();
        if (work.verifyMedia) for (const name of images) hashes.set(name, await mediaHash(directory, name, signal));
        await check();
        if (work.verifyMedia) await checkOwner(directory, owner);
        signal.throwIfAborted();
        let collecting = true;
        const model = await collectCaptionResults(mode, options, directory, images,
          entry => { if (collecting && !signal.aborted) slot.onProgress(entry); }, host.tag, host.natural);
        collecting = false;
        await check();
        progress.phase = 'Saving captions';
        const plans = await createCaptionBatch(options, host.catalog)(images.map(filename => {
          const row = snapshots.get(filename);
          const tagged = model.taggerResults?.get(filename);
          const natural = model.naturalCaptionResults.get(filename);
          return {
            existing: row?.caption ?? '', natural: natural?.caption, result: tagged?.result,
            sourceError: row?.captionRevision ? '' : row?.captionSourceError || 'Image not found.',
            missingResult: !tagged?.result, tagError: tagged?.error || '',
            resultError: String(tagged?.result?.error || ''), naturalError: natural?.error || '',
          };
        }), signal, model.batchError);

        const writes: AutoCaptionWrite[] = [];
        for (const [index, filename] of images.entries()) {
          signal.throwIfAborted();
          progress.filename = filename;
          const plan = plans[index];
          const row: AutoCaptionWrite = { filename, expected: snapshots.get(filename)?.captionRevision || '' };
          if ('error' in plan) row.error = plan.error;
          else {
            row.caption = plan.caption;
            if (work.verifyMedia) {
              row.before = hashes.get(filename);
              try { row.after = await mediaHash(directory, filename, signal); }
              catch (error: any) { row.error = error?.message || 'Caption update failed'; }
            }
          }
          writes.push(row);
          if (!work.verifyMedia) {
            progress.completed = writes.length;
            if (row.error) progress.failed++;
          }
        }
        const report = await publishAutoCaptions(directory, owner, work.method, writes, signal, undefined, check);
        const results = images.map((filename, index) => captionReceipt(filename, plans[index], report.errors.get(filename)));
        Object.assign(progress, { phase: 'Complete', completed: images.length, failed: report.errors.size });
        return json({ success: true, dataset, concept, captionMode, total: images.length,
          updated: report.updated, failed: report.errors.size, results });
      });
    } catch (error) { return failure(req, error); }
    finally { release?.(); }
  }

  async function legacy(req: Request) {
    const signal = req.signal;
    try {
      const { body, dataset } = captionRequest(await host.readJsonObject(req, false, 512 * 1024), true);
      const directory = captionFolder(await host.resolveDatasetPathSafe(dataset), true);
      const { prepend, method, prefix, selected } = flatRequest(body);
      const check = async () => {
        if (await host.resolveDatasetPathSafe(dataset) !== directory) throw new DatasetLockError();
      };
      return await withDatasetConceptLocks([directory], async () => {
        signal.throwIfAborted();
        await check();
        captionFolder(directory, true, await pathAccessible(directory));
        if (prepend) {
          const processed = await prependDatasetCaptions(directory, selected, prefix, signal, check);
          return json({ success: true, message: 'Prepended tags to ' + processed + ' caption files', method, processed });
        }

        // Keep the asynchronous legacy protocol while isolating its side
        // effects. The helper is optional and never receives the dataset path.
        const previous = active++;
        let folder: Awaited<ReturnType<typeof temporaryFolder>> | undefined;
        let accepted = false;
        try {
          const plan = await planFlatCaptions(directory, method, selected, prefix, previous);
          const script = join(host.root, 'Tools', 'caption_models.py');
          const installed = (await fs.lstat(script).catch(() => null))?.isFile() ?? false;
          const python = await captionHelper(installed, () => host.python());
          folder = await temporaryFolder();
          const scratch = folder;
          const workspaceOwner = await autoCaptionOwner(scratch.path);
          const guard = async () => { await check(); await scratch.check(); };
          const work: AutoCaptionWrite[] = [];
          await guard();
          await checkOwner(directory, plan.owner);
          for (const target of plan.targets) {
            signal.throwIfAborted();
            const source = join(directory, target.filename);
            const current = await fs.lstat(source, { bigint: true });
            if (!current.isFile() || Number(current.size) !== target.size) throw new DatasetLockError();
            await copyFileExclusive(source, join(scratch.path, target.filename), copied => {
              signal.throwIfAborted();
              if (copied > target.size) throw new DatasetLockError();
            }, undefined, current);
            work.push({ filename: target.filename, expected: target.expected,
              before: await mediaHash(scratch.path, target.filename, signal) });
          }
          await guard();
          await checkOwner(directory, plan.owner);
          signal.throwIfAborted();
          const args = [...python.prefixArgs, script, scratch.path, ...plan.args];
          const process = (host.launch ?? launch)(python.command, args, host.root,
            message => host.notify('caption_progress', { message }));
          accepted = true;
          void complete(process, plan, work, directory, scratch, workspaceOwner, guard);
          return json({ success: true, message: method + ' captioning started', method });
        } finally {
          if (!accepted) { active--; await folder?.close(); }
        }
      });
    } catch (error) { return failure(req, error); }
  }

  // An accepted asynchronous job outlives its HTTP response. Reacquire
  // the dataset reservation before committing and acknowledge only after
  // the writer has checked all original revisions.
  async function complete(
    process: Promise<number | null>, plan: FlatCaptionPlan, work: AutoCaptionWrite[], directory: string,
    scratch: Awaited<ReturnType<typeof temporaryFolder>>, workspaceOwner: string, check: () => Promise<void>,
  ) {
    let code: number | null = 1;
    try {
      code = await process;
      if (helperOutcome(code).publish) await withDatasetConceptLocks([directory], async () => {
        await check();
        await checkOwner(directory, plan.owner);
        const signal = new AbortController().signal;
        for (const row of work) {
          try { row.after = await mediaHash(directory, row.filename, signal); }
          catch (error: any) { row.error = error?.message || 'Image changed during captioning.'; }
        }
        const result = await publishAutoCaptions(directory, plan.owner, 'legacy', work,
          signal, { workspace: scratch.path, workspaceOwner }, check);
        const outcome = helperOutcome(code, result.errors.size);
        code = outcome.code;
        if (outcome.failed) {
          host.notify('caption_progress', { message: result.errors.size + ' captions could not be saved.' });
        }
      });
    } catch (error: any) {
      code = helperOutcome(code, undefined, true).code;
      host.notify('caption_progress', { message: error?.message || 'Caption update failed' });
    } finally {
      await scratch.close().catch(error => console.warn('[Auto-Caption] Temporary cleanup failed:', error));
      active--;
      host.notify('caption_complete', { code, method: plan.method });
    }
  }

  return { tag, legacy };
}
