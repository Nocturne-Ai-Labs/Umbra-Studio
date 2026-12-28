import { isSqliteBusy } from '../backend/SqliteWriteQueue';
import { GalleryCache, GalleryFolderCache } from '../backend/native/GalleryCache';
import { CoreError } from '../backend/native/CoreError';
import { drainBloodSessions } from '../backend/native/BloodSession';
import { serveStaticFile } from '../backend/native/StaticFile';
import { prepareStudioDatabase } from '../backend/native/BloodCore';
import {
  galleryAccess, galleryCapacity, galleryEdit, galleryFolderDecision, galleryFolderGroups,
  galleryMatchIndex, galleryPermitted, galleryPool, galleryRequestPaths, gallerySearchRoots,
  galleryResultStatus, normalizeGalleryPath as normalizePath, type GalleryBody,
} from '../backend/native/GalleryHandlers';
import { runtimeSpelling, runtimeUnder } from '../backend/native/RuntimePaths';
import { isInsidePhysicalRoot } from '../backend/CanonicalCandidate';
import { createConfiguredGalleryPaths } from '../backend/GalleryConfiguredRoots';
import { createGalleryActionOwnership } from '../shared/backendActionOwnership';
import { createActionLogger } from '../shared/backendActionLogger';
import { probeGalleryFiles } from './NativeGalleryProbe';
import { scanGalleryFolders, scanGalleryInventory, scanGalleryWatch, type GalleryInventory, type ScannedGalleryMedia } from './NativeGalleryScan';
import { discardListingIndex, orderListingTree } from '../backend/native/GalleryListing';
import { GalleryDirectorySnapshots, planDirectoryPages, readDirectoryPage } from './NativeGalleryPage';
import * as fs from 'fs/promises';
import { basename, extname, join, relative, resolve, isAbsolute } from 'path';
import { availableParallelism, cpus } from 'os';
import sharp from 'sharp';
import {
  GalleryDb,
  type GalleryFileInput,
  type GalleryIndexedFile,
  type GalleryMetadataSearchMatch,
  type GallerySortBy,
  type GallerySortOrder,
} from './GalleryDb';
import { MetadataParser, type ImageMetadata } from '../backend/MetadataParser';
import { metadataFileRevision } from '../backend/metadataFileRevision';
import { galleryMediaCacheControl } from './GalleryMediaCache';
import { gallerySearchPathKey } from './GallerySearchPathKey';
import { resolveGalleryPublicDir } from './GalleryRuntimePaths';
import { GalleryWarmupScheduler } from './GalleryWarmupScheduler';
import { GalleryFolderRevisions } from './GalleryFolderRevisions';
import { GalleryTreeChanges } from './GalleryTreeChanges';
import { GalleryWorkQueue as AsyncWorkerQueue } from './GalleryWorkQueue';
import { extractVideoFrame } from './GalleryVideoThumbnail';
import {
  galleryGridPlan, galleryImageTag, galleryPageRetention, galleryPreloadAction,
  galleryThumbnailTag as getThumbnailEtag,
} from '../backend/native/ThumbnailWork';
import { ThumbnailService } from '../backend/ThumbnailService';
import { mediaFileRevision } from '../backend/mediaFileRevision';
import { mediaPlan, thumbnailPlan, galleryStill } from '../backend/native/MediaPolicy';
import { indexedSearchPages, listPolicy, rankedFolders, searchPolicy, simpleSearchPolicy } from '../backend/native/GalleryPolicy';
import { MediaSearch } from '../backend/native/MediaSearch';
import { discoverFolders, liveMetadataMatches } from '../backend/GalleryFallbackSearchMedia';
import {
  galleryDispatch, galleryMediaType, galleryOverBudget, withTrustedCors, mayWarmMedia, normalizeThumbnailFitMode,
  normalizeWorkerLane, warmExpiry, warmNames, warmPage, type WorkerLane,
} from '../backend/native/GalleryRuntime';
import { galleryWatchIdentity, planEmptyGalleryFolders, planGalleryInventory } from '../backend/native/GalleryPlan';
import { serveOriginalMedia, studioValidator } from '../backend/native/StudioMedia';
import {
  galleryLinks, galleryPreviewBuild, galleryPreviewRoute, galleryTreeRequest, galleryWaitError, galleryWatchRequest,
} from '../backend/native/GalleryDelivery';
import { createGalleryPathAuthorizer } from '../backend/GalleryPathAccess';
import { galleryMediaSecurityHeaders } from '../shared/galleryMediaResponse';
import { isGalleryMediaReadPath } from '../shared/galleryMediaPath';

const ROOT_DIR = process.env.UMBRA_ROOT || process.cwd();
const HOST = '127.0.0.1';
const PORT = Number(process.env.UMBRA_GALLERY_PORT || 8313);
const BRIDGE_URL = String(process.env.UMBRA_BRIDGE_URL || 'http://127.0.0.1:8212').trim();
const BRIDGE_TOKEN = String(process.env.UMBRA_GALLERY_BRIDGE_TOKEN || '').trim();
const OUTPUT_ROOT = 'Tools/ComfyUI/output';
const MANAGED_OUTPUT = resolve(ROOT_DIR, OUTPUT_ROOT);

const PUBLIC_DIR = await resolveGalleryPublicDir(ROOT_DIR, import.meta.dir);

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function traceGalleryService(event: string, payload: Record<string, unknown>, thresholdMs = 250) {
  if (process.env.UMBRA_DIAGNOSTICS !== '1' && process.env.UMBRA_DIAGNOSTICS !== 'true') return;
  const durationMs = Math.round(Number(payload.durationMs || 0) * 10) / 10;
  if (durationMs < thresholdMs && !payload.error && !payload.fallback) return;
  try {
    console.info(`[GalleryTrace] ${JSON.stringify({
      event,
      ...payload,
      durationMs,
      sampledAt: new Date().toISOString(),
    })}`);
  } catch {
    // Best-effort diagnostics only.
  }
}

const PREWARM_THUMBNAIL_SIZE = 256;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.apng': 'image/apng',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
  '.m4v': 'video/x-m4v',
  '.wmv': 'video/x-ms-wmv',
  '.flv': 'video/x-flv',
  '.ico': 'image/x-icon',
};

type ThumbCacheEntry = {
  etag: string;
  buffer: Buffer;
  sizePx: number;
  quality: number;
  fitMode: 'cover' | 'contain';
  bytes: number;
};

type FolderSummary = {
  signature?: string;
  path: string;
  subfolderCount: number;
  imageCount: number;
  videoCount: number;
  gifCount: number;
  totalMediaCount: number;
  firstMediaPath: string | null;
  firstMediaType: 'image' | 'gif' | 'video' | null;
};

type FolderTreeNode = {
  name: string;
  path: string;
};

type CachedMetadata = ImageMetadata & {
  type: 'image' | 'video';
  name: string;
  size: number;
  modified: string;
};

const FOLDER_SUMMARY_PREWARM_INTERVAL_MS = 1000;

