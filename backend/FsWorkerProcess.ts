import { workerLines, moveRetry, transferOperation, TransferMethod, workerPlan } from './native/FileWorker';
import { projectWorkerRows, workerPaths, transferReporter, WorkerPages, type FileListing } from './native/FsWorkerResults';
import { partitionScan, WorkerScans, ScanQueue } from './native/FsScan';
import { ScanDispatch } from './native/FileWorkerRules';
import type { FsWorkerRequest, FsWorkerResponse, FsPayload } from './FsWorkerService';
import { generationRules } from './native/GenerationRules';
import { join, basename, dirname, resolve } from 'path';
import * as fs from 'fs/promises';
import { workerListPolicy } from './native/GalleryPolicy';
import { galleryNameCollator as progressiveNameCollator, planGalleryInventory } from './native/GalleryPlan';
import { listingWeight, workerRoute } from './native/FsBrowse';
import { discardListingIndex, ListingCache, openListingIndex, orderListingTree, readListingWindow, type ListingIndex } from './native/GalleryListing';
import { recycleTarget, type RecycleTarget } from './native/SystemRecycle';
import { runBlood, drainBloodSessions } from './native/BloodSession';
import { prepareStudioDatabase } from './native/BloodCore';
import { GalleryDb } from '../gallery/GalleryDb';
import { copyTreeExclusive, moveTreeExclusive, moveEntryExclusive, type TransferStamp } from './FsTransferCopy';
import { renameWorkerPath, waitForWorkerFile, writeWorkerPath } from './native/WorkerMutation';
import { modelFileRevision } from './native/ModelFiles';
import { publishGalleryUpload } from './GalleryUploadService';

function writeResponse(response: FsWorkerResponse) {
  process.stdout.write(`${JSON.stringify(response)}\n`);
}

function normalizeRelPath(p: string): string {
  return p.replace(/\\/g, '/');
}

type ProgressiveSeedEntry = { name: string; kind: 'folder' | 'image' | 'gif' | 'video' };
type GalleryCounts = { subfolderCount: number; imageCount: number; videoCount: number; gifCount: number };
type DirectoryInventory = { entries: ProgressiveSeedEntry[]; counts: GalleryCounts };
type TreeNode = { parent: number; name: string; boundary: boolean };
type TreeFolder = { name: string; path: string; relativePath: string; hasChildren: boolean; children?: TreeFolder[] };

function inspectFiles<T>(lane: number, request: object) {
  return runBlood<T>('filesystem', request, { lane: 'filesystem-' + lane, timeoutMs: 59_000 });
}

type ProgressiveSeedCacheEntry = {
  counts: GalleryCounts;
  media: ProgressiveSeedEntry[];
  folders: ProgressiveSeedEntry[];
  weight: number;
  totalMedia: number;
  inventorySignature: string;
};

type StoredListing = ProgressiveSeedCacheEntry & {
  index: ListingIndex;
  dirPath: string;
  clientFolderPath: string;
  sortBy: 'created' | 'modified' | 'name' | 'custom';
  sortOrder: 'asc' | 'desc';
  fastPage: boolean;
};
const progressiveListingSnapshots = new ListingCache<StoredListing>('fs:');
type OrderedTree = Awaited<ReturnType<typeof orderListingTree>>;
const scans = new WorkerScans<ProgressiveSeedCacheEntry, OrderedTree>();

async function buildProgressiveSeed(fullPath: string, lane: number) {
  const inventory = await inspectFiles<DirectoryInventory>(lane, { action: 'seed', directory: fullPath });
  // Use the same ICU ranks and native UTF-16-length-framed digest as the
  // standalone Gallery, preserving the filesystem worker visibility profile.
  const plan = await planGalleryInventory(inventory.entries, 'list');
  return {
    counts: inventory.counts, totalMedia: plan.totalMediaCount, inventorySignature: plan.signature,
    ...await partitionScan(plan.entries),
  };
}

