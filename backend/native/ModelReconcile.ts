import * as fs from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { createGalleryPathAuthorizer, currentGalleryPathPolicy } from '../GalleryPathAccess';
import type { ModelIndexWorkerService } from '../ModelIndexWorkerService';
import { withModelAscii } from './DownloadRules';
import { leafIn, modelFileRevision, observeModelFiles, repairModelFiles } from './ModelFiles';
import { isSidecarPathMissing, planSidecarRepairs, type SidecarAssignment, type SidecarOwner } from './SidecarPlan';
import { generationRules } from './GenerationRules';
import { runBlood, withFileStream } from './BloodSession';

type Artifact = { oldPath: string; nextPath: string; revision: string };
type Thumb = { owner: string; modern: boolean; leaf: string };
type Payload = Record<string, unknown>;
type Plan = { moves: Array<{ leaf: string; modern: boolean; ordinal: number; target: string }> };
type Verdict = { status: number; message: string };
type Mutation = {
  roots: string[];
  key(path: string): string;
  rename(request: { oldFullPath: string; newFullPath: string; expectedRevision: string }): Promise<unknown>;
  index: Pick<ModelIndexWorkerService, 'invalidatePaths'>;
};
type Reconciliation = Mutation & {
  index: Pick<ModelIndexWorkerService, 'repairInventory' | 'invalidatePaths'>;
  metadata(path: string): Promise<Payload | null>;
  recovery?: {
    hash(path: string): Promise<string>;
    byHash(hash: string): Promise<Payload | null>;
    byName(path: string, hashes: string[]): Promise<Payload | null>;
    preview(path: string, snapshot: Payload): Promise<{ path: string; bytes: Uint8Array } | null>;
  };
};

const suffix = '.umbra-model.json';
const snapshotPath = (model: string) => join(dirname(model), '.umbra', basename(model) + suffix);
const stat = (path: string) => fs.lstat(path, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
  if (error.code !== 'ENOENT') throw error;
  return null;
});

// Fix the physical roots for one request, never cache an authorization.
// These host-only operations cannot acquire access through a remote grant.
async function scope(roots: string[]) {
  if (currentGalleryPathPolicy()) throw new Error('Invalid model artifact path');
  const authorize = await createGalleryPathAuthorizer(roots);
  const requirePath = async (path: string) => {
    if (!await authorize(path)) throw new Error('Invalid model artifact path');
  };
  const directory = async (path: string) => {
    const info = await stat(path);
    if (!info?.isDirectory() || info.isSymbolicLink()) return false;
    const [real, parent] = await Promise.all([authorize(path), fs.realpath(dirname(path)).catch(() => null)]);
    return !!real && !!parent && !relative(dirname(real), parent);
  };
  const regularFile = async (path: string) => {
    if (!await authorize(path)) return null;
    const file = await stat(path);
    return file?.isFile() && !file.isSymbolicLink() ? file : null;
  };
  const regular = async (path: string) => {
    if (basename(dirname(path)) === '.umbra' && !await directory(dirname(path))) return null;
    return regularFile(path);
  };
  const retained = async (folder: string, receipts: Pick<Artifact, 'oldPath' | 'revision'>[]) => {
    if (!await directory(folder)) return false;
    const allowed = await bounded(receipts, async row => dirname(row.oldPath) === folder && !!await authorize(row.oldPath));
    return allowed.every(Boolean) && runBlood<boolean>('model-reconcile', { action: 'retained', source: folder, receipts });
  };
  const discard = async (model: string, path: string, revision: string) => {
    const folder = dirname(snapshotPath(model));
    if (dirname(path) !== folder || !await directory(folder) || !await authorize(path)) return;
    await runBlood<boolean>('model-reconcile', {
      action: 'discard', source: folder, replacement: basename(model), receipts: [{ oldPath: path, revision }],
    });
  };
  const ensure = async (path: string) => {
    if (await directory(path)) return;
    await requirePath(path);
    await fs.mkdir(path, { recursive: true });
    if (!await directory(path)) throw new Error('Model artifact folder is not a regular directory');
  };
  return { authorize, requirePath, directory, regular, ensure, retained, discard, revision: async (path: string) => modelFileRevision(await regular(path)) };
}
type Access = Awaited<ReturnType<typeof scope>>;

async function bounded<T, U>(rows: T[], read: (row: T) => Promise<U>): Promise<U[]> {
  const result: U[] = [];
  for (let i = 0; i < rows.length; i += 8) result.push(...await Promise.all(rows.slice(i, i + 8).map(read)));
  return result;
}