const thumbnailCache = new GalleryCache<ThumbCacheEntry>('thumbnail');
const thumbnailBuildInFlight = new Map<string, Promise<ThumbCacheEntry>>();
const thumbnailDiskCache = (() => {
  try { return new ThumbnailService(); }
  catch {
    console.warn('[Gallery] Disk thumbnail cache unavailable; using memory only');
    return null;
  }
})();
const folderSummaryCache = new GalleryFolderCache<FolderSummary>('summary');
const folderTreeCache = new GalleryFolderCache<FolderTreeNode[]>('tree');
const metadataCache = new GalleryCache<CachedMetadata>('metadata');
const backgroundWarmup = new GalleryWarmupScheduler();
const folderRevisions = new GalleryFolderRevisions();
const recentlyOpenedMediaFolders = new Map<string, number>();
const CPU_THREADS = Math.max(1, Number((typeof availableParallelism === 'function' ? availableParallelism() : cpus().length) || 4));
const treeWorker = new AsyncWorkerQueue(...galleryPool('tree', CPU_THREADS));
const sidebarWorker = new AsyncWorkerQueue(...galleryPool('sidebar', CPU_THREADS));
const galleryWorker = new AsyncWorkerQueue(...galleryPool('gallery', CPU_THREADS));
const filmstripWorker = new AsyncWorkerQueue(...galleryPool('filmstrip', CPU_THREADS));
const metadataWorker = new AsyncWorkerQueue(...galleryPool('metadata', CPU_THREADS));
// Original media must not queue behind native thumbnail decodes or folder scans.
const originalMediaWorker = new AsyncWorkerQueue(...galleryPool('media', CPU_THREADS));
const treeWatchWorker = new AsyncWorkerQueue(...galleryPool('watch', CPU_THREADS));
const treeChanges = new GalleryTreeChanges({
  changed: path => {
    invalidateFolderTree(path);
    invalidateFolderSummary(path);
  },
  identity: path => treeWatchWorker.run(`tree-identity:${path}`, () => galleryWatchIdentity(path)),
  signature: path => treeWatchWorker.run(`tree-watch:${path}`, () => scanGalleryWatch(path)),
});
await prepareStudioDatabase(ROOT_DIR);
const galleryDb = new GalleryDb(ROOT_DIR);

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function isMissingFsPathError(error: unknown): boolean {
  if (error instanceof CoreError) return error.status === 404;
  const code = String((error as { code?: unknown } | null)?.code || '').trim().toUpperCase();
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function createEmptyFolderSummary(pathValue: string): FolderSummary {
  return {
    path: normalizePath(pathValue),
    subfolderCount: 0,
    imageCount: 0,
    videoCount: 0,
    gifCount: 0,
    totalMediaCount: 0,
    firstMediaPath: null,
    firstMediaType: null,
  };
}

function getThumbnailCacheKey(filePath: string, sizePx: number, quality: number, fitMode: 'cover' | 'contain'): string {
  return `${filePath}|${sizePx}|${quality}|${fitMode}`;
}

function summarizeFolderEntries(
  dirPath: string, inventory: GalleryInventory, plan: Awaited<ReturnType<typeof planGalleryInventory>>, monitor = false,
): FolderSummary {
  const folderKey = normalizePath(dirPath);
  const revision = monitor
    ? folderRevisions.observe(folderKey, dirPath, plan)
    : folderRevisions.peek(folderKey);
  return {
    signature: `${plan.signature}:${revision}`,
    path: folderKey,
    ...inventory.counts,
    totalMediaCount: plan.totalMediaCount,
    firstMediaPath: plan.firstMedia ? normalizePath(join(dirPath, plan.firstMedia.name)) : null,
    firstMediaType: plan.firstMedia?.kind ?? null,
  };
}

function getCachedFolderSummary(key: string): FolderSummary | null {
  return folderSummaryCache.peek(key) ? folderSummaryCache.read(key, folderRevisions.peek(key)) : null;
}

function beginFolderSummaryScan(pathValue: string) {
  const scan = folderSummaryCache.begin(normalizePath(pathValue));
  return {
    cache(summary: FolderSummary) { scan.cache(summary, Number(summary.signature?.split(':').at(-1) || 0)); },
    release: scan.release,
  };
}

async function scanAndCacheFolderSummary(pathValue: string): Promise<FolderSummary> {
  const scan = beginFolderSummaryScan(pathValue);
  try {
    const inventory = await scanGalleryInventory(pathValue, 'summary');
    const summary = summarizeFolderEntries(pathValue, inventory, await planGalleryInventory(inventory.entries, 'summary'), true);
    scan.cache(summary);
    return summary;
  } finally {
    scan.release();
  }
}

function getCachedFolderTree(pathValue: string) {
  return folderTreeCache.read(normalizePath(pathValue));
}

function invalidateFolderTree(pathValue: string, includeDescendants = false) {
  folderTreeCache.invalidate(normalizePath(pathValue), includeDescendants);
}

async function scanFolderTreeEntries(dirPath: string, force: boolean): Promise<FolderTreeNode[]> {
  const cachedFolders = force ? null : getCachedFolderTree(dirPath);
  if (cachedFolders) return cachedFolders;

  const key = normalizePath(dirPath);
  const scan = folderTreeCache.begin(key);
  try {
    const names = await scanGalleryFolders(dirPath, 'tree');
    const ordered = await orderListingTree(names.map(name => ({ name, parent: 0, boundary: true })), true);
    const folders = ordered.map(({ name }) => ({ name, path: join(dirPath, name) }));
    if (key) scan.cache(folders);
    return folders;
  } finally {
    scan.release();
  }
}

function invalidateFolderSummary(pathValue: string, includeDescendants = false) {
  folderSummaryCache.invalidate(normalizePath(pathValue), includeDescendants);
}

async function getFolderSummary(pathValue: string, force = false): Promise<FolderSummary> {
  const key = normalizePath(pathValue);
  if (!key) return createEmptyFolderSummary('');
  return folderSummaryCache.summary(key, force, () => getCachedFolderSummary(key),
    workerKey => sidebarWorker.run(workerKey, () => scanAndCacheFolderSummary(key)));
}

function scheduleFolderSummaryPrewarm(pathValue: string) {
  const normalizedPath = normalizePath(resolveGalleryPath(pathValue));
  if (!normalizedPath) return;
  if (!folderSummaryCache.shouldWarm(normalizedPath, () => getCachedFolderSummary(normalizedPath))) return;

  sidebarWorker.schedule(`folder-summary:${normalizedPath}`, async () => {
    return scanAndCacheFolderSummary(normalizedPath);
  });
}

function registerPrewarmRoot(pathValue: string, permanent = false) {
  const normalizedPath = normalizePath(resolveGalleryPath(pathValue));
  if (!normalizedPath) return;
  backgroundWarmup.register(normalizedPath, true, warmExpiry(permanent));
}

function queueThumbnail(
  filePath: string, sizePx: number, quality: number, fitMode: 'cover' | 'contain',
  lane: WorkerLane, revision: string | undefined, background: boolean,
) {
  const cacheKey = getThumbnailCacheKey(filePath, sizePx, quality, fitMode);
  const expected = revision ? getThumbnailEtag(revision, sizePx, quality, fitMode) : undefined;
  const cached = thumbnailCache.read(cacheKey, expected);
  const key = `${cacheKey}:${expected || 'unversioned'}`;
  const active = thumbnailBuildInFlight.get(key);
  const action = galleryPreloadAction(background, lane === 'filmstrip',
    !background || !!galleryMediaType(filePath), !!cached, !!active);
  if (!action) return;
  if (action === 1) return Promise.resolve(cached!);
  if (action === 2) return active!;
  // A matching foreground request can promote a prefetch. Both must
  // return the same entry, including its actual post-retry validator.
  const run = async () => thumbnailCache.read(cacheKey, expected)
    ?? buildAndCacheThumbnail(filePath, sizePx, quality, fitMode, revision);
  if (action === 3) {
    galleryWorker.schedule(`thumb:${key}`, run);
    return;
  }
  return (action === 5 ? filmstripWorker : galleryWorker).run(`thumb:${key}`, run);
}

function getOrBuildThumbnailBuffer(
  path: string, size: number, quality: number, fit: 'cover' | 'contain', lane: WorkerLane, revision: string,
): Promise<ThumbCacheEntry> {
  return queueThumbnail(path, size, quality, fit, lane, revision, false)!;
}

async function buildAndCacheThumbnail(
  filePath: string,
  sizePx: number,
  quality: number,
  fitMode: 'cover' | 'contain',
  observed?: string,
  sourceRetry = 0,
): Promise<ThumbCacheEntry> {
  const cacheKey = getThumbnailCacheKey(filePath, sizePx, quality, fitMode);
  // The disk service validates this observation again before decoding.
  // Without that service, recheck after waiting for a worker slot.
  const revision = (thumbnailDiskCache && observed) || mediaFileRevision(await fs.stat(filePath));
  const etag = getThumbnailEtag(revision, sizePx, quality, fitMode);
  const reused = thumbnailCache.read(cacheKey, etag);
  const buildKey = `${cacheKey}:${etag}`;
  return galleryPreviewBuild(thumbnailBuildInFlight, buildKey, reused, async () => {
    const generate = () => buildThumbnail(filePath, sizePx, quality, fitMode);
    const buffer = thumbnailDiskCache
      ? await thumbnailDiskCache.getOrGenerateDerivedPreview(
        filePath, `gallery-webp-v1:${sizePx}:${quality}:${fitMode}`, revision, generate,
      )
      : await generate();
    const currentStat = await fs.stat(filePath);
    if (mediaFileRevision(currentStat) !== revision) {
      throw new Error('Thumbnail source changed during generation');
    }
    const nextEntry: ThumbCacheEntry = { etag, buffer, sizePx, quality, fitMode, bytes: buffer.byteLength };
    thumbnailCache.set(cacheKey, nextEntry, etag, nextEntry.bytes);
    return nextEntry;
  }, () => fs.stat(filePath).then(latest => getThumbnailEtag(mediaFileRevision(latest), sizePx, quality, fitMode)).catch(() => null),
  etag, sourceRetry === 0 ? () => buildAndCacheThumbnail(filePath, sizePx, quality, fitMode, undefined, 1) : undefined);
}

function schedulePageThumbnailPrewarm(files: MediaFileRecord[], limit: number) {
  for (let index = 0; index < limit; index += 1) {
    const file = files[index];
    if (!file) continue;
    if (file.type !== 'image' && file.type !== 'gif' && file.type !== 'video') continue;
    queueThumbnail(resolveGalleryPath(file.path), PREWARM_THUMBNAIL_SIZE, 70, 'contain', 'gallery', file.revision, true);
  }
}

async function isManagedOutputFolder(folder: string): Promise<boolean> {
  if (!isInsidePhysicalRoot(MANAGED_OUTPUT, folder)) return false;
  try {
    // A child junction must not turn managed-output warming into an implicit
    // recursive scan or download of an external/cloud library.
    const realOutput = await fs.realpath(MANAGED_OUTPUT);
    return isInsidePhysicalRoot(realOutput, await fs.realpath(folder));
  } catch { return false; }
}

function runPeriodicPrewarmCycle() {
  folderRevisions.retireIdle();
  const busy = [galleryWorker, filmstripWorker, treeWorker, sidebarWorker].some(worker => worker.stats().inFlight > 0);
  void backgroundWarmup.tick(busy, async (folder, cursor) => {
    const scan = beginFolderSummaryScan(folder);
    try {
      const insideManagedOutput = await isManagedOutputFolder(folder);
      const inventory = await scanGalleryInventory(folder, 'warm', cursor, insideManagedOutput);
      for (const name of inventory.warmFolders) backgroundWarmup.register(normalizePath(join(folder, name)));
      const plan = await planGalleryInventory(inventory.entries, 'warm');
      scan.cache(summarizeFolderEntries(folder, inventory, plan));
      // External summaries do not opt cloud-only media into hydration.
      const allowed = () => mayWarmMedia(insideManagedOutput, recentlyOpenedMediaFolders.get(folder) || 0,
        galleryWorker.stats().inFlight, filmstripWorker.stats().inFlight);
      if (!allowed()) return cursor + 1;
      for (const name of await warmNames(inventory, plan.entries)) {
        if (!allowed()) break;
        const path = join(folder, name);
        const source = await fs.stat(path).catch(() => null);
        if (!source?.isFile()) continue;
        if (!allowed()) break;
        await getOrBuildThumbnailBuffer(path, PREWARM_THUMBNAIL_SIZE, 70, 'contain', 'gallery', mediaFileRevision(source)).catch(() => undefined);
      }
      return cursor + 1;
    } finally {
      scan.release();
    }
  });
}

type MediaFileRecord = GalleryIndexedFile & { revision?: string; metadataRevision?: string };

type MediaCandidate = {
  name: string;
  kind: ScannedGalleryMedia['kind'];
  absolutePath: string;
  clientPath: string;
  folderPath: string;
};

type MetadataSearchPayload = {
  query: string;
  folderPath: string;
  matches: GalleryMetadataSearchMatch[];
  total: number;
};

function serializeGalleryFile(file: MediaFileRecord & { revision: string }, url: string, thumbnailUrl: string) {
  return {
    uid: file.uid,
    revision: file.revision,
    name: file.name,
    path: file.path,
    url,
    thumbnailUrl,
    type: file.type,
    size: file.size,
    createdMs: file.createdMs,
    modifiedMs: file.modifiedMs,
    customOrder: file.customOrder,
    width: file.width,
    height: file.height,
    metadataReady: file.metadataReady,
    metadataRevision: file.metadataRevision,
    metadataFormat: file.metadataFormat,
    tags: Array.isArray(file.tags) ? file.tags : [],
    privacyClass: file.privacyClass,
  };
}

async function serializeGalleryFiles(files: MediaFileRecord[], signal?: AbortSignal) {
  const ready: (MediaFileRecord & { revision: string })[] = [];
  const width = galleryCapacity('upsert');
  for (let offset = 0; offset < files.length; offset += width) {
    if (offset) await new Promise<void>(done => setImmediate(done));
    signal?.throwIfAborted();
    const batch = files.slice(offset, offset + width);
    const paths = batch.filter(file => typeof file.revision !== 'string').map(file => resolveGalleryPath(file.path));
    const probes = paths.length ? await probeGalleryFiles(paths, 'page', signal) : [];
    let next = 0;
    for (const file of batch) {
      if (typeof file.revision === 'string') ready.push(file as MediaFileRecord & { revision: string });
      else {
        const probe = probes[next++];
        ready.push({ ...file, revision: probe?.revision ?? '', metadataRevision: probe?.metadataRevision ?? '' });
      }
    }
  }
  signal?.throwIfAborted();
  return galleryLinks(ready, serializeGalleryFile, signal);
}

async function upsertGalleryFiles(folderPath: string, inputs: Awaited<ReturnType<typeof statMediaCandidates>>): Promise<MediaFileRecord[]> {
  const revisions = new Map(inputs.map(input => [normalizePath(input.path), input]));
  return (await galleryDb.indexFolderFiles(folderPath, inputs)).map(file => {
    const input = revisions.get(normalizePath(file.path));
    return { ...file, revision: input?.revision, metadataRevision: input?.metadataRevision };
  });
}

async function upsertGalleryFilesBatched(
  folderPath: string,
  inputs: Awaited<ReturnType<typeof statMediaCandidates>>,
  signal?: AbortSignal,
): Promise<MediaFileRecord[]> {
  const files: MediaFileRecord[] = [];
  const batchSize = galleryCapacity('upsert');
  for (let offset = 0; offset < inputs.length; offset += batchSize) {
    signal?.throwIfAborted();
    files.push(...await upsertGalleryFiles(folderPath, inputs.slice(offset, offset + batchSize)));
    // Blood indexes asynchronously. Yield between page batches so visible
    // requests and cancellation handlers can run before the next submission.
    if (offset + batchSize < inputs.length) {
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  }
  return files;
}

async function statMediaCandidates(
  candidates: MediaCandidate[],
  folderPath: string,
  signal?: AbortSignal,
) {
  const valid: Required<GalleryFileInput>[] = [];
  const width = galleryCapacity('upsert');
  for (let offset = 0; offset < candidates.length; offset += width) {
    signal?.throwIfAborted();
    const batch = candidates.slice(offset, offset + width);
    const probes = await probeGalleryFiles(batch.map(entry => entry.absolutePath), 'index', signal);
    for (const [index, probe] of probes.entries()) {
      if (!probe) continue;
      const entry = batch[index];
      valid.push({
        path: entry.clientPath,
        folderPath: normalizePath(entry.folderPath || folderPath),
        name: entry.name,
        type: entry.kind,
        ...probe,
      });
    }
  }
  return valid;
}

function resolveGalleryLiteralPath(path: string): string {
  const mapped = runtimeUnder(path, 'User/Outputs') ? OUTPUT_ROOT + path.slice('User/Outputs'.length) : path;
  return isAbsolute(mapped) ? resolve(mapped) : resolve(ROOT_DIR, mapped);
}

const galleryPaths = createConfiguredGalleryPaths(ROOT_DIR, path => resolveGalleryLiteralPath(runtimeSpelling(path, 'slashes')));

function resolveGalleryPath(input: string): string {
  const raw = String(input || '').trim();
  if (!raw) return '';
  // Match the main API's virtual Trash and legacy output aliases. Absolute
  // paths remain literal so configured storage roots do not recurse here.
  const normalized = runtimeSpelling(raw, 'slashes');
  if (!isAbsolute(raw) && runtimeUnder(normalized, 'User/Trash')) {
    const suffix = normalized.slice('User/Trash'.length).replace(/^\/+/, '');
    return suffix ? resolve(galleryPaths.trashRoot(), suffix) : galleryPaths.trashRoot();
  }
  return resolveGalleryLiteralPath(normalized);
}

function createClientPathMapper(inputRoot: string, resolvedRoot: string) {
  const normalizedInputRoot = normalizePath(inputRoot);
  const normalizedResolvedRoot = normalizePath(resolvedRoot);
  const preserveRelativeRoot = Boolean(normalizedInputRoot) && !isAbsolute(normalizedInputRoot);
  return (resolvedPath: string) => {
    const normalizedResolvedPath = normalizePath(resolvedPath);
    if (!preserveRelativeRoot) return normalizedResolvedPath;
    if (normalizedResolvedPath === normalizedResolvedRoot) return normalizedInputRoot;
    const rel = normalizePath(relative(resolvedRoot, resolvedPath));
    if (!rel || rel.startsWith('..')) return normalizedResolvedPath;
    return normalizePath(join(normalizedInputRoot, rel));
  };
}

async function ensureDirectory(pathValue: string): Promise<string> {
  const resolved = resolveGalleryPath(pathValue);
  if (!resolved) throw new Error('Missing path');
  const stat = await fs.stat(resolved);
  if (!stat.isDirectory()) throw new Error('Path is not a directory');
  return resolved;
}

async function ensureListDirectory(pathValue: string): Promise<string> {
  try {
    return await ensureDirectory(pathValue);
  } catch (error) {
    // Match the main fallback's first-run behavior for the managed output root.
    // Missing user folders must stay missing instead of being created by browsing.
    const requested = normalizePath(pathValue);
    if (!galleryFolderDecision('browse', requested, (error as NodeJS.ErrnoException)?.code === 'ENOENT')) throw error;
    await fs.mkdir(MANAGED_OUTPUT, { recursive: true });
    return ensureDirectory(pathValue);
  }
}

async function inspectGalleryFile(pathValue: string, original = false) {
  const filePath = resolveGalleryPath(pathValue);
  if (!filePath) throw new Error('Missing path');
  const inspect = async () => {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) throw new Error('Path is not a file');
    return { filePath, stat };
  };
  return original ? originalMediaWorker.run(`media-open:${filePath}`, inspect) : inspect();
}

function galleryLane(params: URLSearchParams) {
  return normalizeWorkerLane(params.get('lane') || params.get('worker') || params.get('source'));
}

function corsPreflight(req: Request): Response {
  const origin = String(req.headers.get('origin') || '').trim();
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Vary': 'Origin',
    },
  });
}

