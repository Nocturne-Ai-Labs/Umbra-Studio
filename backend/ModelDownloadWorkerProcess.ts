import type { ModelDownloadJob, ModelDownloadWorkerRequest, ModelDownloadWorkerResponse } from './ModelDownloadWorkerService';
import { downloadRemovals, downloadTransition, removeDownloadSlot, takeDownloadSlots } from './native/DownloadRuntime';
import { once } from 'node:events';
import { sameEntry, FileCheck } from './native/FileWorker';
import { downloadSnapshotTime, serializeDownloadSnapshot, streamModelDownload, transferFolder, transferReplay, transferGuard, transferFinish, publicationPhase, publishModelDownload } from './native/ModelTransfer';
import { readDownloadRequests, withDownloadReader } from './native/DownloadLifecycle';
import { basename, dirname, isAbsolute, join } from 'path';
import { isInsidePhysicalRoot } from './CanonicalCandidate';
import * as fs from 'fs/promises';
import { modelRecord, modelDownloadIdentity, checkModelDownloadReplay, modelDownloadOutcome, modelPreviewUrl } from './native/ModelArtifacts';
import { generationRules } from './native/GenerationRules';
import {
  downloadResponse, assertDownloadAdmission, downloadJobAction, downloadLength,
  downloadThumbnailExtension,
} from './native/DownloadRules';
import { randomUUID } from 'node:crypto';
import { copyFileExclusive } from './FsTransferCopy';
import { fetchModelDownload } from './ModelDownloadHttp';
import { fetchModelMedia } from './ModelManagerMediaHttp';
import { ModelDownloadJournal, downloadFileIdentity, type DownloadReceipt } from './ModelDownloadJournal';
import { describeModelDownload, MODEL_ARTIFACT_DIR, MODEL_SNAPSHOT_SUFFIX, reserveUniqueModelDownloadPath } from './ModelDownloadDestination';

const jobControllers = new Map<string, AbortController>();
const reservedDestinations = new Set<string>();
const DOWNLOAD_IDLE_TIMEOUT_MS = generationRules().downloadWorker(6, 0, 0, 0, 0, 0, 0, 0, 0);
const MODEL_THUMB_SUFFIX = '.umbra-model-thumb';
const journal = new ModelDownloadJournal(process.env.UMBRA_ROOT || '', () => {
  // No file mutation is safe once the recovery guard has been lost.
  console.error('[ModelDownloadWorker] Download journal connection lost. Recovery required.');
  process.exit(1);
});
const receipts = new Map<string, DownloadReceipt>();
const downloadQueue: Array<{ jobId: string; generation: string; allowedRootRealPath: string; civitaiToken: string; snapshot: unknown }> = [];
let activeDownloads = 0;

async function assertDestinationAllowed(path: string, allowedRootRealPath: string): Promise<string> {
  const actualPath = await fs.realpath(path);
  if (!isInsidePhysicalRoot(allowedRootRealPath, actualPath)) throw new Error('Download destination moved outside its model root');
  return actualPath;
}