async function artifactChecks(entries: Artifact[], access: Access, io: Mutation) {
  return bounded(entries, async row => {
    const { oldPath, nextPath, revision } = row;
    const key = io.key(nextPath);
    const folder = dirname(nextPath);
    const [target, source, directory] = await Promise.all([
      access.authorize(nextPath), access.authorize(oldPath), basename(folder) !== '.umbra' || access.directory(folder),
    ]);
    const allowed = !!target && !!source;
    return { key, allowed, directory, oldPath, nextPath, revision, sameKey: io.key(oldPath) === key };
  });
}

async function commitArtifact(row: Artifact, io: Mutation, access: Access) {
  const { oldPath, nextPath, revision } = row;
  if (!await access.authorize(nextPath) || await access.revision(oldPath) !== revision) {
    throw new Error('Artifact changed before transfer');
  }
  return io.rename({ oldFullPath: oldPath, newFullPath: nextPath, expectedRevision: revision });
}

export async function renameModelFiles(source: string, target: string, io: Mutation) {
  const access = await scope(io.roots);
  if (!await access.authorize(source) || !await access.authorize(target)) return { status: 403, message: 'Access denied' };
  const revision = modelFileRevision(await stat(source));
  if (!revision) return { status: 404, message: 'Source not found' };
  const groups = await observeModelFiles([source], access, basename(target));
  const artifacts = groups.get(source) ?? [];
  const checks = await artifactChecks([{ oldPath: source, nextPath: target, revision }, ...artifacts], access, io);
  const plan = await runBlood<Verdict>('model-reconcile', { action: 'rename', checks });
  if (plan.status !== 200) return plan;
  if (modelFileRevision(await stat(source)) !== revision) return { status: 409, message: 'Model source changed during rename' };
  const failures: string[] = [];
  try {
    await io.rename({ oldFullPath: source, newFullPath: target, expectedRevision: revision });
    const published = artifacts.length ? await access.revision(target) : null;
    for (const row of artifacts) {
      try {
        if (!published || await access.revision(target) !== published) throw new Error('Model changed after rename');
        if (basename(dirname(row.nextPath)) === '.umbra') await access.ensure(dirname(row.nextPath));
        await commitArtifact(row, io, access);
      } catch (error: any) {
        failures.push(basename(row.oldPath) + ': ' + (error?.message || 'Rename failed'));
      }
    }
  } finally {
    await io.index.invalidatePaths([source, target, dirname(source)]);
  }
  return { status: failures.length ? 409 : 200, message: failures.length
    ? 'Model renamed, but ' + failures.length + ' artifact(s) could not be renamed: ' + failures[0] : '', renamed: true };
}

async function prepareRepairs(rows: SidecarAssignment[], thumbnails: Map<string, Thumb[]>, io: Reconciliation, access: Access) {
  const folder = dirname(rows[0].model);
  const hidden = join(folder, '.umbra');
  const requests = [];
  const observations: { path: string; revision: string }[][] = [];
  for (const { model, source } of rows) {
    const thumbs = thumbnails.get(basename(source.ownerPath)) ?? [];
    const candidates = (await bounded(thumbs, async thumb => {
      const path = leafIn(thumb.modern ? hidden : folder, thumb.leaf);
      const revision = await access.revision(path);
      return revision ? { path, thumb, revision } : null;
    })).filter(row => row !== null);
    observations.push([source, ...candidates]);
    requests.push({
      source: basename(source.path), modern: dirname(source.path) === hidden,
      replacement: basename(model), thumbs: candidates.map(row => row.thumb),
    });
  }
  const plans = await runBlood<Plan[]>('model-reconcile', { action: 'plans', rows: requests });
  if (plans.length !== rows.length) throw new Error('Invalid model repair plans');
  const entries = plans.map(({ moves }, i) => moves.map(({ ordinal, leaf, modern, target }) => {
    const oldPath = leafIn(modern ? hidden : folder, leaf);
    const observed = observations[i][ordinal];
    if (!observed?.revision || observed.path !== oldPath) throw new Error('Invalid model artifact target');
    return { oldPath, nextPath: leafIn(hidden, target), revision: observed.revision };
  }));
  if (entries.some(group => group.length)) await access.ensure(hidden);
  const flat = await artifactChecks(entries.flat(), access, io);
  let start = 0;
  const checks = entries.map(group => {
    const offset = start;
    start += group.length;
    return { checks: flat.slice(offset, start) };
  });
  const verdicts = await runBlood<Verdict[]>('model-reconcile', { action: 'preflight', rows: checks });
  if (verdicts.length !== rows.length) throw new Error('Invalid model repair checks');
  return entries.map((group, i) => ({ entries: group, verdict: verdicts[i] }));
}

