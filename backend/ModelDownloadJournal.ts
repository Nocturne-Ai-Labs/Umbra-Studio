import { downloadDirectory, downloadMatches, downloadTransition } from './native/DownloadRuntime';
import { modelDownloadRecovery } from './native/ModelArtifacts';
import { BloodDownloads } from './native/BloodDownloads';
import { runBlood } from './native/BloodSession';
import { studioDatabasePath } from './StudioDatabase';
import type { BigIntStats } from 'node:fs';
import * as fs from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import type { ModelDownloadJob } from './ModelDownloadWorkerService';

type Identity = { dev: string; ino: string; birth: string; size: string; mtime: string };
export type DownloadReceipt = {
  job: ModelDownloadJob;
  identity?: string;
  generation?: string;
  phase: 'downloading' | 'ready' | 'copying' | 'published';
  directory?: string;
  partial?: string;
  partialIdentity?: Identity;
  targetIdentity?: Identity;
  recoveryPending?: boolean;
};

export function downloadFileIdentity(stat: BigIntStats): Identity {
  if (!stat.isFile()) throw new Error('Download path is not a regular file');
  return { dev: String(stat.dev), ino: String(stat.ino), birth: String(stat.birthtimeNs), size: String(stat.size), mtime: String(stat.mtimeNs) };
}

async function identity(path: string): Promise<Identity | null> {
  try { return downloadFileIdentity(await fs.lstat(path, { bigint: true })); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
}

// The worker alone can mutate files under the journal guard. Blood checks
// bytes in bounded windows, and the worker rechecks both identities before
// accepting a published file or discarding a verified incomplete copy.
async function inspectCopy(source: string, target: string, partialSize: string, targetSize: string) {
  type Comparison = { result: 'more' | 'published' | 'incomplete'; offset: string };
  let offset = '0';
  for (;;) {
    const check = await runBlood<Comparison>('download-plan', {
      action: 'compare', directory: dirname(source), partial: basename(source), name: basename(target),
      partialSize, targetSize, offset,
    }, { timeoutMs: 120_000 });
    if (check.result !== 'more') return check.result;
    offset = check.offset;
  }
}

function aliasesTarget(receipt: DownloadReceipt) {
  const path = receipt.job.destinationPath;
  return process.platform === 'win32' ? path.toLowerCase() === receipt.partial?.toLowerCase() : path === receipt.partial;
}

export class ModelDownloadJournal {
  private readonly store: BloodDownloads;

  constructor(runtimeRoot: string, onLost: () => void) {
    if (!runtimeRoot) throw new Error('Model download worker requires an explicit runtime root');
    this.store = new BloodDownloads(dirname(studioDatabasePath(runtimeRoot)), onLost);
  }

  save(receipt: DownloadReceipt) {
    // Keep signed URLs off the pipe as well as out of durable records.
    return this.store.save(receipt.job.jobId, { ...receipt, job: { ...receipt.job, downloadUrl: '' } });
  }

  async list(): Promise<DownloadReceipt[]> {
    return (await this.store.list()).map(row => {
      const value = row as DownloadReceipt;
      if (!value.job?.jobId || !['downloading', 'ready', 'copying', 'published'].includes(value.phase)) {
        throw new Error('Invalid download recovery record; records and files were retained');
      }
      return value;
    });
  }

  remove(jobId: string) { return this.store.remove(jobId); }

  async verifyPublication(receipt: DownloadReceipt) {
    const { destinationPath } = receipt.job;
    if (!receipt.directory || !destinationPath || receipt.phase !== 'published'
      || await fs.realpath(dirname(destinationPath)).catch(() => null) !== receipt.directory
      || !downloadMatches(await identity(destinationPath), receipt.targetIdentity, 'published', receipt.phase)) {
      throw new Error('Download job ID refers to a changed or missing model. Check the destination before retrying.');
    }
  }

  async cleanup(receipt: DownloadReceipt): Promise<void> {
    if (!receipt.partial) return;
    if (!receipt.directory || !downloadDirectory(await fs.realpath(dirname(receipt.partial)) === receipt.directory, aliasesTarget(receipt))) {
      throw new Error(`Download directory changed; inspect retained partial: ${receipt.partial}`);
    }
    const current = await identity(receipt.partial);
    if (!current) return;
    const owned = downloadMatches(current, receipt.partialIdentity, 'cleanup', receipt.phase);
    if (!owned) throw new Error(`Unverified partial retained: ${receipt.partial}`);
    await fs.unlink(receipt.partial);
  }

  async recover(): Promise<DownloadReceipt[]> {
    await this.store.open();
    const receipts = await this.list();
    for (const receipt of receipts) {
      if (!downloadTransition(receipt, 'inspect')) continue;
      try {
        let partial: Identity | null = null;
        let target: Identity | null = null;
        if (receipt.partial) {
          if (!receipt.directory || !downloadDirectory(await fs.realpath(dirname(receipt.partial)) === receipt.directory
            && dirname(receipt.job.destinationPath) === dirname(receipt.partial), aliasesTarget(receipt))) {
            throw new Error('Download directory changed; files retained');
          }
          partial = await identity(receipt.partial);
          target = await identity(receipt.job.destinationPath);
        }
        const decision = await modelDownloadRecovery({
          phase: receipt.phase, status: receipt.job.status, hasPartial: Boolean(receipt.partial), hasTarget: Boolean(target),
          linked: downloadMatches(target, receipt.partialIdentity, 'snapshot'), published: downloadMatches(target, receipt.targetIdentity, 'snapshot'),
          owned: downloadMatches(target, receipt.targetIdentity, 'identity') && downloadMatches(partial, receipt.partialIdentity, 'snapshot'),
        });
        let published = decision === 'published';
        if (decision === 'compare') {
          if (!partial || !target || !receipt.partial) throw new Error('Unverified copy retained.');
          const result = await inspectCopy(receipt.partial, receipt.job.destinationPath, partial.size, target.size);
          if (await fs.realpath(dirname(receipt.partial)) !== receipt.directory
            || !downloadMatches(await identity(receipt.partial), partial, 'snapshot')
            || !downloadMatches(await identity(receipt.job.destinationPath), target, 'snapshot')) throw new Error('Files changed during recovery. Both retained.');
          if (result === 'published') published = true;
          else if (result === 'incomplete') await fs.unlink(receipt.job.destinationPath);
          else throw new Error('Unverified copy retained. Check the destination.');
        }
        if (published) {
          if (!target || !receipt.directory || await fs.realpath(dirname(receipt.job.destinationPath)) !== receipt.directory
            || !downloadMatches(await identity(receipt.job.destinationPath), target, 'snapshot')) throw new Error('Published model changed or is missing; check the destination');
          receipt.targetIdentity = target;
          receipt.phase = 'published';
          downloadTransition(receipt, 'recover', 'published');
          receipt.job.error = '';
          await this.save(receipt);
        } else if (downloadTransition(receipt, 'recover', decision)) {
          receipt.job.error = 'Download interrupted. Partial data was discarded; retry the download from its model page.';
        }
        await this.cleanup(receipt);
        receipt.recoveryPending = false;
      } catch (error) {
        receipt.recoveryPending = true;
        receipt.job.status = 'failed';
        receipt.job.error = `Download recovery needs attention: ${(error as Error).message}`;
      }
      receipt.job.finishedAt ||= Date.now();
      await this.save(receipt);
    }
    return receipts;
  }

  close() { return this.store.close(); }
}