async function runBunGalleryFsGet(reqUrl: URL, handler: () => Promise<Response> | Response): Promise<Response> {
  const startedAt = nowMs();
  const response = await handler();
  response.headers.set('X-Gallery-Core', 'bun');
  response.headers.set('X-Gallery-Bridge-Ms', String(Math.round((nowMs() - startedAt) * 10) / 10));
  traceGalleryService('bun_fs', {
    path: reqUrl.pathname,
    folderPath: reqUrl.searchParams.get('path') || '',
    status: response.status,
    durationMs: nowMs() - startedAt,
  }, 500);
  return response;
}

async function proxyToMain(req: Request, reqUrl: URL, api: boolean, stream: boolean): Promise<Response> {
  const bridgePath = api ? reqUrl.pathname : reqUrl.pathname.slice('/bridge'.length) || '/';
  const targetUrl = new URL(`${bridgePath}${reqUrl.search}`, BRIDGE_URL);
  if (targetUrl.origin !== new URL(BRIDGE_URL).origin) {
    return json({ error: 'Gallery bridge target denied' }, 400);
  }
  const headers = new Headers(req.headers);
  headers.delete('host');
  headers.delete('origin');
  headers.delete('referer');
  headers.delete('x-umbra-gallery-bridge-token');
  galleryActionOwnership.returnToMain(req, headers);

  const init: RequestInit & { duplex?: 'half' } = {
    method: req.method,
    headers,
    redirect: 'manual',
    // Gallery uploads, archive creation, and downloads can exceed a fixed
    // request deadline. Let the browser cancel the work when it disconnects.
    signal: req.signal,
  };

  if (stream) {
    // Avoid buffering an entire upload in this process before the main server
    // parses it. In particular, multipart media can be much larger than RAM.
    init.body = req.body;
    init.duplex = 'half';
  }

  try {
    const upstream = await fetch(targetUrl.toString(), init);
    const responseHeaders = new Headers(upstream.headers);
    return galleryActionOwnership.forwarded(withTrustedCors(req, new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    })));
  } catch (error: any) {
    return json({
      error: error?.message || 'Bridge request failed',
      target: targetUrl.toString(),
    }, 502);
  }
}