function sameArtifact(before: BigIntStats, actual: BigIntStats | null, move: boolean) {
  return !!actual && !!generationRules().reconcileRevision(+move, +(before.dev === actual.dev && before.ino === actual.ino),
    +(before.size === actual.size), +(before.birthtimeNs === actual.birthtimeNs), +(before.mtimeNs === actual.mtimeNs));
}

function identity(file: BigIntStats) {
  return { dev: String(file.dev), ino: String(file.ino), size: String(file.size), mtime: String(file.mtimeNs), kind: 'file' };
}

// A repair is one model and its companions. Earlier completed models are
// independent. Keep a reverse-order receipt even on a lost worker reply.
// Never authorize undo from a path alone or adopt a replacement's revision.
async function commitRepair(entries: Artifact[], owner: string, model: string, unchanged: () => Promise<boolean>,
  io: Reconciliation, access: Access, changed: Set<string>) {
  const commit = generationRules().reconcileCommit;
  const receipts: Artifact[] = [];
  const folder = dirname(entries[0].nextPath);
  const stable = async () => (await Promise.all([unchanged(), isSidecarPathMissing(owner), isSidecarPathMissing(model + suffix)])).every(Boolean);
  const conflict = 'Model artifact changed during repair';
  try {
    for (const { oldPath, nextPath, revision } of entries) {
      const before = await access.regular(oldPath);
      if (!before || modelFileRevision(before) !== revision) throw new Error(conflict);
      let attempted = false;
      let copied: string | null = null;
      try {
        copied = await withFileStream('model-proof', async lane => {
          const send = (body: object) => runBlood<boolean>('model-proof', body, { lane, timeoutMs: 120_000 });
          if (!await send({ source: oldPath, destination: nextPath, expected: identity(before) })) throw new Error(conflict);
          // Opening a cold stream can take time. Confirm ownership and
          // vacancy after the hold, immediately before the worker request.
          const [valid, free, directory, current] = await Promise.all([
            stable(), isSidecarPathMissing(nextPath), access.directory(dirname(nextPath)), access.revision(oldPath),
          ]);
          if (!commit(0, +valid | (+free << 1) | (+directory << 2) | (+(current === revision) << 3))) throw new Error(conflict);
          changed.add(oldPath);
          changed.add(nextPath);
          attempted = true;
          await io.rename({ oldFullPath: oldPath, newFullPath: nextPath, expectedRevision: revision });
          const published = await stat(nextPath);
          const copy = published && (published.dev !== before.dev || published.ino !== before.ino)
            ? await access.regular(nextPath) : null;
          if (copy && modelFileRevision(copy) !== modelFileRevision(published)) throw new Error(conflict);
          const verified = await send(copy ? identity(copy) : {});
          return verified && copy ? modelFileRevision(copy) : null;
        });
      } finally {
        // On Windows the original link may disappear only after Blood
        // closes its descriptor, including on a lost worker reply.
        const [after, missing] = await Promise.all([access.regular(nextPath), isSidecarPathMissing(oldPath)]);
        const token = modelFileRevision(after);
        if (attempted && token && commit(5, +missing | (+sameArtifact(before, after, true) << 1)
          | (+!!copied << 2) | (+(copied === token) << 3))) {
          receipts.push({ oldPath: nextPath, nextPath: oldPath, revision: token });
        }
      }
      if (receipts.at(-1)?.oldPath !== nextPath) throw new Error(conflict);
    }
    const [valid, retained] = await Promise.all([stable(), access.retained(folder, receipts)]);
    if (!valid || !retained) throw new Error(conflict);
  } catch (failure) {
    const stranded: string[] = [];
    for (const { oldPath, nextPath, revision } of receipts.reverse()) {
      try {
        if (!commit(1, +(await access.revision(oldPath) === revision) | (+await isSidecarPathMissing(nextPath) << 1)
          | (+!!await access.authorize(nextPath) << 2))) throw new Error(conflict);
        await io.rename({ oldFullPath: oldPath, newFullPath: nextPath, expectedRevision: revision });
      } catch { stranded.push(basename(oldPath)); }
    }
    if (stranded.length) throw new Error('Model repair interrupted; changed artifacts retained: ' + stranded.join(', '), { cause: failure });
    throw failure;
  }
}