async function ensureModelArtifactDir(destinationPath: string, allowedRootRealPath: string): Promise<string> {
  await assertDestinationAllowed(dirname(destinationPath), allowedRootRealPath);
  const artifactDir = join(dirname(destinationPath), MODEL_ARTIFACT_DIR);
  await fs.mkdir(artifactDir, { recursive: true });
  const stat = await fs.lstat(artifactDir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Model artifact folder is not a regular directory');
  await assertDestinationAllowed(artifactDir, allowedRootRealPath);
  return artifactDir;
}

async function writeResponse(response: ModelDownloadWorkerResponse) {
  if (!process.stdout.write(`${JSON.stringify(response)}\n`)) await once(process.stdout, 'drain');
}

async function saveSnapshotThumbnail(
  imageUrl: string,
  destinationPath: string,
  allowedRootRealPath: string,
  civitaiToken?: string,
  signal?: AbortSignal,
): Promise<string> {
  try {
    const rules = generationRules();
    const { bytes, mimeType } = await fetchModelMedia(imageUrl, civitaiToken, {
      maxBytes: rules.modelMediaControl(4, 2, 0, 0),
      timeoutMs: rules.modelMediaControl(4, 3, 0, 0),
      signal,
    });
    const extension = downloadThumbnailExtension(mimeType);
    if (!extension) return '';
    const artifactDir = await ensureModelArtifactDir(destinationPath, allowedRootRealPath);
    const thumbPath = join(artifactDir, `${basename(destinationPath)}${MODEL_THUMB_SUFFIX}${extension}`);
    signal?.throwIfAborted();
    await fs.writeFile(thumbPath, bytes, { flag: 'wx' });
    return thumbPath;
  } catch {
    return '';
  }
}

async function persistModelSnapshot(
  job: ModelDownloadJob,
  snapshotRaw: unknown,
  allowedRootRealPath: string,
  civitaiToken?: string,
  signal?: AbortSignal,
) {
  const snapshot = modelRecord(snapshotRaw);
  const savedAt = Date.now();
  const capturedAt = downloadSnapshotTime(snapshot, savedAt);
  if (!capturedAt) return;

  const imageUrl = await modelPreviewUrl(snapshot, 'download');
  const payload: Record<string, unknown> = {
    ...snapshot,
    file: modelRecord(snapshot.file),
    snapshotVersion: 1,
    source: 'civitai',
    capturedAt,
    savedAt,
    download: {
      destinationPath: job.destinationPath,
      destinationFolder: job.destinationFolder,
      modelType: job.modelType,
      fileName: basename(job.destinationPath),
      bytesTotal: job.bytesTotal,
      bytesDownloaded: job.bytesDownloaded,
      completedAt: savedAt,
    },
  };

  const artifactDir = await ensureModelArtifactDir(job.destinationPath, allowedRootRealPath);
  const snapshotPath = join(artifactDir, `${basename(job.destinationPath)}${MODEL_SNAPSHOT_SUFFIX}`);
  const thumbnailPath = imageUrl
    ? await saveSnapshotThumbnail(imageUrl, job.destinationPath, allowedRootRealPath, civitaiToken, signal)
    : '';

  await assertDestinationAllowed(artifactDir, allowedRootRealPath);
  await fs.writeFile(snapshotPath, serializeDownloadSnapshot(payload, thumbnailPath), { encoding: 'utf8', flag: 'wx' });
}

function toPublicJob({ job, generation }: DownloadReceipt) {
  return {
    ...job,
    generation,
    downloadUrl: '',
    progress: generationRules().transferProgress(job.progress, job.bytesDownloaded, job.bytesTotal),
  };
}

async function runDownload(receipt: DownloadReceipt, allowedRootRealPath: string, civitaiToken?: string, snapshotRaw?: unknown) {
  if (!downloadTransition(receipt, 'start')) return;
  const { job } = receipt;
  const { jobId } = job;
  const controller = new AbortController();
  jobControllers.set(jobId, controller);
  const current = () => receipts.get(jobId) === receipt && jobControllers.get(jobId) === controller;
  job.error = '';

  let targetPath = '';
  let tempPath = '';
  let failure: Error | undefined;
  let committed = false;
  let durable = false;
  let downloadTimedOut = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const stopIdleTimer = () => { if (idleTimer) clearTimeout(idleTimer); idleTimer = undefined; };
  controller.signal.addEventListener('abort', stopIdleTimer, { once: true });
  const waitForNetwork = () => {
    controller.signal.throwIfAborted();
    stopIdleTimer();
    idleTimer = setTimeout(() => {
      if (controller.signal.aborted) return;
      downloadTimedOut = true;
      controller.abort(new Error('Model download stalled: no network data for two minutes.'));
    }, DOWNLOAD_IDLE_TIMEOUT_MS);
  };
  try {
    const plan = await describeModelDownload(job.fileName, job.modelType);
    controller.signal.throwIfAborted();
    const requestedDir = job.useExactDestination ? job.destinationRoot : join(job.destinationRoot, plan.folder);
    const exactStat = job.useExactDestination ? await fs.stat(requestedDir) : null;
    if (transferFolder(!!job.useExactDestination, !!exactStat?.isDirectory()) === 2) {
      await assertDestinationAllowed(job.destinationRoot, allowedRootRealPath);
      await fs.mkdir(requestedDir, { recursive: true });
    }
    controller.signal.throwIfAborted();
    const destinationDir = await assertDestinationAllowed(requestedDir, allowedRootRealPath);
    job.destinationFolder = destinationDir;
    targetPath = await reserveUniqueModelDownloadPath(join(destinationDir, plan.name), reservedDestinations);
    controller.signal.throwIfAborted();
    tempPath = `${targetPath}.${randomUUID()}.part`;
    job.destinationPath = targetPath;
    receipt.partial = tempPath;
    receipt.directory = await assertDestinationAllowed(destinationDir, allowedRootRealPath);
    await journal.save(receipt);
    waitForNetwork();
    const response = await fetchModelDownload(job.downloadUrl, civitaiToken, controller.signal).finally(stopIdleTimer);
    const contentType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const rejected = downloadResponse(contentType, plan.binary, response.ok, !!response.body);
    if (rejected) {
      void response.body?.cancel().catch(() => undefined);
      if (rejected === 1) throw new Error('CivitAI download failed (' + response.status + ')');
      if (rejected === 2) throw new Error('CivitAI returned a ' + (contentType || 'document') + ' response instead of a model file');
      throw new Error('Download stream unavailable');
    }
    job.bytesTotal = downloadLength(response.headers.get('content-length'), response.headers.get('content-encoding'));
    const partialStat = await withDownloadReader(response.body!, controller.signal, async reader => {
      await assertDestinationAllowed(destinationDir, allowedRootRealPath);
      controller.signal.throwIfAborted();
      const fileHandle = await fs.open(tempPath, 'wx');
      try {
        receipt.partialIdentity = downloadFileIdentity(await fileHandle.stat({ bigint: true }));
        await journal.save(receipt);
        await streamModelDownload(job, {
          signal: controller.signal,
          wait: waitForNetwork,
          stop: stopIdleTimer,
          read: () => reader.read(),
          write: (value, offset, length) => fileHandle.write(value, offset, length),
          checkpoint: () => journal.save(receipt),
        });
        controller.signal.throwIfAborted();
        await fileHandle.sync();
        const stat = await fileHandle.stat({ bigint: true });
        receipt.phase = publicationPhase(receipt.phase, current(), 'synced', stat.size === BigInt(job.bytesDownloaded));
        receipt.partialIdentity = downloadFileIdentity(stat);
        await journal.save(receipt);
        return stat;
      } finally {
        await fileHandle.close();
      }
    });

    // A hard link publishes the finished file without replacing a late arrival.
    // Filesystems without link support use an exclusive copy instead.
    const expected = await publishModelDownload({
      signal: controller.signal,
      guard: async () => {
        await assertDestinationAllowed(destinationDir, allowedRootRealPath);
        const currentFile = await fs.lstat(tempPath, { bigint: true });
        transferGuard(current(), sameEntry(currentFile, partialStat, FileCheck.Snapshot), controller.signal);
      },
      link: async () => {
        await fs.link(tempPath, targetPath);
        return partialStat;
      },
      copy: () => copyFileExclusive(tempPath, targetPath, () => controller.signal.throwIfAborted(), async stat => {
        receipt.phase = publicationPhase(receipt.phase, current(), 'created', true);
        receipt.targetIdentity = downloadFileIdentity(stat);
        await journal.save(receipt);
      }, partialStat),
      created: () => receipt.phase === 'copying',
      reserve: async () => {
        const previous = targetPath;
        reservedDestinations.delete(previous.toLowerCase());
        targetPath = '';
        targetPath = await reserveUniqueModelDownloadPath(previous, reservedDestinations);
        controller.signal.throwIfAborted();
        job.destinationPath = targetPath;
        receipt.phase = publicationPhase(receipt.phase, current(), 'renamed', true);
        receipt.targetIdentity = undefined;
        await journal.save(receipt);
      },
    });
    committed = true;
    const installed = await fs.lstat(targetPath, { bigint: true });
    receipt.phase = publicationPhase(receipt.phase, current(), 'installed', sameEntry(installed, expected, FileCheck.Snapshot));
    receipt.targetIdentity = downloadFileIdentity(installed);
    await journal.save(receipt);
    await persistModelSnapshot(job, snapshotRaw, allowedRootRealPath, civitaiToken, controller.signal).catch((error) => {
      job.error = `Model saved, but metadata could not be saved: ${(error as Error).message}`;
    });
    // Thumbnail work can yield for a long time. If another writer replaced
    // the model meanwhile, leave the durable receipt and partial for recovery.
    await journal.verifyPublication(receipt);
    durable = true;
  } catch (error: any) {
    failure = error;
  } finally {
    stopIdleTimer();
    const aborted = controller.signal.aborted || String(failure?.name || '').toLowerCase() === 'aborterror';
    controller.abort();
    job.downloadUrl = '';
    try {
      const copying = receipt.phase === 'copying';
      const target = copying && await fs.lstat(targetPath).then(() => true, error => error.code !== 'ENOENT');
      const action = transferFinish(current(), committed, durable, copying, target);
      if (action < 0) throw new Error('Download job changed before settlement');
      if (action === 2) throw new Error('Publication needs recovery');
      const outcome = await modelDownloadOutcome(action === 1, aborted, downloadTimedOut);
      if (!current()) throw new Error('Download job changed before settlement');
      downloadTransition(receipt, 'settle', outcome.status);
      if (job.status !== 'completed') job.error = outcome.message || String(failure?.message || 'Download failed');
      await journal.cleanup(receipt);
      receipt.recoveryPending = false;
    } catch (error) {
      // If the planner was lost, retain the receipt and both files. Recovery
      // checks publication identity before deciding what can be removed.
      receipt.recoveryPending = true;
      if (downloadTransition(receipt, 'fault')) {
        job.error = 'Download state requires recovery. Check the destination before retrying.';
      } else {
        job.error = (job.error || 'Model saved.') + ' Partial cleanup needs attention: ' + (error as Error).message;
      }
    }
    try { if (current()) await journal.save(receipt); }
    catch {
      receipt.recoveryPending = true;
      console.error('[ModelDownloadWorker] Could not persist final download status; recovery record retained.');
    }
    if (targetPath) reservedDestinations.delete(targetPath.toLowerCase());
    if (jobControllers.get(jobId) === controller) jobControllers.delete(jobId);
  }
}

function drainDownloadQueue() {
  for (const next of takeDownloadSlots(downloadQueue, activeDownloads, receipts)) {
    const receipt = receipts.get(next.jobId)!;
    activeDownloads += 1;
    void runDownload(receipt, next.allowedRootRealPath, next.civitaiToken, next.snapshot)
      .finally(() => {
        activeDownloads -= 1;
        drainDownloadQueue();
      });
  }
}

async function pruneJobs(incoming = false, requested?: string[]) {
  const removed: string[] = [];
  const selected = downloadRemovals(receipts, jobControllers, incoming, requested);
  for (const receipt of selected) {
    const id = receipt.job.jobId;
    if (receipts.get(id) !== receipt) continue;
    await journal.remove(id);
    if (receipts.get(id) === receipt) receipts.delete(id);
    removed.push(id);
  }
  return removed;
}

async function handleRequest(request: ModelDownloadWorkerRequest) {
  switch (request.type) {
    case 'list': return { jobs: Array.from(receipts.values(), toPublicJob) };
    case 'dismiss': return { removed: await pruneJobs(false, request.payload.jobIds) };
    case 'start': {
      const payload = request.payload;
      const jobId = String(payload.jobId || '').trim();
      if (!jobId) throw new Error('Missing jobId');
      const identity = modelDownloadIdentity(payload);
      const prior = receipts.get(jobId);
      if (prior) {
        await checkModelDownloadReplay(identity, prior.identity);
        if (transferReplay(receipts.get(jobId) === prior, prior.job.status === 'completed', false)) {
          await journal.verifyPublication(prior);
          transferReplay(receipts.get(jobId) === prior, true, true);
        }
        return { job: toPublicJob(prior) };
      }
      const job: ModelDownloadJob = {
        jobId,
        status: 'queued',
        downloadUrl: String(payload.downloadUrl || '').trim(),
        fileName: String(payload.fileName || '').trim(),
        modelType: String(payload.modelType || '').trim(),
        destinationRoot: String(payload.destinationRoot || '').trim(),
        useExactDestination: payload.useExactDestination === true,
        destinationFolder: '',
        destinationPath: '',
        bytesTotal: 0,
        bytesDownloaded: 0,
        progress: 0,
        error: '',
        startedAt: 0,
        finishedAt: 0,
        cancelledAt: 0,
        createdAt: Date.now(),
      };

      const allowedRootRealPath = String(payload.allowedRootRealPath || '').trim();
      assertDownloadAdmission(job, isAbsolute(allowedRootRealPath), downloadQueue.length);

      await pruneJobs(true);
      const receipt: DownloadReceipt = { job, identity, generation: randomUUID(), phase: 'downloading', recoveryPending: true };
      await journal.save(receipt);
      receipts.set(jobId, receipt);
      downloadQueue.push({ jobId, generation: receipt.generation!, allowedRootRealPath, civitaiToken: String(payload.civitaiToken || '').trim(), snapshot: payload.snapshot });
      drainDownloadQueue();
      return { job: toPublicJob(receipt) };
    }
    case 'status': {
      const receipt = receipts.get(String(request.payload.jobId || '').trim());
      return { job: receipt ? toPublicJob(receipt) : null };
    }
    case 'cancel': {
      const jobId = String(request.payload.jobId || '').trim();
      const receipt = receipts.get(jobId);
      if (!receipt) return { success: false, error: 'Job not found' };
      const { job } = receipt;
      const controller = jobControllers.get(jobId);
      const action = downloadJobAction(job.status, controller, receipt.recoveryPending);
      if (action === 'abort') {
        controller!.abort();
      } else if (action === 'dequeue' && downloadTransition(receipt, 'dequeue')) {
        removeDownloadSlot(downloadQueue, receipt);
        job.error = 'Cancelled';
        job.downloadUrl = '';
        receipt.recoveryPending = false;
        try { await journal.save(receipt); }
        catch (error) {
          // Keep unacknowledged cancellations protected until restart.
          receipt.recoveryPending = true;
          throw error;
        }
      }
      return { success: true, job: toPublicJob(receipt) };
    }
    default:
      throw new Error('Unsupported request type');
  }
}

async function processLine(line: string) {
  // readDownloadRequests already trims and skips blank frames.
  let request: ModelDownloadWorkerRequest;
  try {
    request = JSON.parse(line);
  } catch (error: any) {
    return writeResponse({ id: 'unknown', ok: false, error: 'Invalid JSON: ' + (error?.message || 'parse error') });
  }
  const id = request?.id || 'unknown';
  try {
    return writeResponse({ id, ok: true, result: await handleRequest(request) });
  } catch (error: any) {
    return writeResponse({ id, ok: false, error: error?.message || 'Model download worker error', stack: error?.stack });
  }
}

let recovered: DownloadReceipt[];
try {
  recovered = await journal.recover();
} catch (error) {
  console.error('[ModelDownloadWorker]', error instanceof Error ? error.message : 'Unable to open recovery records');
  await journal.close();
  process.exit(2);
}
for (const receipt of recovered) {
  receipt.job.useExactDestination = true;
  receipts.set(receipt.job.jobId, receipt);
}
await pruneJobs();

await readDownloadRequests(process.stdin, processLine);
// Keep the last durable receipt if an in-flight transfer was interrupted.
if (!activeDownloads) await journal.close();
process.exit(0);