async function handleTree(reqUrl: URL): Promise<Response> {
  const startedAt = nowMs();
  const pathValue = reqUrl.searchParams.get('path') || '';
  const { force, invalidateSummary, warm } = galleryTreeRequest(reqUrl.searchParams);
  try {
    const ensureStartedAt = nowMs();
    const dirPath = await ensureDirectory(pathValue);
    const ensureMs = nowMs() - ensureStartedAt;
    const toClientPath = createClientPathMapper(pathValue, dirPath);
    const toResponseFolders = (folders: FolderTreeNode[]) => folders.map((folder) => ({
      name: folder.name,
      path: toClientPath(folder.path),
    }));
    registerPrewarmRoot(dirPath);
    if (force) {
      invalidateFolderTree(dirPath);
      if (invalidateSummary) invalidateFolderSummary(dirPath);
    }

    const cachedFolders = force ? null : getCachedFolderTree(dirPath);
    const workerStartedAt = nowMs();
    const folders = cachedFolders ?? await treeWorker.run(
      `tree:${dirPath}:force:${force ? startedAt : 0}`, () => scanFolderTreeEntries(dirPath, force));
    const workerMs = cachedFolders ? undefined : nowMs() - workerStartedAt;

    if (!cachedFolders && warm) setTimeout(() => {
      scheduleFolderSummaryPrewarm(dirPath);
      // Child discovery and warming are paced by the background scheduler.
    }, 0);
    traceGalleryService('tree', {
      folderPath: normalizePath(pathValue) || dirPath,
      folders: folders.length,
      ensureMs,
      workerMs,
      cacheHit: !!cachedFolders,
      durationMs: nowMs() - startedAt,
    });
    return json({ folders: toResponseFolders(folders) });
  } catch (error: any) {
    if (isMissingFsPathError(error)) {
      const folderPath = normalizePath(pathValue);
      invalidateFolderTree(folderPath, true);
      invalidateFolderSummary(folderPath, true);
      return json({
        folders: [],
        missing: true,
        path: folderPath,
      });
    }
    traceGalleryService('tree_error', {
      folderPath: normalizePath(pathValue),
      error: error?.message || 'Failed to list tree folders',
      durationMs: nowMs() - startedAt,
    }, 0);
    return json({ error: error?.message || 'Failed to list tree folders' }, 400);
  }
}

function createMissingListProgressivePayload(pathValue: string, sortBy: GallerySortBy, sortOrder: GallerySortOrder) {
  const folderPath = normalizePath(pathValue);
  return {
    folders: [],
    files: [],
    done: true,
    nextCursor: null,
    total: 0,
    sortBy,
    sortOrder,
    missing: true,
    path: folderPath,
  };
}

const directorySnapshots = new GalleryDirectorySnapshots();

async function buildListProgressivePayload(
  dirPath: string,
  clientFolderPath: string,
  cursor: number,
  limit: number,
  sortBy: GallerySortBy,
  sortOrder: GallerySortOrder,
  fastPage: boolean,
  requestedSnapshot?: string,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const traceStartedAt = nowMs();
  let readdirMs = 0;
  let planningMs = 0;
  let statUpsertMs = 0;
  let pageMs = 0;
  const normalizedClientFolderPath = normalizePath(clientFolderPath) || normalizePath(dirPath);
  const toClientPath = createClientPathMapper(normalizedClientFolderPath, dirPath);
  const readdirStartedAt = nowMs();
  const scope = { dirPath, clientFolderPath: normalizedClientFolderPath, sortBy, sortOrder, fastPage };
  let snapshot = requestedSnapshot ? directorySnapshots.get(requestedSnapshot, scope) : undefined;
  if (!snapshot) {
    const inventory = await scanGalleryInventory(dirPath, 'list');
    signal?.throwIfAborted();
    readdirMs = nowMs() - readdirStartedAt;
    const planningStartedAt = nowMs();
    snapshot = await planDirectoryPages(scope, inventory, toClientPath, galleryDb, signal);
    planningMs = nowMs() - planningStartedAt;
  }
  const folders = snapshot.folders;
  const pageStartedAt = nowMs();
  let snapshotId = requestedSnapshot;
  const { page, total, nextCursor, files } = await (async () => {
    try {
      const result = await readDirectoryPage<MediaFileRecord>(
        snapshot, cursor, limit, toClientPath, galleryDb, async candidates => {
          const started = nowMs();
          const valid = await statMediaCandidates(candidates, normalizedClientFolderPath, signal);
          signal?.throwIfAborted();
          const files = await upsertGalleryFilesBatched(normalizedClientFolderPath, valid, signal);
          statUpsertMs = nowMs() - started;
          return files;
        }, signal,
      );
      // An abandoned page cannot hand a new index to a client. Keep the
      // release guard active through stat, metadata and URL serialization.
      const files = await serializeGalleryFiles(result.page, signal);
      signal?.throwIfAborted();
      const retention = galleryPageRetention(!!snapshotId, fastPage, result.nextCursor !== null);
      if (retention === 2) snapshotId = directorySnapshots.remember(snapshot);
      return { ...result, files };
    } finally {
      if (!snapshotId) discardListingIndex(snapshot.index);
    }
  })();
  pageMs = nowMs() - pageStartedAt;

  const warm = warmPage(cursor, folders.length, page.length);
  if (warm) {
    scheduleFolderSummaryPrewarm(dirPath);
    for (const folder of folders.slice(0, warm.folders)) scheduleFolderSummaryPrewarm(folder.path);
    schedulePageThumbnailPrewarm(page, warm.files);
  }
  traceGalleryService('list_build', {
    folderPath: normalizedClientFolderPath,
    cursor,
    limit,
    sortBy,
    sortOrder,
    fastPage,
    folders: folders.length,
    mediaCandidates: snapshot.media.length,
    pageFiles: page.length,
    total,
    nextCursor,
    readdirMs,
    planningMs,
    statUpsertMs,
    pageMs,
    durationMs: nowMs() - traceStartedAt,
  }, 500);

  return {
    folders,
    files,
    inventorySignature: snapshot.inventorySignature,
    done: nextCursor == null,
    nextCursor,
    total,
    sortBy,
    sortOrder,
    ...(snapshotId ? { snapshot: snapshotId } : {}),
  };
}

