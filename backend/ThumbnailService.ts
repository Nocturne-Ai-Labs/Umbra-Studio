/**
 * Thumbnail Generation Service
 * Generates and caches thumbnails for images and videos
 * Uses bounded memory and a 2 GiB on-disk cache
 */

import { join, resolve } from 'path';
import { homedir } from 'os';
import { stat } from 'fs/promises';
import { generationRules } from './native/GenerationRules';
import { runBlood, withThumbnailInventory } from './native/BloodSession';
import { MediaPixels } from './native/MediaPixels';
import { thumbnailCacheAction, ThumbnailSlots, type ThumbnailOperation } from './native/ThumbnailWork';
import { ThumbnailMemory } from './native/ThumbnailMemory';
import { createHash, randomUUID } from 'crypto';
import { extractVideoFrame } from '../gallery/GalleryVideoThumbnail';
import { runFfmpegPreview } from './FfmpegPreviewProcess';
import { mediaFileRevision } from './mediaFileRevision';
import { ThumbnailDisk } from './native/ThumbnailDisk';
import {
  planThumbnail, planThumbnailEffects, type PreviewOptions, type PreviewRecipe, type ThumbnailFormat,
  type ThumbnailOptions, type ThumbnailSize, type ThumbnailVariant,
} from './native/ThumbnailPlanner';

// 2GB cache limit
const MAX_CACHE_SIZE_BYTES = 2 * 1024 * 1024 * 1024;
const CACHE_KEY_VERSION = 'v2';
function thumbnailStep(event: number, flags = 0, value = 0) {
  return generationRules().studioThumbnailStep(event, flags, value);
}

interface DiskCacheStats {
  count: number;
  sizeBytes: number;
  sizeMB: number;
  maxSizeMB: number;
  percentUsed: number;
}

async function sourceMatches(path: string, revision: string): Promise<boolean> {
  try { return mediaFileRevision(await stat(path)) === revision; }
  catch { return false; }
}

function resolveDefaultThumbnailCacheDir(): string {
  const explicit = process.env.UMBRA_THUMBNAIL_CACHE_DIR?.trim();
  if (explicit) return explicit;

  const sharedCacheRoot = process.env.UMBRA_CACHE_DIR?.trim();
  if (sharedCacheRoot) return join(sharedCacheRoot, 'thumbnails');

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA?.trim() || join(homedir(), 'AppData', 'Local');
    return join(localAppData, 'Umbra Studio', 'Cache', 'thumbnails');
  }

  const xdgCache = process.env.XDG_CACHE_HOME?.trim();
  if (xdgCache) return join(xdgCache, 'Umbra Studio', 'thumbnails');

  return join(homedir(), '.cache', 'Umbra Studio', 'thumbnails');
}

export class ThumbnailService {
  private readonly cacheDir: string;
  private readonly disk: ThumbnailDisk;
  private readonly configuredSlots = Number.parseInt(process.env.UMBRA_THUMBNAIL_GENERATION_CONCURRENCY || '3', 10);
  private sharpLoading?: Promise<typeof import('sharp').default | null>;
  private readonly memoryCache = new ThumbnailMemory();
  private readonly pendingReads = new Map<string, Promise<Buffer | null>>();
  private readonly pendingGenerations = new Map<string, Promise<Buffer | null>>();
  private readonly cacheOperations = new Map<string, Set<ThumbnailOperation>>();
  private cacheClearBarrier: Promise<void> | null = null;
  private fullClear: Promise<void> | null = null;
  private readonly prefixClears = new Map<string, Promise<void>>();
  private readonly cacheLane = randomUUID();
  private cacheInventoryInFlight: Promise<DiskCacheStats> | null = null;
  private cacheLimitEnforceInFlight: Promise<void> | null = null;
  private lastCacheLimitEnforceAt = 0;
  private readonly slots = new ThumbnailSlots(this.configuredSlots);