// Keep the full payload on the host. No prompt, preview URL or credential
// is sent to the planner. The revision check also covers the media wait.
async function createRecoveryArtifact(model: string, path: string, bytes: string | Uint8Array, access: Access) {
  const file = await fs.open(path, 'wx');
  let owner;
  try {
    await file.writeFile(bytes);
    owner = await file.stat({ bigint: true });
  } catch (error) {
    const partial = modelFileRevision(await file.stat({ bigint: true }).catch(() => null));
    await file.close().catch(() => undefined);
    if (partial) await access.discard(model, path, partial).catch(() => undefined);
    throw error;
  }
  await file.close();
  // Windows may set the final write time on close. Only retain the
  // path's final revision after matching it to the still-open observation.
  const actual = await access.regular(path);
  if (!sameArtifact(owner, actual, false)) throw new Error('Model artifact changed during recovery');
  return modelFileRevision(actual)!;
}

function previewMatches(path: string, model: string, directory: string, authorized: boolean, current: boolean) {
  const leaf = basename(path);
  const owner = basename(model);
  const flags = +(dirname(path) === directory) | (+leaf.startsWith(owner) << 1) | (+authorized << 2) | (+current << 3);
  // Only the suffix goes to Blood. Include an extra byte to reject overlong names.
  return !!withModelAscii(leaf.slice(owner.length, owner.length + 32), (p, n) => generationRules().reconcilePreview(1, flags, p, n));
}

async function recoverSnapshot(
  model: string, hashes: string[], current: () => Promise<boolean>, unchanged: () => Promise<boolean>,
  previews: Thumb[], io: Reconciliation, access: Access, changed: Set<string>,
) {
  const { reconcileRecovery: decide, reconcilePreview, reconcileCommit } = generationRules();
  const recovery = io.recovery;
  let cursor = 0;
  let action = decide(cursor, hashes.length, +!!recovery, 1, 0);
  if (!recovery || !action || !await current()) return '';
  let result: Payload | null = null;
  while (action === 1 || action === 2) {
    result = await (action === 1 ? recovery.byHash(hashes[cursor]) : recovery.byName(model, hashes)).catch(() => null);
    if (!result) cursor++;
    action = decide(cursor, hashes.length, 1, +await current(), +!!result);
  }
  if (!result || !action) return '';
  // A provider may return a shared cached response for several models.
  const snapshot = { ...result };
  const local = await io.metadata(model).catch(() => null);
  if (!await current()) return '';
  const path = snapshotPath(model);
  const directory = dirname(path);
  const parent = dirname(model);
  let hasPreview = false;
  for (const row of previews) {
    if (await access.regular(leafIn(row.modern ? directory : parent, row.leaf))) { hasPreview = true; break; }
  }
  const download = snapshot.download;
  const patch = reconcilePreview(0, +!!(local && Object.keys(local).length) | (+(snapshot.metadata == null) << 1)
    | (+!!(download && typeof download === 'object' && !Array.isArray(download)) << 2)
    | (+!!snapshot.snapshotVersion << 3) | (+!!snapshot.source << 4) | (+hasPreview << 5), 0, 0);
  if (patch & 1) snapshot.localMetadata = local;
  if (patch & 2) snapshot.metadata = local;
  const image = patch & 32 ? await recovery.preview(model, snapshot).catch(() => null) : null;
  if (!await current()) return '';
  await access.ensure(directory);
  const payload: Payload = {
    ...snapshot, snapshotVersion: patch & 8 ? 1 : Number(snapshot.snapshotVersion),
    source: patch & 16 ? 'civitai' : String(snapshot.source),
    savedAt: Date.now(), download: {
      ...(patch & 4 ? download as object : {}),
      destinationPath: model, destinationFolder: parent, fileName: basename(model),
    },
  };
  let preview: string | null = null;
  let receipt: string | null = null;
  let saved = false;
  const previewReceipt = () => image && preview ? [{ oldPath: image.path, revision: preview }] : [];
  const discard = async (file: string, revision: string | null) => {
    if (revision && reconcileCommit(4, +saved | (+(await access.revision(file) === revision) << 1))) {
      await access.discard(model, file, revision).catch(() => undefined);
    }
  };
  try {
    const [allowed, valid] = image && dirname(image.path) === directory
      ? await Promise.all([access.authorize(image.path), current()]) : [null, false];
    if (image && previewMatches(image.path, model, directory, !!allowed, valid)) {
      try {
        preview = await createRecoveryArtifact(model, image.path, image.bytes, access);
        payload.localThumbnailPath = image.path;
        changed.add(image.path);
      } catch { /* A preview is optional. Never replace an existing image. */ }
    }
    const content = JSON.stringify(payload, null, 2);
    const [media, free, allowedPath] = await Promise.all([
      access.retained(directory, previewReceipt()), current(), access.authorize(path),
    ]);
    if (!allowedPath) throw new Error('Invalid model artifact path');
    if (!reconcileCommit(2, +!!allowedPath | (+free << 1) | (+media << 2))) return '';
    receipt = await createRecoveryArtifact(model, path, content, access);
    changed.add(path);
    const [same, legacyFree, kept] = await Promise.all([
      unchanged(), isSidecarPathMissing(model + suffix),
      access.retained(directory, [{ oldPath: path, revision: receipt }, ...previewReceipt()]),
    ]);
    saved = !!reconcileCommit(3, +same | (+legacyFree << 1) | (+kept << 2) | (+!!receipt << 3));
    return saved ? (action === 3 ? 'hash' : 'name') : '';
  } finally {
    if (!saved) {
      await discard(path, receipt);
      if (image) await discard(image.path, preview);
    }
  }
}

