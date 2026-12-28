import { randomUUID } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ModelManagerStateDb } from './ModelManagerStateDb';
import { streamModelMedia, ModelMediaUrlError, validateModelMediaUrl } from './ModelManagerMediaHttp';
import { generationRules } from './native/GenerationRules';
import { CoreError } from './native/CoreError';

type Snapshot = Record<string, unknown>;
type Store = Pick<ModelManagerStateDb, 'mediaCache'>;
type Identity = { dev: string; ino: string; size: string; mtime: string };
type Media = {
  localPath: string;
  mimeType: string;
  identity: Identity;
  revision: string;
  needsTrim: boolean;
};
type Lookup = { hit: Media | null; revision: string };
type Stage = { path: string; root: string; identity: Identity };
type RequestOwner = { task: Promise<Media>; controller: AbortController };
type Preview = (path: string, options: { maxLongSide: number; quality: number; format: 'webp' }) => Promise<Buffer | null>;
class MediaBusy extends Error {}
class MediaUnavailable extends Error {
  constructor() { super('Cached media unavailable'); }
}

const rows = (value: unknown) => Array.isArray(value) ? value : [];
function* versionImages(model: Snapshot) {
  for (const version of rows(model.modelVersions)) if (!Array.isArray(version)) yield* rows(version?.images);
}

// Keep signed URLs in the host. Re-intern each page with the retained
// prefix. Memory is bounded even for a catalog full of duplicate rows.
let pageAddress = 0;
export function snapshotMediaUrls(model: Snapshot) {
  let selected: string[] = [];
  if (!model || typeof model !== 'object' || Array.isArray(model)) return selected;
  const rules = generationRules();
  pageAddress ||= rules.blood_alloc(296 * 4, 16);
  const page: string[] = [];
  function flush(community: boolean) {
    const values = [...selected, ...page];
    const ids = new Map<string, number>();
    const words = new Uint32Array(rules.memory.buffer, pageAddress, 40 + page.length);
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      if (!ids.has(value)) ids.set(value, i + 1);
      words[i < selected.length ? i : i + 40 - selected.length] = ids.get(value)!;
    }
    const result = rules.modelMediaSelect(pageAddress, words.length, selected.length, +community);
    if (result >= 512) throw new Error('Invalid media selection');
    selected = Array.from(words.subarray(0, result & 255), id => values[id - 1]);
    page.length = 0;
    return !!(result & 256);
  }
  for (const community of [false, true]) {
    for (const item of community ? rows(model.communityMedia) : versionImages(model)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const url = String(item.url || '').trim();
      if (url) page.push(url);
      if (page.length === 256 && flush(community)) return selected;
    }
    if (page.length && flush(community)) break;
  }
  return selected;
}

function canonical(raw: string) {
  const url = validateModelMediaUrl(raw.trim());
  url.hash = '';
  return url.href;
}
function headers(mimeType: string) {
  return {
    'Content-Type': mimeType, 'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'public, max-age=31536000, immutable',
  };
}

// Reopen only the exact native snapshot. No truncation, no creation and
// no FIFO wait if another process substituted a special file on Linux.
async function openGeneration(path: string, id: Identity, write = false) {
  const flags = (write ? constants.O_RDWR : constants.O_RDONLY)
    | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const file = await open(path, flags).catch(() => null);
  if (!file) throw new MediaUnavailable();
  const opened = await file.stat({ bigint: true }).catch(() => null);
  if (!opened?.isFile() || opened.nlink !== 1n || String(opened.dev) !== id.dev || String(opened.ino) !== id.ino
    || String(opened.size) !== id.size || String(opened.mtimeNs) !== id.mtime) {
    await file.close().catch(() => undefined);
    throw new MediaUnavailable();
  }
  return file;
}