  constructor(cacheDir: string = resolveDefaultThumbnailCacheDir()) {
    this.cacheDir = resolve(cacheDir);
    // The native writer creates its directory lazily on first use.
    this.disk = new ThumbnailDisk(this.cacheDir, this.cacheLane);
  }

  /**
   * Lazily load sharp to avoid startup crashes if not installed
   */
  private getSharp(): Promise<typeof import('sharp').default | null> {
    // Concurrent misses share the first load as well as its eventual result.
    return this.sharpLoading ??= import('sharp').then(module => {
      console.log('[ThumbnailService] Sharp loaded successfully');
      return module.default;
    }).catch(() => {
      console.warn('[ThumbnailService] Sharp not available, thumbnails will redirect to originals');
      return null;
    });
  }

  private getBunImageConstructor(): any | null {
    const ctor = (globalThis as any)?.Bun?.Image;
    return typeof ctor === 'function' ? ctor : null;
  }

  private async generateBunImageThumbnail(
    imagePath: string,
    targetWidth: number,
    format: 'webp' | 'jpeg',
    quality: number,
  ): Promise<Buffer | null> {
    const BunImage = this.getBunImageConstructor();
    if (!BunImage) return null;

    try {
      const image = new BunImage(imagePath);
      const resized = image.resize(targetWidth, targetWidth, {
        fit: 'inside',
        withoutEnlargement: true,
      });
      const encoder = format === 'jpeg' ? resized.jpeg({ quality }) : resized.webp({ quality });
      const output = await encoder.toBuffer();
      return Buffer.isBuffer(output) ? output : Buffer.from(output);
    } catch {
      return null;
    }
  }

  // A synchronous prefix lets a clear invalidate even an in-flight stat.
  private getSourceCachePrefix(imagePath: string): string {
    return createHash('md5').update(`${CACHE_KEY_VERSION}|${imagePath}`).digest('hex').slice(0, 12) + '_';
  }

  private pendingClear(cacheKey: string) {
    const prefix = this.prefixClears.size ? this.prefixClears.get(cacheKey.slice(0, 13)) : undefined;
    const action = thumbnailCacheAction('barrier', true, !!this.fullClear, !!prefix);
    return action === 1 ? this.fullClear : action === 2 ? prefix : undefined;
  }

  private async readCachedBuffer(cacheKey: string): Promise<Buffer | null> {
    let clearing;
    while ((clearing = this.pendingClear(cacheKey))) await clearing;
    const cached = this.memoryCache.get(cacheKey);
    const pending = this.pendingReads.get(cacheKey);
    const action = thumbnailCacheAction('read', true, !!cached, !!pending);
    if (action === 1) return cached;
    if (action === 2) return pending!;
    // Coalesce the disk read and key-bound digest check, including misses.
    const task = this.readDiskEntry(cacheKey).finally(() => {
      if (this.pendingReads.get(cacheKey) === task) this.pendingReads.delete(cacheKey);
    });
    this.pendingReads.set(cacheKey, task);
    return task;
  }

  private async readDiskEntry(cacheKey: string): Promise<Buffer | null> {
    const operation = this.beginCacheOperation(cacheKey);
    try {
      const buffer = await this.disk.read(cacheKey, operation);
      if (!buffer || !operation.valid) return null;
      await this.memoryCache.set(cacheKey, buffer);
      return operation.valid ? buffer : null;
    } catch {
      return null;
    } finally {
      this.endCacheOperation(cacheKey, operation);
    }
  }

  private beginCacheOperation(cacheKey: string, deferred = false): ThumbnailOperation {
    const operation = { valid: true, deferred };
    const operations = this.cacheOperations.get(cacheKey) || new Set<ThumbnailOperation>();
    operations.add(operation);
    this.cacheOperations.set(cacheKey, operations);
    return operation;
  }