// Hold only the lightweight inventory and revisions. Reconciliation never
// re-enumerates either directory per model or keeps every snapshot open.
export async function reconcileModelFolder(path: string, io: Reconciliation) {
  const access = await scope(io.roots);
  await access.requirePath(path);
  const info = await fs.stat(path).catch(async (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    await fs.mkdir(path, { recursive: true });
    return fs.stat(path);
  });
  const folder = info.isDirectory() ? path : dirname(path);
  const hidden = join(folder, '.umbra');
  await access.requirePath(hidden);
  const inventory = await io.index.repairInventory(folder, await access.directory(hidden));
  const plan = await repairModelFiles({ models: inventory.models, snapshots: inventory.snapshots }, info.isFile() ? basename(path) : '');
  const paths = plan.models.map(name => leafIn(folder, name));
  const thumbnails = Map.groupBy(inventory.thumbnails, row => row.owner);
  const owners = (await bounded(plan.owners, async ({ index, name }): Promise<SidecarOwner | null> => {
    const source = join(folder, inventory.snapshots[index]);
    const file = await access.regular(source);
    const revision = modelFileRevision(file);
    const ownerPath = leafIn(folder, name);
    return revision && file ? { path: source, ownerPath, ownerKey: io.key(ownerPath), revision, bytes: Number(file.size) } : null;
  })).filter(row => row !== null);
  const repairs = planSidecarRepairs(owners, paths, {
    prepare: rows => prepareRepairs(rows, thumbnails, io, access),
    readMetadata: file => io.metadata(file).catch(() => null),
    diskHash: io.recovery ? async file => await access.regular(file) ? io.recovery!.hash(file).catch(() => '') : '' : undefined,
    revision: access.revision,
    available: async model => (await Promise.all([
      isSidecarPathMissing(snapshotPath(model)), isSidecarPathMissing(model + suffix),
    ])).every(Boolean),
  });
  const changed = new Set([folder, hidden]);
  let repaired = 0;
  let recovered = 0;
  let recoveredByName = 0;
  try {
    for await (const { modelFullPath: model, candidateHashes, local, current, unchanged } of repairs) {
      if (local) {
        const plan = local.prepared;
        if (!plan) throw new Error('Missing model repair plan');
        if (plan.verdict.status !== 200) throw new Error(plan.verdict.message);
        if (plan.entries.length && await local.canMove()) {
          await commitRepair(plan.entries, local.ownerPath, model, unchanged, io, access, changed);
          local.moved();
          repaired++;
          continue;
        }
      }
      const by = await recoverSnapshot(model, candidateHashes, current, unchanged, thumbnails.get(basename(model)) ?? [], io, access, changed);
      if (by) recovered++;
      if (by === 'name') recoveredByName++;
    }
    return { success: true, repaired, recovered, recoveredByName, scanned: paths.length };
  } finally {
    // A lost acknowledgement or late conflict may follow a completed move.
    await io.index.invalidatePaths(Array.from(changed));
  }
}