async function handleListProgressive(reqUrl: URL, signal?: AbortSignal): Promise<Response> {
  const startedAt = nowMs();
  const pathValue = reqUrl.searchParams.get('path') || OUTPUT_ROOT;
  const { cursor, limit, sortBy, sortOrder, fastPage, force, snapshot } = listPolicy(reqUrl.searchParams);
  try {
    signal?.throwIfAborted();
    const ensureStartedAt = nowMs();
    const dirPath = await ensureListDirectory(pathValue);
    signal?.throwIfAborted();
    const ensureMs = nowMs() - ensureStartedAt;
    registerPrewarmRoot(dirPath);
    const mediaFolderKey = normalizePath(dirPath);
    recentlyOpenedMediaFolders.delete(mediaFolderKey);
    recentlyOpenedMediaFolders.set(mediaFolderKey, Date.now());
    while (galleryOverBudget('recent', recentlyOpenedMediaFolders.size)) recentlyOpenedMediaFolders.delete(recentlyOpenedMediaFolders.keys().next().value!);
    if (force && cursor === 0) {
      invalidateFolderTree(dirPath);
      invalidateFolderSummary(dirPath, true);
    }
    const requestKey = `list:${dirPath}:${normalizePath(pathValue)}:${sortBy}:${sortOrder}:${cursor}:${limit}:fast:${fastPage ? 1 : 0}:snapshot:${snapshot || ''}:force:${force ? startedAt : 0}`;
    const workerStartedAt = nowMs();
    const payload = await galleryWorker.runCancellable(requestKey, galleryPaths.bind(async (workSignal: AbortSignal) => (
      buildListProgressivePayload(dirPath, normalizePath(pathValue) || dirPath, cursor, limit, sortBy, sortOrder, fastPage, snapshot, workSignal)
    )), signal);
    const workerMs = nowMs() - workerStartedAt;
    traceGalleryService('list_progressive', {
      folderPath: normalizePath(pathValue) || dirPath,
      cursor,
      limit,
      sortBy,
      sortOrder,
      fastPage,
      ensureMs,
      workerMs,
      folders: Array.isArray(payload.folders) ? payload.folders.length : 0,
      files: Array.isArray(payload.files) ? payload.files.length : 0,
      total: payload.total,
      nextCursor: payload.nextCursor,
      done: payload.done,
      durationMs: nowMs() - startedAt,
    }, 250);
    return json(payload);
  } catch (error: any) {
    const status = galleryResultStatus(!!signal?.aborted, isSqliteBusy(error));
    if (status === 499) return new Response(null, { status });
    if (isMissingFsPathError(error)) {
      const folderPath = normalizePath(pathValue);
      invalidateFolderTree(folderPath, true);
      invalidateFolderSummary(folderPath, true);
      return json(createMissingListProgressivePayload(pathValue, sortBy, sortOrder));
    }
    traceGalleryService('list_progressive_error', {
      folderPath: normalizePath(pathValue),
      error: error?.message || 'Failed to list folder contents',
      durationMs: nowMs() - startedAt,
    }, 0);
    if (status === 503) return json({ error: 'Studio storage is busy. Please retry.', retryable: true }, 503);
    return json({ error: error?.message || 'Failed to list folder contents' }, 400);
  }
}

async function handleFolderSummary(reqUrl: URL): Promise<Response> {
  const pathValue = reqUrl.searchParams.get('path') || '';
  const normalizedInputPath = normalizePath(pathValue);
  try {
    const { force } = galleryTreeRequest(reqUrl.searchParams);
    const dirPath = await ensureDirectory(pathValue);
    registerPrewarmRoot(dirPath);

    const summary = await getFolderSummary(dirPath, force);
    // Renew the short-lived priority on completion of a potentially slow scan.
    try { registerPrewarmRoot(dirPath); } catch { /* best effort */ }

    return json({ ...summary, signature: `${summary.signature || ''}:metadata:${await galleryDb.getFolderMetadataRevision(dirPath)}` });
  } catch (error: any) {
    if (isMissingFsPathError(error)) {
      return json(createEmptyFolderSummary(normalizedInputPath || pathValue));
    }
    return json({ error: error?.message || 'Failed to summarize folder' }, 400);
  }
}