  private endCacheOperation(cacheKey: string, operation: ThumbnailOperation): void {
    const operations = this.cacheOperations.get(cacheKey);
    operations?.delete(operation);
    if (operations?.size === 0) this.cacheOperations.delete(cacheKey);
  }

  private async publishCacheBuffer(cacheKey: string, buffer: Buffer, operation: ThumbnailOperation): Promise<void> {
    if (!operation.valid || buffer.length === 0) return;
    await this.memoryCache.set(cacheKey, buffer);
    if (!operation.valid) return;
    try {
      if (await this.disk.publish(cacheKey, buffer, operation)) {
        this.cacheInventoryInFlight = null;
        if (operation.valid) this.scheduleCacheLimitEnforcement();
      }
    } catch {
      // Disk caching is optional. A successful decode remains usable in memory.
    }
  }

  private async plannedPreview(
    path: string,
    variant: ThumbnailVariant,
    options: PreviewOptions,
    render: ((recipe: PreviewRecipe) => Promise<Buffer | null>) | null = recipe => this.renderPreview(path, recipe),
    observed?: string,
    deferred = false,
  ): Promise<Buffer | null> {
    const prefix = this.getSourceCachePrefix(path);
    const planning = this.beginCacheOperation(prefix);
    try {
      const recipe = await planThumbnail(path, variant, options, observed);
      if (!planning.valid || !recipe || !recipe.cacheKey.startsWith(prefix)) return null;
      const { cacheKey, revision } = recipe;
      const cached = await this.readCachedBuffer(cacheKey);
      const action = thumbnailCacheAction('plan', planning.valid, !!cached, !!render, deferred);
      if (!action) return null;
      // A file can be replaced while the plan, disk read or codec slot
      // is pending. Never serve the old bytes or decode that replacement.
      if (action === 1) return await sourceMatches(path, revision) && planning.valid ? cached : null;
      // A deferred miss can use this exact plan. The keyed operation
      // outlives the HTTP response and a clear can still revoke it.
      const request = this.getOrGenerate(cacheKey, operation => this.withGenerationSlot(async () => {
        if (!operation.valid || !planning.valid) return null;
        if (!await sourceMatches(path, revision) || !operation.valid) return null;
        return render!(recipe);
      }, operation), { path, revision }, planning, deferred);
      if (action === 3) {
        void request.catch(() => null);
        return null;
      }
      return await request;
    } catch (error) {
      console.error(`[ThumbnailService] Failed to prepare ${variant}:`, error);
      return null;
    } finally {
      this.endCacheOperation(prefix, planning);
    }
  }

  readCachedThumbnail(imagePath: string, options: ThumbnailOptions): Promise<Buffer | null> {
    return this.plannedPreview(imagePath, 'thumbnail', options, null);
  }

  async getOrGenerateDerivedPreview(
    sourcePath: string,
    recipe: string,
    revision: string,
    generate: () => Promise<Buffer>,
  ): Promise<Buffer> {
    const hash = createHash('sha256').update(JSON.stringify(['derived-v1', recipe, revision])).digest('hex');
    const prefix = this.getSourceCachePrefix(sourcePath);
    const cacheKey = `${prefix}${hash}_derived.webp`;
    // Register before the first disk read. A clear between a miss and
    // publication must not silently recreate a just-cleared entry.
    const planning = this.beginCacheOperation(prefix);
    try {
      const cached = await this.readCachedBuffer(cacheKey);
      if (!planning.valid || !await sourceMatches(sourcePath, revision) || !planning.valid) {
        throw new Error('Preview generation returned no data');
      }
      if (cached) return cached;
      // Gallery owns its foreground/background scheduling policy.
      const generated = await this.getOrGenerate(cacheKey, generate, { path: sourcePath, revision }, planning);
      if (!generated) throw new Error('Preview generation returned no data');
      return generated;
    } finally { this.endCacheOperation(prefix, planning); }
  }