// Pin an opened generation for the lifetime of the response. A concurrent
// eviction can retire its name without substituting a different file.
async function originalResponse(media: Media) {
  const file = await openGeneration(media.localPath, media.identity);
  const close = () => file.close().catch(() => undefined);
  try {
    let left = Number(media.identity.size);
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const bytes = Buffer.allocUnsafe(Math.min(left, 128 * 1024));
          const { bytesRead } = await file.read(bytes, 0, bytes.length, null);
          if (!bytesRead) throw new MediaUnavailable();
          left -= bytesRead;
          controller.enqueue(bytes.subarray(0, bytesRead));
          if (!left) { controller.close(); await close(); }
        } catch (error) { await close(); controller.error(error); }
      },
      cancel: close,
    });
    return new Response(body, { headers: { ...headers(media.mimeType), 'Content-Length': media.identity.size } });
  } catch (error) { await close(); throw error; }
}

export class ModelManagerMediaCache {
  private active = 0;
  private readonly queue: Array<() => void> = [];
  private readonly requests = new Map<string, RequestOwner>();
  private readonly pending = new Map<string, Promise<unknown>>();
  private readonly warmers = new Set<Set<string>>();

  constructor(
    private readonly directory: string, private readonly store: Store,
    private readonly token: () => Promise<string>, private readonly preview: Preview,
  ) { this.directory = resolve(directory); }