async function openWorkerListing(
  seed: ProgressiveSeedCacheEntry,
  scope: Pick<StoredListing, 'dirPath' | 'clientFolderPath' | 'sortBy' | 'sortOrder' | 'fastPage'>,
  needsNameTies: boolean,
  signal?: AbortSignal,
) {
  const { media } = seed;
  const { sortBy, sortOrder, clientFolderPath } = scope;
  const paths: string[] = [];
  const ties: number[] = [];
  const pathsForOrder = sortBy === 'custom' ? workerPaths(clientFolderPath) : undefined;
  if (pathsForOrder || needsNameTies) {
    for (let i = 0; i < media.length; i++) {
      if (i && i % 2048 === 0) {
        await new Promise<void>(done => setImmediate(done));
        signal?.throwIfAborted();
      }
      if (pathsForOrder) paths.push(pathsForOrder.child(media[i].name));
      else if (i && compareProgressiveSeedNames(media[i - 1], media[i]) === 0) ties.push(i);
    }
  }
  if (pathsForOrder) {
    const gallery = await transferDatabase();
    return gallery.openFolderListingIndex(clientFolderPath, paths, sortOrder === 'desc', signal);
  }
  return openListingIndex(scope, media.length, { media, worker: true, ties, signal });
}

function compareProgressiveSeedNames(a: ProgressiveSeedEntry, b: ProgressiveSeedEntry) {
  return progressiveNameCollator.compare(a.name, b.name) || a.name.localeCompare(b.name);
}

async function runList(payload: FsPayload<'list'>, lane: number) {
  const { fullPath, targetPath, filter, isTrashPath, isTrashRoot, recursive, trashMetadataPath } = payload;
  const route = workerRoute(filter, isTrashPath, isTrashRoot, recursive);
  const { entries, counts } = await inspectFiles<{ entries: FileListing[]; counts: GalleryCounts }>(lane, {
    action: 'list', directory: fullPath, filter: filter || '', recursive: route.recursive,
    ...(isTrashPath ? {
      trashTarget: normalizeRelPath(join(targetPath, '.')), trashRoot: isTrashRoot,
      trashMetadata: trashMetadataPath || '', windows: process.platform === 'win32',
    } : {}),
  });
  const { folders, files } = await projectWorkerRows(targetPath, { entries, trashRoot: isTrashRoot, route });
  const { imageCount: image, videoCount: video, gifCount: gif } = counts;
  return {
    path: targetPath, folders, files, total: files.length,
    ...(route.simple ? {} : { counts: { image, video, gif, media: image + video + gif } }),
  };
}

const firstPages = new WorkerPages<Awaited<ReturnType<typeof buildWorkerPage>>>(scans);

function runListProgressive(payload: FsPayload<'list-progressive'>, lane: number, signal?: AbortSignal) {
  const options = {
    ...workerListPolicy(payload), dirPath: resolve(payload.fullPath), clientFolderPath: payload.targetPath, fastPage: false,
  };
  return firstPages.read(options, payload.force === true, signal, active => buildWorkerPage(options, lane, active),
    (result, elapsedMs) => ({
      ...result, debug: { ...result.debug, seedSource: 'inflight' as const, seedBuildMs: 0, seedWaitMs: elapsedMs, elapsedMs },
    }));
}