  private async getOrGenerate(
    cacheKey: string,
    generate: (operation: ThumbnailOperation) => Promise<Buffer | null>,
    source: { path: string; revision: string },
    planning: ThumbnailOperation,
    deferred = false,
  ): Promise<Buffer | null> {
    let clearing;
    while ((clearing = this.pendingClear(cacheKey))) await clearing;
    // Another producer can publish between a disk miss and this turn.
    // A late memory hit must still describe the requested source revision.
    const published = this.memoryCache.get(cacheKey);
    const existing = this.pendingGenerations.get(cacheKey);
    const choice = thumbnailCacheAction('generate', planning.valid, !!published, !!existing, deferred);
    if (!choice) return null;
    if (choice === 1) return await sourceMatches(source.path, source.revision) && planning.valid ? published : null;
    if (choice === 4) {
      for (const owner of this.cacheOperations.get(cacheKey) ?? []) this.slots.promote(owner);
    }
    if (existing) return existing;

    const operation = this.beginCacheOperation(cacheKey, deferred);
    const nextPromise = Promise.resolve().then(() => operation.valid ? generate(operation) : null).then(async buffer => {
      if (buffer && !await sourceMatches(source.path, source.revision)) return null;
      if (buffer) await this.publishCacheBuffer(cacheKey, buffer, operation);
      return buffer;
    }).finally(() => {
      this.endCacheOperation(cacheKey, operation);
      if (this.pendingGenerations.get(cacheKey) === nextPromise) this.pendingGenerations.delete(cacheKey);
    });

    this.pendingGenerations.set(cacheKey, nextPromise);
    return nextPromise;
  }

  private withGenerationSlot<T>(task: () => Promise<T>, operation: ThumbnailOperation) {
    return this.slots.run(operation, task);
  }

  private scheduleCacheLimitEnforcement(): void {
    const now = Date.now();
    if (!thumbnailStep(1, +!!this.cacheLimitEnforceInFlight, now - this.lastCacheLimitEnforceAt)) return;

    this.lastCacheLimitEnforceAt = now;
    void this.enforceCacheLimit();
  }

  private async diskCache<T>(request: object): Promise<T> {
    return runBlood<T>('thumbnail', { ...request, directory: this.cacheDir, limitBytes: MAX_CACHE_SIZE_BYTES },
      { lane: this.cacheLane, timeoutMs: 120_000 });
  }

  private inventory(token?: string): Promise<DiskCacheStats> {
    if (!token && this.cacheInventoryInFlight) return this.cacheInventoryInFlight;
    const task = this.diskCache<DiskCacheStats>({ action: token ? 'scan' : 'stats', token });
    this.cacheInventoryInFlight = task;
    const clear = () => {
      if (this.cacheInventoryInFlight === task) this.cacheInventoryInFlight = null;
    };
    void task.then(clear, clear);
    return task;
  }

  enforceCacheLimit(): Promise<void> {
    if (this.cacheLimitEnforceInFlight) return this.cacheLimitEnforceInFlight;
    const task = withThumbnailInventory(this.cacheLane, () => this.trimDiskCache()).catch(error => {
      console.error('[ThumbnailService] Failed to enforce cache limit:', error);
    }).finally(() => {
      this.cacheLimitEnforceInFlight = null;
    });
    this.cacheLimitEnforceInFlight = task;
    return task;
  }

  private async trimDiskCache(): Promise<void> {
    // Inventory and sorting run outside the publication queue. Blood retains
    // file identities and rechecks each victim in a bounded mutation batch.
    const token = randomUUID();
    if ((await this.inventory(token)).sizeBytes <= MAX_CACHE_SIZE_BYTES) return;
    let removed = 0;
    while (true) {
      const batch = await this.disk.mutate(() =>
        this.diskCache<{ removed: number; more: boolean }>({ action: 'trim', token }));
      removed += batch.removed;
      this.cacheInventoryInFlight = null;
      if (!batch.more) break;
    }
    if (removed) console.log(`[ThumbnailService] Cache cleanup: removed ${removed} files to stay under 2GB limit`);
  }