async function handleSearch(reqUrl: URL, signal?: AbortSignal): Promise<Response> {
  const startedAt = nowMs();
  const policy = searchPolicy(reqUrl.searchParams);
  const { query, sortBy, sortOrder, fileLimit, folderLimit, maxFolders, maxDurationMs } = policy;
  const empty = () => json({ query, files: [], folders: [], scannedFolders: 0, done: true });
  if (!policy.eligible) return empty();
  const rootValues = gallerySearchRoots(reqUrl.searchParams).map(normalizePath).filter(Boolean);
  const search = new MediaSearch<MediaFileRecord>('gallery', query, { sortBy, sortOrder, limit: fileLimit }, signal);
  try {
    const resolvedRoots: Array<{
      dirPath: string;
      clientRootPath: string;
      toClientPath: (resolvedPath: string) => string;
    }> = [];
    const seenRoots = new Set<string>();
    for (const rootValue of rootValues) {
      signal?.throwIfAborted();
      try {
        const dirPath = await ensureDirectory(rootValue);
        signal?.throwIfAborted();
        const key = gallerySearchPathKey(dirPath);
        if (!key || seenRoots.has(key)) continue;
        seenRoots.add(key);
        registerPrewarmRoot(dirPath);
        const toClientPath = createClientPathMapper(rootValue, dirPath);
        resolvedRoots.push({
          dirPath,
          clientRootPath: normalizePath(rootValue) || normalizePath(dirPath),
          toClientPath,
        });
      } catch {
        // Ignore roots that are currently unavailable; the UI may keep stale external entries.
      }
    }

    signal?.throwIfAborted();
    if (!resolvedRoots.length) return empty();

    // The index can outlive external moves and deletes. Verify hits against
    // disk before they consume the visible result limit, and refresh their
    // current stats/metadata without discarding tags or custom order.
    const authorizeIndexedPath = await createGalleryPathAuthorizer(resolvedRoots.map((root) => root.dirPath));
    type IndexedInput = Awaited<ReturnType<typeof statMediaCandidates>>[number];
    const liveInputs = new WeakMap<MediaFileRecord, IndexedInput>();
    const clientRoots = resolvedRoots.map(root => root.clientRootPath);
    const traversal = galleryDb.searchWindow(clientRoots, query);
    const indexedCapped = await indexedSearchPages(policy, () => nowMs() - startedAt,
      traversal.fetch,
      async (indexedFiles, batches) => {
        const matchingFiles = await search.files(indexedFiles);
        const reconcile = galleryMatchIndex(matchingFiles);
        const page: MediaFileRecord[] = [];
        for (const batch of batches(matchingFiles)) {
          const authorized = await Promise.all(batch.map(async (file) => {
            const absolutePath = resolveGalleryPath(file.path);
            return await authorizeIndexedPath(absolutePath) ? {
              name: file.name,
              kind: galleryMediaType(file.name) ?? 'image',
              absolutePath,
              clientPath: file.path,
              folderPath: file.folderPath,
            } : null;
          }));
          const permittedCandidates = authorized.filter((candidate): candidate is MediaCandidate => Boolean(candidate));
          const validInputs = await statMediaCandidates(permittedCandidates, '', signal);
          signal?.throwIfAborted();
          const { stale, indexed: rows } = reconcile(permittedCandidates, validInputs);
          traversal.defer(stale);
          for (const [index, input] of validInputs.entries()) {
            const indexed = rows[index];
            if (!indexed) continue;
            const file = search.refreshed(indexed, {
              size: input.size,
              createdMs: input.createdMs,
              modifiedMs: input.modifiedMs,
              revision: input.revision,
              metadataRevision: input.metadataRevision,
            });
            liveInputs.set(file, input);
            page.push(file);
          }
        }
        await search.merge(page);
      }, signal);
    // An absent path is not proof of deletion. A transfer may still own
    // this UID, or a new directory may already have children at this path.
    signal?.throwIfAborted();
    traversal.finish(indexedCapped);
    const indexedInputs = search.results.map(file => liveInputs.get(file)!);
    const indexedByFolder = galleryFolderGroups(indexedInputs);
    const refreshed: MediaFileRecord[] = [];
    for (const [folder, inputs] of indexedByFolder) {
      signal?.throwIfAborted();
      refreshed.push(...await search.files(await upsertGalleryFiles(folder, inputs)));
    }
    // Re-indexing can change the tags and priorities of our winners.
    if (indexedInputs.length) await search.merge(refreshed, true);
    const discovery = await discoverFolders({
      roots: resolvedRoots.map(({ dirPath, clientRootPath }) => ({ fullPath: dirPath, clientRootPath })),
      query, folderLimit, maxFolders, signal, authorize: authorizeIndexedPath,
      gallery: {
        map: (origin, path) => resolvedRoots[origin].toClientPath(path),
        expired: () => nowMs() - startedAt >= maxDurationMs,
        has: path => search.has(path),
        async onBatch(folder, candidates) {
          const inputs = await statMediaCandidates(candidates, folder, signal);
          signal?.throwIfAborted();
          await search.merge(await search.files(await upsertGalleryFiles(folder, inputs)));
        },
      },
    });
    signal?.throwIfAborted();
    const { scannedFolders } = discovery;
    const capped = indexedCapped || discovery.capped;
    const files = [...search.results];
    const folders = await rankedFolders(discovery.folders, folderLimit, signal);

    traceGalleryService('search', {
      query,
      roots: resolvedRoots.length,
      files: files.length,
      folders: folders.length,
      scannedFolders,
      capped,
      durationMs: nowMs() - startedAt,
    }, 250);

    return json({
      query,
      files: await serializeGalleryFiles(files, signal),
      folders,
      scannedFolders,
      done: !capped,
      sortBy,
      sortOrder,
    });
  } catch (error: any) {
    const status = galleryResultStatus(!!signal?.aborted, isSqliteBusy(error));
    if (status === 499) return new Response(null, { status });
    traceGalleryService('search_error', {
      query,
      error: error?.message || 'Gallery search failed',
      durationMs: nowMs() - startedAt,
    }, 0);
    if (status === 503) return json({ error: 'Studio storage is busy. Please retry.', retryable: true }, 503);
    return json({ error: error?.message || 'Gallery search failed' }, 400);
  } finally {
    await search.close();
  }
}

async function handleMetadataSearch(reqUrl: URL, signal?: AbortSignal): Promise<Response> {
  const startedAt = nowMs();
  const pathValue = reqUrl.searchParams.get('path') || '';
  const { query, limit, eligible } = simpleSearchPolicy(reqUrl.searchParams);
  try {
    if (!eligible) {
      return json({
        query,
        folderPath: normalizePath(pathValue),
        matches: [],
        total: 0,
      } satisfies MetadataSearchPayload);
    }
    const dirPath = await ensureDirectory(pathValue);
    registerPrewarmRoot(dirPath);
    const folderPath = normalizePath(pathValue) || normalizePath(dirPath);
    const authorizeMatch = await createGalleryPathAuthorizer([dirPath]);
    const matches = await liveMetadataMatches({
      limit, signal, resolve: resolveGalleryPath, authorize: authorizeMatch,
      expired: () => nowMs() - startedAt >= 5000,
      fetch: (size, offset) => galleryDb.searchFolderMetadata(folderPath, query, size, offset),
    });
    if (!matches) return json({ error: 'Metadata search timed out; refine the query' }, 503);
    traceGalleryService('metadata_search', {
      folderPath,
      query,
      matches: matches.length,
      durationMs: nowMs() - startedAt,
    }, 250);
    return json({
      query,
      folderPath,
      matches,
      total: matches.length,
    } satisfies MetadataSearchPayload);
  } catch (error: any) {
    if (signal?.aborted) return new Response(null, { status: 499 });
    traceGalleryService('metadata_search_error', {
      folderPath: normalizePath(pathValue),
      query,
      error: error?.message || 'Failed to search metadata',
      durationMs: nowMs() - startedAt,
    }, 0);
    return json({ error: error?.message || 'Failed to search metadata' }, 400);
  }
}

async function handleMkdir(payload: GalleryBody): Promise<Response> {
  try {
    const rawPath = String(payload.path || '').trim();
    const normalizedPath = normalizePath(rawPath);
    const decision = galleryFolderDecision('mkdir', normalizedPath, false, 0, !rawPath);
    if (decision === 2) return json({ error: 'Path required' }, 400);
    if (decision === 3) return json({ error: 'Invalid folder name' }, 400);

    const targetPath = resolveGalleryPath(normalizedPath);
    if (!targetPath) {
      return json({ error: 'Invalid path' }, 400);
    }

    const parentPath = normalizePath(join(targetPath, '..'));
    await ensureDirectory(parentPath);
    await fs.mkdir(targetPath, { recursive: true });

    invalidateFolderSummary(parentPath);
    invalidateFolderSummary(targetPath);
    invalidateFolderTree(parentPath);
    invalidateFolderTree(targetPath);
    registerPrewarmRoot(parentPath);
    registerPrewarmRoot(targetPath);
    scheduleFolderSummaryPrewarm(parentPath);
    scheduleFolderSummaryPrewarm(targetPath);

    return json({
      success: true,
      path: normalizePath(targetPath),
    });
  } catch (error: any) {
    return json({ error: error?.message || 'Failed to create folder' }, 400);
  }
}

type EmptyFolderCleanupMode = 'preview' | 'delete';

async function handleEmptyFolders(payload: GalleryBody, mode: EmptyFolderCleanupMode): Promise<Response> {
  try {
    const rawPath = String(payload.path || '').trim();
    if (!rawPath) return json({ error: 'Path required' }, 400);

    const rootPath = await ensureDirectory(rawPath);
    const toClientPath = createClientPathMapper(rawPath, rootPath);
    const { folders: emptyFolders, remove } = await planEmptyGalleryFolders(rootPath);
    if (mode === 'preview') {
      return json({
        success: true,
        rootPath: toClientPath(rootPath),
        folders: emptyFolders.map(toClientPath),
        count: emptyFolders.length,
      });
    }

    const deleted: string[] = [];
    const failed: Array<{ path: string; error: string }> = [];
    for (const folderPath of emptyFolders) {
      try {
        await remove(folderPath);
        deleted.push(toClientPath(folderPath));
      } catch (error: any) {
        failed.push({
          path: toClientPath(folderPath),
          error: error?.message || 'Failed to remove folder',
        });
      }
    }

    invalidateFolderTree(rootPath, true);
    invalidateFolderSummary(rootPath, true);
    registerPrewarmRoot(rootPath);
    scheduleFolderSummaryPrewarm(rootPath);

    return json({
      success: failed.length === 0,
      rootPath: toClientPath(rootPath),
      folders: emptyFolders.map(toClientPath),
      deleted,
      failed,
      count: emptyFolders.length,
      deletedCount: deleted.length,
      failedCount: failed.length,
    }, galleryFolderDecision('delete', rootPath, false, failed.length));
  } catch (error: any) {
    return json({ error: error?.message || 'Failed to clean empty folders' }, 400);
  }
}

async function permitGalleryPaths(paths: string[]) {
  return paths.length === 0 || galleryPermitted(paths, resolveGalleryPath, await galleryPaths.authorizer());
}