async function buildWorkerPage(
  scope: ReturnType<typeof workerListPolicy> & Pick<StoredListing, 'dirPath' | 'clientFolderPath' | 'fastPage'>,
  lane: number, signal?: AbortSignal,
) {
  const requestStartedAt = Date.now();
  const { dirPath: fullPath, clientFolderPath: targetPath, sortBy, sortOrder, cursor, limit, requestedSnapshot, needsNameTies } = scope;
  const seedStartedAt = requestStartedAt;
  const seed = requestedSnapshot
    ? { ...progressiveListingSnapshots.get(requestedSnapshot, scope), seedSource: 'snapshot' as const, seedWaitMs: 0, seedBuildMs: 0 }
    : await scans.seed(fullPath, () => buildProgressiveSeed(fullPath, lane), false, signal);
  signal?.throwIfAborted();
  const index = 'index' in seed ? seed.index : await openWorkerListing(seed, scope, needsNameTies, signal);
  const seedMs = Date.now() - seedStartedAt;
  let snapshotId = requestedSnapshot || undefined;
  try {
    const window = await readListingWindow(index, cursor, limit, signal);
    const { nextCursor, total } = window;
    const done = nextCursor === null;
    const { folders, files } = await projectWorkerRows(targetPath, {
      folders: seed.folders, media: seed.media, indices: window.indices, stats: window.stats, positions: window.positions,
    }, signal);

    // A cancelled first page must not evict a cursor already in use.
    signal?.throwIfAborted();
    if (generationRules().fsWorkerCursor(3, +!!snapshotId | +!done << 1, 0) === 2) {
      snapshotId = progressiveListingSnapshots.remember({
        ...seed, ...scope, index, weight: listingWeight(seed.weight, sortBy, index.total),
      });
    }
    return {
      path: targetPath,
      folders,
      files,
      inventorySignature: seed.inventorySignature,
      total,
      done,
      nextCursor,
      ...(snapshotId ? { snapshot: snapshotId } : {}),
      debug: {
        cursor,
        limit,
        seedSource: seed.seedSource,
        seedMs,
        seedWaitMs: seed.seedWaitMs,
        seedBuildMs: seed.seedBuildMs,
        totalEntries: seed.folders.length + total,
        totalMedia: total,
        sortBy,
        sortOrder,
        chunkEntries: folders.length + files.length,
        folderCount: folders.length,
        fileCount: files.length,
        elapsedMs: Date.now() - requestStartedAt,
      },
    };
  } finally {
    if (!snapshotId) discardListingIndex(index);
  }
}

async function runTree(payload: FsPayload<'tree'>, lane: number) {
  const { fullPath, targetPath } = payload;
  const nodes = await scans.tree(fullPath, payload.maxDepth, async depth => {
    const entries = await inspectFiles<TreeNode[]>(lane, { action: 'tree', directory: fullPath, depth });
    return orderListingTree(entries);
  }, payload.force);
  const folders: TreeFolder[] = [];
  const parents: TreeFolder[] = [];
  for (const { index, parent, name, hasChildren } of nodes) {
    const owner = parents[parent - 1];
    const path = normalizeRelPath(join(owner?.path ?? targetPath, name));
    const folder: TreeFolder = { name, path, relativePath: path, hasChildren };
    parents[index] = folder;
    if (!owner) folders.push(folder);
    else (owner.children ??= []).push(folder);
  }
  return { folders };
}

async function runFolderSummary(payload: FsPayload<'folder-summary'>, lane: number) {
  const seed = await scans.seed(payload.fullPath, () => buildProgressiveSeed(payload.fullPath, lane), payload.force === true);
  return { path: payload.targetPath, signature: seed.inventorySignature, ...seed.counts, totalMediaCount: seed.totalMedia };
}

function runInvalidate(payload: FsPayload<'invalidate'>) {
  scans.invalidate(payload.paths || []);
  return { success: true };
}

async function runStatFiles(payload: FsPayload<'stat-files'>) {
  const items = Array.isArray(payload.items) ? payload.items : [];
  const files = [];
  for (let start = 0; start < items.length; start += 2048) {
    const rows = await runBlood<Array<{
      path: string; name: string; folderPath: string; type: string;
      size: number; createdMs: number; modifiedMs: number;
    }>>('fs-browse', { action: 'media', items: items.slice(start, start + 2048) }, { lane: 'refresh', timeoutMs: 59_000 });
    files.push(...rows);
  }
  return { files };
}

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withMoveRetry<T>(label: string, fn: () => Promise<T>, attempts = 5): Promise<T> {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (err: any) {
      const delayMs = moveRetry(err?.code, attempt, attempts);
      if (delayMs <= 0) throw err;
      console.warn(`[FsWorker] ${label} retry ${attempt}/${attempts} after ${err?.code || 'error'}`);
      await sleep(delayMs);
    }
  }
  throw new Error(`[FsWorker] ${label} failed`);
}