  /**
   * Generate a thumbnail for an image
   */
  generateThumbnail(
    imagePath: string,
    options: ThumbnailOptions = { size: 'medium' },
    observed?: string,
    deferred = false,
  ): Promise<Buffer | null> {
    return this.plannedPreview(imagePath, 'thumbnail', options, undefined, observed, deferred);
  }

  generateGridPreview(
    imagePath: string,
    options: { maxLongSide?: number; quality?: number; format?: ThumbnailFormat } = {},
    observed?: string,
  ): Promise<Buffer | null> {
    return this.plannedPreview(imagePath, 'grid', options, undefined, observed);
  }

  generateOriginalWebpPreview(imagePath: string, options: { quality?: number } = {}, observed?: string): Promise<Buffer | null> {
    return this.plannedPreview(imagePath, 'viewer', options, undefined, observed);
  }

  private async renderPreview(path: string, recipe: PreviewRecipe): Promise<Buffer | null> {
    const { renderer, clip, width, format, quality, edits } = recipe;
    if (renderer === 'preview') {
      return clip && runFfmpegPreview(clip.args, { timeoutMs: clip.timeoutMs, maxBytes: clip.maxBytes });
    }
    if (renderer === 'frame') return extractVideoFrame(path, width, 'contain', { format, quality });
    if (renderer === 'bun') {
      const result = await this.generateBunImageThumbnail(path, width, format, quality);
      if (result) return result;
    }
    const sharp = await this.getSharp();
    if (!sharp) return null;
    let pipeline = sharp(path);
    for (const task of recipe.sharpTasks) {
      switch (task) {
        case 'rotate': pipeline = pipeline.rotate(); break;
        case 'modulate': {
          // Preserve the codec host's exact power and clamp rounding.
          const brightness = Math.min(4, Math.max(0.2, Math.pow(2, edits!.exponent)));
          pipeline = pipeline.modulate({ brightness, saturation: edits!.saturation });
          break;
        }
        case 'linear': pipeline = pipeline.linear(edits!.slope, edits!.intercept); break;
        case 'recombine':
          pipeline = pipeline.recomb([[edits!.red, 0, 0], [0, edits!.green, 0], [0, 0, edits!.blue]]);
          break;
        case 'sharpen': pipeline = pipeline.sharpen({ sigma: edits!.sigma }); break;
        case 'resize':
          pipeline = pipeline.resize(width, width, { fit: 'inside', withoutEnlargement: true, fastShrinkOnLoad: true });
          break;
        case 'png': pipeline = sharp(await pipeline.png().toBuffer()); break;
        case 'effects': {
          const { data, info } = await pipeline.png().toBuffer({ resolveWithObject: true });
          pipeline = sharp(await this.applySupportedEffectsToBuffer(sharp, data, recipe.layers, info));
          break;
        }
        case 'jpeg': return pipeline.jpeg(recipe.jpeg!).toBuffer();
        case 'webp': return pipeline.webp(recipe.webp!).toBuffer();
        default: throw new Error('Unknown thumbnail codec task.');
      }
    }
    throw new Error('Missing thumbnail encoder plan.');
  }

  private async applySupportedEffectsToBuffer(
    sharpLib: any, inputBuffer: Buffer, layers: PreviewRecipe['layers'], { width, height }: { width: number; height: number },
  ): Promise<Buffer> {
    const plan = await planThumbnailEffects(width, height, layers);
    let current = sharpLib(inputBuffer);

    let worker: MediaPixels | undefined;
    try {
      for (const step of plan.steps) {
        if (step.kind === 'pixelate') {
          current = current
            .resize(step.width, step.height, { fit: 'fill', kernel: 'nearest' })
            .resize(width, height, { fit: 'fill', kernel: 'nearest' });
        } else if (step.kind === 'vignette') {
          current = current.composite([{ input: Buffer.from(step.svg), blend: step.blend }]);
        } else if (step.kind === 'film_grain') {
          worker ??= new MediaPixels();
          const noise = await worker.grain(width, height, step.spread, step.alpha);
          current = current.composite([{ input: noise, raw: { width, height, channels: 4 }, blend: step.blend }]);
        }
      }
    } finally {
      await worker?.close();
    }
    return current.png().toBuffer();
  }