async function handleGalleryEdit(kind: 'addTags' | 'setTags' | 'reorder', body: GalleryBody,
  delegated: boolean): Promise<Response | null> {
  try {
    const result = await galleryEdit(kind, body, galleryDb, ensureDirectory, delegated ? undefined : permitGalleryPaths);
    if ('denied' in result) return null;
    return json(result, 'error' in result ? 400 : 200);
  } catch (error: any) {
    const busy = isSqliteBusy(error);
    const status = galleryResultStatus(false, busy, error instanceof CoreError ? error.status : 400);
    if (busy) return json({ error: 'Studio storage is busy. Please retry.', retryable: true }, status);
    const reason = { reorder: 'Failed to persist custom order', addTags: 'Failed to add tags', setTags: 'Failed to set tags' };
    return json({ error: error?.message || reason[kind] }, status);
  }
}

async function buildThumbnail(filePath: string, sizePx: number, quality: number, fitMode: 'cover' | 'contain'): Promise<Buffer> {
  const BunImage = (globalThis as any)?.Bun?.Image;
  const codec = galleryPreviewRoute('codec', fitMode === 'contain', typeof BunImage === 'function' && galleryStill(filePath),
    galleryMediaType(filePath) === 'video');
  if (codec === 1) {
    try {
      const output = await new BunImage(filePath)
        .resize(sizePx, sizePx, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality })
        .toBuffer();
      return Buffer.isBuffer(output) ? output : Buffer.from(output);
    } catch { /* Fall back to the normal still decoder. */ }
  }
  const input = codec === 2 ? await extractVideoFrame(filePath, sizePx, fitMode) : filePath;
  // A grid thumbnail only needs the first frame. Decoding every GIF/APNG frame
  // makes large folders expensive to scan and can create multi-frame WebP files.
  return sharp(input, { failOn: 'none' })
    .rotate()
    .resize(sizePx, sizePx, {
      fit: fitMode,
      position: 'centre',
    })
    .webp({ quality })
    .toBuffer();
}

async function handleThumbnail(req: Request, reqUrl: URL): Promise<Response> {
  const startedAt = nowMs();
  const pathValue = reqUrl.searchParams.get('path') || '';
  try {
    const { filePath, stat } = await inspectGalleryFile(pathValue);
    if (!galleryMediaType(filePath)) {
      return json({ error: 'Unsupported media format' }, 400);
    }

    const sizeKey = String(reqUrl.searchParams.get('size') || 'small').toLowerCase();
    const { sizePx, quality } = thumbnailPlan(reqUrl.searchParams, 'gallery', false);
    const fitMode = normalizeThumbnailFitMode(reqUrl.searchParams.get('fit'));
    const lane = galleryLane(reqUrl.searchParams);
    const revision = mediaFileRevision(stat);
    const etag = getThumbnailEtag(revision, sizePx, quality, fitMode);
    const cacheControl = galleryMediaCacheControl(reqUrl.searchParams.get('rev'));

    const ifNoneMatch = req.headers.get('if-none-match') || '';
    const cacheKey = getThumbnailCacheKey(filePath, sizePx, quality, fitMode);
    const cached = thumbnailCache.peek(cacheKey);
    const route = galleryPreviewRoute('response', ifNoneMatch === etag, cached?.etag === etag);
    if (route === 304) {
      traceGalleryService('thumbnail', {
        folderPath: normalizePath(pathValue),
        sizeKey,
        quality,
        fitMode,
        lane,
        cacheHit: true,
        status: 304,
        durationMs: nowMs() - startedAt,
      }, 750);
      return new Response(null, {
        status: 304,
        headers: {
          'Cache-Control': cacheControl,
          ETag: etag,
        },
      });
    }

    const cacheHit = route === 1;
    const cacheEntry = cacheHit ? cached! : await getOrBuildThumbnailBuffer(filePath, sizePx, quality, fitMode, lane, revision);
    const { buffer, etag: responseEtag } = cacheEntry;

    const response = new Response(buffer, {
      status: 200,
      headers: {
        'Content-Type': 'image/webp',
        'Content-Length': String(buffer.byteLength),
        'Cache-Control': cacheControl,
        ETag: responseEtag,
        'X-Thumbnail-Size': sizeKey,
        'X-Thumbnail-Quality': String(quality),
        'X-Thumbnail-Fit': fitMode,
        'X-Thumbnail-Lane': lane,
        'X-Thumbnail-Source': 'gallery-bridge-local',
      },
    });
    traceGalleryService('thumbnail', {
      folderPath: normalizePath(pathValue),
      sizeKey,
      quality,
      fitMode,
      lane,
      cacheHit,
      bytes: buffer.byteLength,
      durationMs: nowMs() - startedAt,
    }, cacheHit ? 750 : 250);
    return response;
  } catch (error: any) {
    traceGalleryService('thumbnail_error', {
      folderPath: normalizePath(pathValue),
      error: error?.message || 'Failed to render thumbnail',
      durationMs: nowMs() - startedAt,
    }, 0);
    return json({ error: error?.message || 'Failed to render thumbnail' }, 400);
  }
}

async function handleImage(req: Request, reqUrl: URL): Promise<Response> {
  try {
    const pathValue = reqUrl.searchParams.get('path') || '';
    const { filePath, stat: source } = await inspectGalleryFile(pathValue, true);
    if (!isGalleryMediaReadPath(filePath)) return json({ error: 'Invalid media path' }, 403);
    const lane = galleryLane(reqUrl.searchParams);
    const cacheControl = galleryMediaCacheControl(reqUrl.searchParams.get('rev'));
    const ifNoneMatch = req.headers.get('if-none-match') || '';
    const ext = extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const { maxLongSide, quality, grid } = mediaPlan(reqUrl.searchParams, 'gallery', filePath, false);
    if (grid) {
      const plan = galleryGridPlan(source, maxLongSide, quality);
      const previewHeaders = {
        'Content-Type': 'image/webp',
        'Cache-Control': cacheControl,
        ETag: plan.validator,
        'X-Grid-Preview': '1',
        'X-Grid-Preview-Max': String(maxLongSide),
        'X-Grid-Preview-Quality': String(quality),
        'X-Image-Lane': lane,
        'X-Image-Source': 'gallery-bridge-local',
      };
      if (studioValidator(ifNoneMatch, previewHeaders.ETag)) {
        return new Response(null, { status: 304, headers: previewHeaders });
      }
      const preview = await getOrBuildThumbnailBuffer(filePath, maxLongSide, quality, 'contain', lane, plan.revision);
      // A retry may have rendered a later revision than the original plan.
      if (preview.etag !== plan.thumbnailTag) {
        const latest = galleryGridPlan(await fs.stat(filePath), maxLongSide, quality);
        if (preview.etag !== latest.thumbnailTag) throw new Error('Thumbnail source changed during generation');
        previewHeaders.ETag = latest.validator;
        if (studioValidator(ifNoneMatch, previewHeaders.ETag)) return new Response(null, { status: 304, headers: previewHeaders });
      }
      return new Response(preview.buffer, {
        headers: { ...previewHeaders, 'Content-Length': String(preview.buffer.byteLength) },
      });
    }

    const file = Bun.file(filePath);
    const lastModified = new Date(source.mtimeMs).toUTCString();
    const baseHeaders: Record<string, string> = {
      'Content-Type': contentType,
      ...galleryMediaSecurityHeaders(filePath),
      'Cache-Control': cacheControl,
      ETag: galleryImageTag(source),
      'Last-Modified': lastModified,
      'Accept-Ranges': 'bytes',
      'X-Image-Lane': lane,
      'X-Image-Source': 'gallery-bridge-local',
    };
    return serveOriginalMedia(req, file, source.size, baseHeaders);
  } catch (error: any) {
    return json({ error: error?.message || 'Failed to load image' }, 404);
  }
}

