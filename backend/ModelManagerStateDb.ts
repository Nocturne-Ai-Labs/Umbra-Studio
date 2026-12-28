import { generationRules } from './native/GenerationRules';
import { resolve } from 'node:path';
import { prepareStudioDatabase } from './native/BloodCore';
import { runBlood } from './native/BloodSession';

export type ModelManagerClipboardRow = {
  id: number;
  capturedAt: number;
  model: Record<string, unknown>;
};

export type ModelManagerStateRecord = {
  openedModelIds: number[];
  civitaiClipboard: ModelManagerClipboardRow[];
};

type ModelManagerResult = ModelManagerStateRecord & {
  hasState: boolean;
  savedId: number;
  removed: ModelManagerClipboardRow | null;
};

type ModelManagerEdit = {
  addModelId?: number;
  openedModelIds?: unknown;
  deleteModelId?: number;
  id?: number;
  model?: unknown;
};

export type ModelManagerMediaCacheEntry = {
  mediaUrl: string;
  localPath: string;
  mimeType: string | null;
  sizeBytes: number;
  fetchedAt: number;
};

type MediaBatch = { records: ModelManagerMediaCacheEntry[]; committed: Promise<void> };

// Blood owns the state transitions and transactions. Never send an old full
// snapshot back on an edit. Another Studio instance may already have updated it.
export class ModelManagerStateDb {
  private closed = false;
  private readonly directory: string;
  private mediaBatch?: MediaBatch;
  private readonly writing = new Set<Promise<unknown>>();

  constructor(private readonly rootDir: string) {
    this.directory = resolve(rootDir, 'User', 'Config');
  }

  async ready(): Promise<void> {
    if (this.closed) throw new Error('Model manager database is closed');
    await prepareStudioDatabase(this.rootDir);
  }

  async drain(): Promise<void> {
    await Promise.allSettled([...this.writing]);
  }

  close(): void {
    this.closed = true;
  }

  private async read<T>(operation: string, extra: object = {}) {
    await this.ready();
    return runBlood<T>('model-store', { directory: this.directory, operation, ...extra }, { lane: 'models-read' });
  }

  private write<T>(operation: string, extra: object) {
    this.mediaBatch = undefined;
    const deadline = performance.now() + 5_000;
    const task = this.ready().then(() =>
      runBlood<T>('model-store', { directory: this.directory, operation, ...extra }, { lane: 'models-write', deadline }));
    this.writing.add(task);
    const done = () => this.writing.delete(task);
    void task.then(done, done);
    return task;
  }

  getState() {
    return this.read<ModelManagerResult>('read');
  }

  seedState(payload: unknown) {
    return this.write<ModelManagerResult>('seed', { payload });
  }

  editState(payload: ModelManagerEdit) {
    return this.write<ModelManagerResult>('edit', { payload });
  }

  // The media service uses this store's prepared WAL and shutdown drain.
  // Keep disk probes and stage cleanup off the contended writer lane.
  mediaCache<T>(cache: string, action: 'lookup' | 'check' | 'stage' | 'discard' | 'publish' | 'evict' | 'trim', fields: object): Promise<T> {
    const write = action === 'publish' || action === 'trim' || action === 'evict';
    const deadline = write ? performance.now() + 5_000 : undefined;
    const task = this.ready().then(() => runBlood<T>('model-media', { ...fields, directory: this.directory, cache, action },
      { lane: write ? 'write' : 'read', deadline }));
    this.writing.add(task);
    const done = () => this.writing.delete(task);
    void task.then(done, done);
    return task;
  }

  getMediaCache(mediaUrl: string) {
    return this.read<ModelManagerMediaCacheEntry | null>('media-read', { mediaUrl: mediaUrl.trim() });
  }

  upsertMediaCache(entry: ModelManagerMediaCacheEntry): Promise<void> {
    if (this.closed) return Promise.reject(new Error('Model manager database is closed'));
    // Coalesce synchronous prewarm bursts. Every caller waits for COMMIT,
    // and any intervening delete, edit or trim starts a new batch.
    if (!this.mediaBatch) {
      const records: ModelManagerMediaCacheEntry[] = [];
      const batch = { records, committed: this.write<void>('media-write', { payload: records }) };
      this.mediaBatch = batch;
      queueMicrotask(() => { if (this.mediaBatch === batch) this.mediaBatch = undefined; });
    }
    const batch = this.mediaBatch;
    batch.records.push({ ...entry, mediaUrl: entry.mediaUrl.trim(), localPath: entry.localPath.trim() });
    if (generationRules().studioGroup(1, batch.records.length, 0)) this.mediaBatch = undefined;
    return batch.committed;
  }

  deleteMediaCache(mediaUrl: string) {
    return this.write<ModelManagerMediaCacheEntry | null>('media-delete', { mediaUrl: mediaUrl.trim() });
  }

  async trimMediaCache(maxBytes: number, maxEntries: number, protectedMediaUrl = '') {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || !Number.isSafeInteger(maxEntries) || maxEntries < 0) {
      throw new RangeError('Media cache limits must be nonnegative safe integers');
    }
    return this.write<ModelManagerMediaCacheEntry[]>('media-trim', { maxBytes, maxEntries, mediaUrl: protectedMediaUrl });
  }
}