function emitProgress(id: string, progress: unknown) {
  writeResponse({ id, event: 'progress', progress });
}

const cancelledTransfers = new Set<string>();
const activeTransfers = new Set<string>();
function checkTransferCancellation(id: string, copied = false) {
  if (cancelledTransfers.has(id)) throw new Error(copied
    ? 'Transfer cancelled before source removal. Both source and copied destination retained.'
    : 'Transfer cancelled; unfinished source retained');
}

type TransferPayload = FsPayload<'move' | 'copy'>;
type TransferRow = { leaf: string; units: number; error: string; stamp: TransferStamp };
type TransferPlan = { totalUnits: number; rows: TransferRow[] };

async function planTransfer(mode: 'move' | 'copy' | 'cloud', directory: string, items: TransferPayload['items']) {
  const plan = await runBlood<TransferPlan>('transfer-batch', { directory, mode, items }, { timeoutMs: 300_000 });
  if (!Array.isArray(plan?.rows) || plan.rows.length !== items.length
    || !Number.isSafeInteger(plan.totalUnits) || plan.totalUnits < 1
    || plan.rows.some((row, i) =>
      !Number.isSafeInteger(row?.units) || row.units < 1 || typeof row.error !== 'string'
      || typeof row.leaf !== 'string' || row.leaf === '.' || row.leaf === '..' || row.leaf.includes('\0')
      || basename(row.leaf) !== row.leaf || (!row.error && (!row.stamp?.kind || !row.stamp.high || !row.stamp.mode || (!items[i].targetFullPath && !row.leaf)))
    )) throw new Error('Invalid native transfer plan');
  return plan;
}

// One reusable synchronous scratch area. Preserve each request's balances
// outside Wasm across awaits and memory growth.
let batchScratch: number | undefined;
const enum BatchEvent { Admit, Cancel, Credit, Failed, Succeeded, Finish }
function transferBatch(count: number, total: number) {
  const rules = generationRules();
  const state = new Float64Array([count, total, 0, 0, 0, 0, -1, -1, -1, -1]);
  const ptr = batchScratch ??= rules.blood_alloc(state.byteLength, 16);
  return {
    get assigned() { return state[2]; },
    get succeeded() { return state[3]; },
    get completed() { return state[4]; },
    step(event: BatchEvent, lane: number, units = 0) {
      const memory = new Float64Array(rules.memory.buffer, ptr, state.length);
      memory.set(state);
      const value = rules.fsTransferBatch(ptr, state.length, event, lane, units);
      if (value < 0) throw new Error('Invalid transfer state');
      state.set(memory);
      return value;
    },
  };
}