  async slot<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const acquire = () => { signal?.removeEventListener('abort', abort); this.active++; resolve(); };
      const abort = () => {
        const index = this.queue.indexOf(acquire);
        if (index >= 0) this.queue.splice(index, 1);
        reject(new MediaUnavailable());
      };
      const action = generationRules().modelMediaControl(0, 0, this.active, this.queue.length);
      if (action === 1) acquire();
      else if (action === 2) {
        signal?.addEventListener('abort', abort, { once: true });
        this.queue.push(acquire);
      } else reject(new MediaBusy('Too many model media requests are waiting'));
    });
    try { signal?.throwIfAborted(); return await task(); }
    finally { this.active--; this.queue.shift()?.(); }
  }

  private track(keys: string[], task: Promise<unknown>) {
    for (const key of keys) this.pending.set(key, task);
    const done = () => {
      for (const key of keys) if (this.pending.get(key) === task) this.pending.delete(key);
    };
    void task.then(done, done);
  }

  private async trim(mediaUrl: string) {
    while (await this.store.mediaCache<boolean>(this.directory, 'trim', { mediaUrl })) {
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  }

  private async load(key: string, signal: AbortSignal): Promise<Media> {
    const pending = this.pending.get(key);
    if (pending) await pending;
    signal.throwIfAborted();
    const { hit, revision } = await this.store.mediaCache<Lookup>(this.directory, 'lookup', { mediaUrl: key });
    if (hit) return hit;

    return this.slot(async () => {
      const nonce = randomUUID();
      let stage: Stage | undefined;
      let file: FileHandle | undefined;
      let owned: BigIntStats | undefined;
      let published = false;
      const receipt = (target: Stage) => ({
        nonce, root: target.root, device: target.identity.dev, inode: target.identity.ino,
        modified: String(owned?.mtimeNs ?? target.identity.mtime), sizeBytes: Number(owned?.size ?? 0),
      });
      // Backpressure the network reader on every write. Only a verified
      // descriptor receipt crosses the pipe, even for an 80 MiB video.
      const receive = async (chunk: Uint8Array, mimeType: string) => {
        if (!file) {
          stage = await this.store.mediaCache<Stage>(this.directory, 'stage', { nonce, mimeType });
          signal.throwIfAborted();
          file = await openGeneration(stage.path, stage.identity, true);
        }
        let offset = 0;
        while (offset < chunk.byteLength) {
          signal.throwIfAborted();
          const { bytesWritten } = await file.write(chunk, offset, chunk.byteLength - offset, null);
          if (!bytesWritten) throw new MediaUnavailable();
          offset += bytesWritten;
        }
      };
      try {
        const received = await streamModelMedia(key, await this.token(), { signal }, receive).finally(async () => {
          if (!file) return;
          owned = await file.stat({ bigint: true }).catch(() => undefined);
          await file.close();
        });
        if (!stage || !owned || owned.size !== BigInt(received.sizeBytes)) throw new MediaUnavailable();
        // Register synchronously with the final cancellation check. An
        // eviction then waits for the native acknowledgement before removal.
        signal.throwIfAborted();
        const save = this.store.mediaCache<Media | null>(this.directory, 'publish', {
          ...receipt(stage), mediaUrl: key, mimeType: received.mimeType, revision,
        });
        this.track([key], save);
        const media = await save;
        if (!media) throw new MediaUnavailable();
        published = true;
        if (media.needsTrim && !signal.aborted) {
          await this.trim(key).catch(error => console.warn('[ModelManager] Could not trim media cache:', error));
        }
        return media;
      } finally {
        if (!published && stage) await this.store.mediaCache(this.directory, 'discard', receipt(stage)).catch(() => undefined);
      }
    }, signal);
  }

  private async resolve(key: string) {
    let owner = this.requests.get(key);
    if (!owner) {
      const controller = new AbortController();
      owner = { controller, task: this.load(key, controller.signal) };
      this.requests.set(key, owner);
    }
    try {
      const media = await owner.task;
      owner.controller.signal.throwIfAborted();
      return media;
    } catch (error) {
      if (owner.controller.signal.aborted) throw new MediaUnavailable();
      throw error;
    } finally {
      if (this.requests.get(key) === owner) this.requests.delete(key);
    }
  }

  async prewarm(model: Snapshot) {
    const keys = new Set<string>();
    for (const raw of snapshotMediaUrls(model)) {
      try { keys.add(canonical(raw)); } catch { /* Legacy or unsupported URL. */ }
    }
    this.warmers.add(keys);
    try { for (const key of keys) await this.resolve(key).catch(() => undefined); }
    finally { this.warmers.delete(keys); }
  }

  async evict(model: Snapshot) {
    const urls = new Set<string>();
    for (const raw of snapshotMediaUrls(model)) {
      urls.add(raw);
      try { urls.add(canonical(raw)); } catch { /* Still retire the legacy key. */ }
    }
    const keys = Array.from(urls);
    if (!keys.length) return;
    for (const key of keys) {
      for (const warm of this.warmers) warm.delete(key);
      const owner = this.requests.get(key);
      this.requests.delete(key);
      owner?.controller.abort();
    }
    const pending = keys.map(key => this.pending.get(key));
    const task = Promise.allSettled(pending).then(async () => {
      await this.store.mediaCache(this.directory, 'evict', { urls: keys });
    });
    this.track(keys, task);
    return task;
  }

  async respond(url: URL, json: (body: { error: string }, status: number) => Response =
    (body, status) => Response.json(body, { status })): Promise<Response> {
    const rules = generationRules();
    try {
      const raw = url.searchParams.get('url')?.trim();
      if (!raw) throw new ModelMediaUrlError('Missing media URL');
      const mediaUrl = canonical(raw);
      const media = await this.resolve(mediaUrl);
      const size = rules.modelMediaControl(2, +(url.searchParams.get('thumb') === '1'), Number(url.searchParams.get('size') || 320), 0);
      if (!size) return await originalResponse(media);
      const thumbnail = await this.preview(media.localPath, { maxLongSide: size, quality: 88, format: 'webp' });
      const valid = await this.store.mediaCache<boolean>(this.directory, 'check', { mediaUrl, revision: media.revision });
      const action = rules.modelMediaControl(5, +valid | (+!!thumbnail << 1), 0, 0);
      if (!action) throw new MediaUnavailable();
      if (action === 2 && thumbnail) return new Response(new Uint8Array(thumbnail), { headers: headers('image/webp') });
      return await originalResponse(media);
    } catch (error: any) {
      const flags = +(error instanceof MediaBusy) | (+(error instanceof ModelMediaUrlError) << 1) | (+(error instanceof MediaUnavailable) << 2);
      const status = error instanceof CoreError ? error.status : rules.modelMediaControl(3, flags, 0, 0);
      return json({ error: String(error?.message || 'Failed to load media') }, status);
    }
  }
}