async function handleMetadata(reqUrl: URL): Promise<Response> {
  const startedAt = nowMs();
  const pathValue = reqUrl.searchParams.get('path') || '';
  try {
    const { filePath, stat } = await inspectGalleryFile(pathValue);
    const format = galleryMediaType(filePath);
    if (!format) {
      return json({ error: 'Unsupported media format' }, 400);
    }

    const etag = await metadataFileRevision(filePath, mediaFileRevision(stat));
    const key = normalizePath(filePath);
    const cached = metadataCache.read(key, etag);
    const value = cached ?? await metadataWorker.run(`metadata:${filePath}:${etag}`, async () => {
      const workerCached = metadataCache.read(key, etag);
      if (workerCached) return workerCached;
      const currentRevision = async () => metadataFileRevision(filePath, mediaFileRevision(await fs.stat(filePath)));
      if (await currentRevision() !== etag) throw new Error('Media metadata changed; retry the request');
      const parsed = (await MetadataParser.parse(filePath)) || {};
      if (await currentRevision() !== etag) throw new Error('Media metadata changed; retry the request');
      const mediaKind = format === 'video' ? 'video' : 'image';
      const payload: CachedMetadata = {
        type: mediaKind,
        name: basename(filePath),
        size: stat.size,
        modified: stat.mtime.toISOString(),
        ...parsed,
      };
      if (key) metadataCache.set(key, payload, etag);
      return payload;
    });

    traceGalleryService('metadata', {
      folderPath: normalizePath(pathValue),
      cacheHit: !!cached,
      format: value.format || '',
      durationMs: nowMs() - startedAt,
    }, cached ? 500 : 250);
    return json(value);
  } catch (error: any) {
    traceGalleryService('metadata_error', {
      folderPath: normalizePath(pathValue),
      error: error?.message || 'Failed to scan metadata',
      durationMs: nowMs() - startedAt,
    }, 0);
    return json({ error: error?.message || 'Failed to scan metadata' }, 400);
  }
}

const galleryActionOwnership = createGalleryActionOwnership();
const galleryActionLogger = createActionLogger({ process: 'Gallery', frame: true, suppressed: galleryActionOwnership.suppressed });

const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  // Match the main server's idle window for local Gallery scans and media.
  idleTimeout: 120,
  fetch: galleryActionLogger.wrap(async (req, server: Bun.Server<undefined>) => {
    const reqUrl = new URL(req.url);
    const access = galleryAccess(req, reqUrl, BRIDGE_URL, PORT, BRIDGE_TOKEN);
    if (!access.allowed) return json({ error: 'Gallery bridge request denied' }, 403);
    if (access.preflight) return corsPreflight(req);

    const plan = galleryDispatch(reqUrl, req.method, !!BRIDGE_TOKEN, access.delegated);
    // Local mutations use one body for authorization and execution.
    // Forwarded uploads keep their stream even under a local API prefix.
    const body = plan.parseBody ? await req.json().catch(() => ({})) as GalleryBody : undefined;
    const dispatch = () => dispatchGallery(req, reqUrl, server, plan, body, access.delegated);
    return plan.settings ? galleryPaths.run(dispatch) : dispatch();
  }),
});

async function dispatchGallery(
  req: Request,
  reqUrl: URL,
  server: Bun.Server<undefined>,
  plan: ReturnType<typeof galleryDispatch>,
  body: GalleryBody | undefined,
  delegated: boolean,
) {
  // Local tag edits check resolved pairs at commit. All other UID paths
  // are inspected here before entering the corresponding handler.
  if (plan.settings && !delegated) {
    const paths = await galleryRequestPaths(req, reqUrl, delegated, body,
      plan.editChecks ? undefined : ids => galleryDb.resolvePathsForUids(ids));
    if (!await permitGalleryPaths(paths)) return json({ error: 'Access denied' }, 403);
  }
  galleryActionOwnership.accept(req, BRIDGE_TOKEN);

  const route = plan.action;
  if (route === 'healthDenied') return json({ error: 'Gallery bridge health denied' }, 403);
  if (route === 'health') {
    return withTrustedCors(req, json({
      ok: true,
      tokenAccepted: BRIDGE_TOKEN.length > 0,
      host: HOST,
      port: PORT,
      rootDir: ROOT_DIR,
      bridgeUrl: BRIDGE_URL,
      publicDir: PUBLIC_DIR,
      queues: {
        tree: treeWorker.stats(),
        sidebar: sidebarWorker.stats(),
        gallery: galleryWorker.stats(),
        filmstrip: filmstripWorker.stats(),
        metadata: metadataWorker.stats(),
        originalMedia: originalMediaWorker.stats(),
      },
      cache: {
        thumbnails: thumbnailCache.size,
        thumbnailBytes: thumbnailCache.bytes,
        thumbnailInFlight: thumbnailBuildInFlight.size,
        folderTrees: folderTreeCache.size,
        watchedTreeFolders: treeChanges.size,
        folderSummaries: folderSummaryCache.size,
        metadata: metadataCache.size,
        prewarmRoots: backgroundWarmup.size,
      },
      core: {
        engine: 'bun',
        rustEnabled: false,
      },
    }));
  }

  if (route === 'changes') {
    const watch = galleryWatchRequest(reqUrl.searchParams.getAll('path'), resolveGalleryPath);
    if ('error' in watch) return withTrustedCors(req, json({ error: watch.error }, watch.status));
    try {
      const changes = await treeChanges.wait(watch.keys, reqUrl.searchParams.get('cursor') || '', req.signal);
      return withTrustedCors(req, json({ cursor: changes.cursor, paths: watch.expand(changes.paths) }));
    } catch (error) {
      const status = galleryWaitError(req.signal.aborted);
      return withTrustedCors(req, json({ error: error instanceof Error ? error.message : 'Folder watch unavailable' }, status));
    }
  }

  if (route === 'bridge' || route === 'api') {
    // The main server owns the timeout for uploads and long downloads.
    server.timeout(req, 0);
    return proxyToMain(req, reqUrl, route === 'api', plan.stream);
  }
  if (route === 'static') return serveStaticFile(PUBLIC_DIR, reqUrl.pathname, 'gallery', MIME_TYPES);

  const local = () => {
    switch (route) {
      case 'tree': return handleTree(reqUrl);
      case 'list': return handleListProgressive(reqUrl, req.signal);
      case 'summary': return handleFolderSummary(reqUrl);
      case 'search': return handleSearch(reqUrl, req.signal);
      case 'metadataSearch': return handleMetadataSearch(reqUrl, req.signal);
      case 'metadata': return handleMetadata(reqUrl);
      case 'thumbnail': return handleThumbnail(req, reqUrl);
      case 'image': return handleImage(req, reqUrl);
      case 'mkdir': return handleMkdir(body!);
      case 'preview':
      case 'delete': return handleEmptyFolders(body!, route);
      case 'reorder':
      case 'addTags':
      case 'setTags': return handleGalleryEdit(route, body!, delegated);
    }
  };
  const response = await (plan.timed ? runBunGalleryFsGet(reqUrl, local) : local());
  return response ? withTrustedCors(req, response) : json({ error: 'Access denied' }, 403);
}

registerPrewarmRoot(MANAGED_OUTPUT, true);
const folderPrewarmTimer = setInterval(() => {
  treeChanges.retireIdle();
  runPeriodicPrewarmCycle();
}, FOLDER_SUMMARY_PREWARM_INTERVAL_MS);
if (typeof (folderPrewarmTimer as any).unref === 'function') {
  (folderPrewarmTimer as any).unref();
}

if (process.env.UMBRA_GALLERY_PARENT_PIPE === '1' && BRIDGE_TOKEN) {
  let closing = false;
  const finish = async () => {
    if (closing) return;
    closing = true;
    clearInterval(folderPrewarmTimer);
    // Stop accepting work, then allow active requests, thumbnails and
    // queued SQLite commits to finish before the exit handlers close the DB.
    const forceClose = setTimeout(() => { void server.stop(true); }, 5000);
    await server.stop(false);
    clearTimeout(forceClose);
    await Promise.allSettled(thumbnailBuildInFlight.values());
    await galleryDb.drainWrites();
    await backgroundWarmup.close();
    await drainBloodSessions();
    process.exit(0);
  };
  process.stdin.once('data', chunk => {
    if (chunk.toString() === 'Q') void finish();
  });
  process.stdin.once('end', () => { void finish(); });
}

process.on('exit', () => {
  clearInterval(folderPrewarmTimer);
  folderRevisions.close();
  treeChanges.close();
  void backgroundWarmup.close();
  try {
    galleryDb.close();
  } catch {
    // ignore close errors during shutdown
  }
});

console.log(`[GalleryBridge] Serving at http://${HOST}:${PORT}`);
console.log(`[GalleryBridge] Root dir: ${ROOT_DIR}`);
console.log(`[GalleryBridge] Forwarding /bridge/* to ${BRIDGE_URL}`);
console.log(`[GalleryBridge] Local FS endpoints active: /api/fs/tree, /api/fs/list-progressive, /api/fs/folder-summary, /api/fs/search, /api/fs/metadata-search, /api/fs/reorder, /api/fs/tags/add, /api/fs/tags/set, /api/fs/thumbnail, /api/fs/image, /api/fs/metadata`);
console.log(`[GalleryBridge] Static root: ${PUBLIC_DIR}`);