async function runTransfer(id: string, payload: TransferPayload) {
  const { items, destinationFullPath } = payload;
  const moving = 'transferMode' in payload;
  const cloud = moving && payload.transferMode === 'cloud';
  const { method, concurrency } = transferOperation(moving, cloud, moving && !!payload.restoreExact);
  emitProgress(id, { phase: 'preparing' });
  // Respect cancellation queued behind another mutation without doing a walk.
  const plan = cancelledTransfers.has(id) ? null
    : await planTransfer(cloud ? 'cloud' : moving ? 'move' : 'copy', destinationFullPath, items);
  const totalUnits = plan?.totalUnits ?? (items.length || 1);
  const batch = transferBatch(items.length, totalUnits);
  const beforeCommit = (copied?: boolean) => checkTransferCancellation(id, copied);
  const copyProgress = transferReporter(() => cancelledTransfers.has(id), () => batch.completed,
    totalUnits, event => emitProgress(id, event));
  emitProgress(id, { phase: 'transferring', completedUnits: 0, totalUnits });

  const createdParents = new Set<string>();
  const results = new Array<{ path: string; success: boolean; newPath?: string; error?: string; isDirectory?: boolean; size?: number }>(items.length);
  const report = (deltaUnits: number, currentPath: string) => {
    if (deltaUnits) emitProgress(id, { deltaUnits, completedUnits: batch.completed, totalUnits, fileBytes: 0, fileTotalBytes: 0, currentPath });
  };
  const execute = async (index: number, lane: number) => {
    const item = items[index];
    const row = plan?.rows[index];
    try {
      if (!row || row.error) throw new Error(row?.error || 'Cannot plan transfer for this source');
      const targetPath = item.targetFullPath || join(destinationFullPath, row.leaf);
      // An invalid destination inside a selected source must not create an
      // empty directory before validation. Exact targets are never renamed.
      checkTransferCancellation(id);
      const created = await runBlood<boolean>('transfer-batch', {
        mode: 'prepare', items: [{ ...item, targetFullPath: targetPath }], expected: row.stamp,
      });
      if (typeof created !== 'boolean') throw new Error('Invalid folder acknowledgement');
      if (created) createdParents.add(dirname(targetPath));
      checkTransferCancellation(id);
      if (method === TransferMethod.Copy) {
        await copyTreeExclusive(item.sourceFullPath, targetPath, copyProgress, undefined, row.stamp);
        return { path: item.sourcePath, success: true, newPath: targetPath };
      }
      if (method === TransferMethod.Restore) {
        // Reserve the original name exclusively, including on POSIX where rename can overwrite.
        await moveTreeExclusive(item.sourceFullPath, targetPath, copyProgress, undefined, row.stamp, beforeCommit);
      } else if (method === TransferMethod.Cloud) {
        await moveTreeExclusive(item.sourceFullPath, targetPath, copyProgress, async file => {
          await waitForWorkerFile(file, () => checkTransferCancellation(id));
          checkTransferCancellation(id);
          report(batch.step(BatchEvent.Credit, lane, 1), item.sourcePath);
          await sleep(180);
          // Cancellation here can still discard the uncommitted copy.
          checkTransferCancellation(id);
        }, row.stamp, beforeCommit);
      } else {
        await moveEntryExclusive(item.sourceFullPath, targetPath, copyProgress, withMoveRetry, row.stamp, beforeCommit);
      }
      return {
        path: item.sourcePath,
        success: true,
        newPath: targetPath,
        isDirectory: row.stamp.kind === 'folder',
        size: Number(row.stamp.bytes),
      };
    } catch (error: any) {
      return { path: item.sourcePath, success: false, error: error?.message || (moving ? 'Move failed' : 'Copy failed') };
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async (_, lane) => {
    for (;;) {
      const event = cancelledTransfers.has(id) ? BatchEvent.Cancel : BatchEvent.Admit;
      const next = batch.step(event, lane, plan?.rows[batch.assigned]?.units ?? 1);
      if (!next) return;
      const result = results[next - 1] = await execute(next - 1, lane);
      report(batch.step(result.success ? BatchEvent.Succeeded : BatchEvent.Failed, lane), result.path);
    }
  }));
  const { assigned, succeeded } = batch;
  const tail = batch.step(BatchEvent.Finish, 0);
  if (assigned < items.length) {
    for (let i = assigned; i < items.length; i++) {
      if (i && i % 2048 === 0) await new Promise<void>(done => setImmediate(done));
      results[i] = { path: items[i].sourcePath, success: false, error: 'Transfer cancelled; unfinished source retained' };
    }
    report(tail, items[items.length - 1].sourcePath);
  }
  if (createdParents.size) scans.invalidate(createdParents, 'create');
  // Never evict unrelated scans for work that cancellation prevented.
  if (assigned) scans.invalidate((function* () {
    yield destinationFullPath;
    for (let i = 0; i < assigned; i++) { yield items[i].sourceFullPath; yield items[i].targetFullPath; }
  })());
  return { results, ...(moving ? { moved: succeeded } : { copied: succeeded }), total: items.length, totalUnits };
}