  generateVideoPreview(
    videoPath: string,
    options: { size?: ThumbnailSize; duration?: number; fps?: number } = {},
    observed?: string,
  ): Promise<Buffer | null> {
    return this.plannedPreview(videoPath, 'preview', options, undefined, observed);
  }

  generateVideoThumbnail(
    videoPath: string,
    options: Omit<ThumbnailOptions, 'sidecar'> = { size: 'medium' },
  ): Promise<Buffer | null> {
    return this.plannedPreview(videoPath, 'frame', options);
  }

  /**
   * Clear cache for a specific image or all cache
   */
  async clearCacheForPaths(imagePaths: string[]): Promise<void> {
    const prefixes = new Set(
      imagePaths
        .map((imagePath) => String(imagePath || '').trim())
        .filter(Boolean)
        .map((imagePath) => this.getSourceCachePrefix(imagePath))
    );
    if (prefixes.size) await this.clearMatchingCache(prefixes);
  }

  private clearMatchingCache(prefixes?: Set<string>): Promise<void> {
    const matchesPrefix = (key: string) => !prefixes || prefixes.has(key.slice(0, 13));
    for (const [cacheKey, operations] of this.cacheOperations) {
      if (matchesPrefix(cacheKey)) for (const operation of operations) this.slots.cancel(operation);
    }
    this.memoryCache.clear(prefixes ? matchesPrefix : undefined);
    for (const key of this.pendingReads.keys()) {
      if (matchesPrefix(key)) this.pendingReads.delete(key);
    }
    this.pendingGenerations.forEach((_promise, cacheKey) => {
      if (matchesPrefix(cacheKey)) {
        this.pendingGenerations.delete(cacheKey);
      }
    });

    const clearing = this.disk.mutate(async () => {
      try {
        await this.diskCache<number>(prefixes
          ? { action: 'clear-paths', prefixes: Array.from(prefixes) }
          : { action: 'clear' });
      } catch { /* Cache storage is optional. */ }
      this.cacheInventoryInFlight = null;
    });
    // Readers wait only for a relevant clear. The latest barrier also
    // protects whole-cache stats across overlapping targeted clears.
    if (prefixes) for (const key of prefixes) this.prefixClears.set(key, clearing);
    else this.fullClear = clearing;
    this.cacheClearBarrier = clearing;
    void clearing.then(() => {
      if (this.fullClear === clearing) this.fullClear = null;
      if (prefixes) for (const key of prefixes) {
        if (this.prefixClears.get(key) === clearing) this.prefixClears.delete(key);
      }
      if (this.cacheClearBarrier === clearing) this.cacheClearBarrier = null;
    });
    return clearing;
  }

  async clearCache(imagePath?: string): Promise<void> {
    if (imagePath) {
      await this.clearCacheForPaths([imagePath]);
    } else {
      await this.clearMatchingCache();
    }
  }

  async getCacheStats(): Promise<DiskCacheStats & { memoryCount: number; memorySizeMB: number }> {
    while (this.cacheClearBarrier) await this.cacheClearBarrier;
    const stats = await this.inventory().catch(() => ({
      count: 0, sizeBytes: 0, sizeMB: 0, maxSizeMB: 2048, percentUsed: 0,
    }));
    return {
      ...stats,
      memoryCount: this.memoryCache.size,
      memorySizeMB: thumbnailStep(3, 0, this.memoryCache.sizeBytes),
    };
  }
}