async function runMkdir(payload: FsPayload<'mkdir'>) {
  await runBlood('file-tasks', { action: 'mkdir', paths: [payload.fullPath] });
  scans.invalidate([payload.fullPath], 'create');
  return { success: true };
}

async function runRename(payload: FsPayload<'rename'>) {
  const source = resolve(payload.oldFullPath);
  const target = resolve(payload.newFullPath);
  const original = await fs.lstat(source, { bigint: true });
  if (payload.expectedRevision !== undefined && modelFileRevision(original) !== payload.expectedRevision) {
    throw new Error('Model source changed during rename');
  }
  const status = await renameWorkerPath(source, target, original, payload.replaceExisting === true);
  if (status === 'copy') await moveTreeExclusive(source, target, undefined, undefined, original);
  scans.invalidate([payload.oldFullPath, payload.newFullPath]);
  return { success: true };
}

async function runWrite(payload: FsPayload<'write'>) {
  const created = await writeWorkerPath(payload);
  if (created) scans.invalidate([dirname(payload.fullPath)], 'create');
  scans.invalidate([payload.fullPath]);
  return { success: true };
}

async function runDelete(payload: FsPayload<'delete'>) {
  const results: Array<{ path: string; success: boolean; error?: string }> = [];
  const { items } = payload;
  // One request in flight. If the worker exits, the core has at most the
  // original eight concurrent targets to finish before its pipe closes.
  const batchSize = 8;
  for (let start = 0; start < items.length; start += batchSize) {
    const batch = items.slice(start, start + batchSize);
    try {
      const errors = await runBlood<string[]>('file-tasks', {
        action: 'delete', paths: batch.map(item => item.fullPath), force: payload.force !== false,
        stamps: batch.some(item => item.stamp !== undefined) ? batch.map(item => item.stamp ?? '') : [],
      }, { timeoutMs: 30 * 60_000 });
      if (!Array.isArray(errors) || errors.length !== batch.length || errors.some(error => typeof error !== 'string')) {
        throw new Error('Invalid delete acknowledgement');
      }
      for (const [index, { path }] of batch.entries()) {
        const error = errors[index];
        results.push(error ? { path, success: false, error } : { path, success: true });
      }
    } catch {
      // A disconnected worker may already have removed some entries. Never
      // replay a mutation or discard successful results from prior batches.
      for (let i = start; i < items.length; i++) {
        const error = i < start + batch.length ? 'Deletion was not confirmed. Check the path before retrying.' : 'Deletion was not attempted.';
        results.push({ path: items[i].path, success: false, error });
      }
      break;
    } finally {
      scans.invalidate(batch.map(item => item.fullPath));
    }
  }
  return { results, deleted: results.filter(entry => entry.success).length, total: items.length };
}

async function runSystemTrash(payload: RecycleTarget) {
  await recycleTarget(payload);
  scans.invalidate([payload.fullPath]);
  return { success: true };
}

let transferDb: GalleryDb | undefined;

async function transferDatabase() {
  const root = process.env.UMBRA_ROOT || process.cwd();
  if (!transferDb) await prepareStudioDatabase(root);
  return transferDb ??= new GalleryDb(root, { quiet: true });
}

async function reconcileGalleryTransfer(payload: Extract<FsWorkerRequest, { type: 'gallery-transfer' }>['payload']) {
  const gallery = await transferDatabase();
  const changed = await gallery.transferRecords(payload.mode, payload.pairs);
  return { changed };
}

const activeListings = new Map<string, AbortController>();

async function handleRequest(request: FsWorkerRequest, lane: number) {
  switch (request.type) {
    case 'gallery-transfer':
      return reconcileGalleryTransfer(request.payload);
    case 'warmup':
      return { ready: true };
    case 'invalidate':
      return runInvalidate(request.payload);
    case 'list':
      return runList(request.payload, lane);
    case 'list-progressive':
      return runListProgressive(request.payload, lane, activeListings.get(request.id)?.signal);
    case 'tree':
      return runTree(request.payload, lane);
    case 'folder-summary':
      return runFolderSummary(request.payload, lane);
    case 'stat-files':
      return runStatFiles(request.payload);
    case 'move':
    case 'copy':
      return runTransfer(request.id, request.payload);
    case 'mkdir':
      return runMkdir(request.payload);
    case 'rename':
      return runRename(request.payload);
    case 'write':
      return runWrite(request.payload);
    case 'upload': {
      const result = await publishGalleryUpload(request.payload);
      if (result.path) scans.invalidate([result.path]);
      return result;
    }
    case 'delete':
      return runDelete(request.payload);
    case 'system-trash':
      return runSystemTrash(request.payload);
    default: {
      const neverRequest: never = request;
      throw new Error(`Unsupported worker request: ${JSON.stringify(neverRequest)}`);
    }
  }
}

async function main() {
  const decoder = new TextDecoder();
  const pending: string[] = [];
  const queue = new ScanQueue();
  const execute = async (request: FsWorkerRequest, lane: number) => {
    try {
      const result = await handleRequest(request, lane);
      writeResponse({ id: request.id, ok: true, result });
    } catch (error: any) {
      writeResponse({ id: request.id, ok: false, error: String(error?.message || error), stack: error?.stack });
    } finally {
      activeListings.delete(request.id);
      cancelledTransfers.delete(request.id);
      activeTransfers.delete(request.id);
    }
  };

  const input = Bun.stdin.stream().getReader();
  for (;;) {
    const { value, done } = await input.read();
    if (done) break;
    for (const line of workerLines(pending, decoder.decode(value, { stream: true }))) {
      try {
        const message = JSON.parse(line);
        const { flags } = workerPlan(message.type);
        if ((flags & ScanDispatch.CancelListing) && typeof message.requestId === 'string') {
          if (activeListings.has(message.requestId)) {
            if (queue.cancelRead(message.requestId)) activeListings.delete(message.requestId);
            else activeListings.get(message.requestId)?.abort();
          }
          continue;
        }
        if ((flags & ScanDispatch.CancelTransfer) && typeof message.requestId === 'string') {
          if (activeTransfers.has(message.requestId)) cancelledTransfers.add(message.requestId);
          continue;
        }
        const request = message as FsWorkerRequest;
        if (flags & ScanDispatch.Immediate) {
          // Invalidate in pipe order even when all reader slots are busy.
          void execute(request, 0);
          continue;
        }
        if (flags & ScanDispatch.Transfer) {
          activeTransfers.add(request.id);
          emitProgress(request.id, { phase: 'queued' });
        }
        if (flags & ScanDispatch.Progressive) activeListings.set(request.id, new AbortController());
        queue.enqueue(request.id, flags, lane => execute(request, lane));
      } catch (error: any) {
        writeResponse({
          id: (() => {
            try {
              return String(JSON.parse(line)?.id || '');
            } catch {
              return '';
            }
          })(),
          ok: false,
          error: String(error?.message || error || 'Unknown worker error'),
          stack: typeof error?.stack === 'string' ? error.stack : undefined,
        });
      }
    }
  }
  input.releaseLock();
  await queue.drain();
  await drainBloodSessions();
}

main().catch((error) => {
  console.error('[FsWorker] Fatal error:', error);
  process.exit(1);
});
