import { join } from 'node:path';
import { galleryRetireKeys, galleryWatchPolicy } from '../backend/native/GalleryDelivery';
import { generationRules } from '../backend/native/GenerationRules';
import type { GalleryInventory } from './NativeGalleryScan';
import { watch } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { createHash, type Hash } from 'node:crypto';

type WatchHandle = { close(): void; on(event: 'error', handler: () => void): unknown };
type FileStat = { size: number; mtimeMs: number; ctimeMs: number };
type Summary = Pick<GalleryInventory, 'entries'> & { signature: string; totalMediaCount: number };
type Entry = {
  signature: string; revision: number; cursor: number; sampled: number; digest: Hash; completedDigest: string;
  watcher?: WatchHandle; watchRetryAt: number; nextSample: number; sampling: boolean;
  touchedAt: number;
};
type Options = {
  capacity?: number;
  sampleSize?: number;
  sampleInterval?: number;
  now?: () => number;
  stat?: (path: string) => Promise<FileStat>;
  watch?: (path: string, changed: () => void) => WatchHandle;
};

export class GalleryFolderRevisions {
  private readonly entries = new Map<string, Entry>();
  private readonly capacity: number;
  private readonly sampleSize: number;
  private readonly interval: number;
  private readonly now: () => number;
  private readonly stat: (path: string) => Promise<FileStat>;
  private readonly watchFolder: (path: string, changed: () => void) => WatchHandle;
  private activeSamples = 0;
  private disposed = false;
  private revision = -1;

  constructor(options: Options = {}) {
    this.capacity = galleryWatchPolicy('sampleOption', 64, options.capacity);
    this.sampleSize = galleryWatchPolicy('sampleOption', 64, options.sampleSize);
    this.interval = galleryWatchPolicy('sampleOption', 5000, options.sampleInterval);
    this.now = options.now ?? Date.now;
    this.stat = options.stat ?? lstat;
    this.watchFolder = options.watch ?? ((path, changed) => watch(path, { persistent: false }, changed));
  }

  peek(path: string): number { return this.entries.get(path)?.revision ?? 0; }

  private retire(path: string) {
    const entry = this.entries.get(path);
    this.entries.delete(path);
    entry?.watcher?.close();
  }

  private arm(path: string, entry: Entry) {
    let handle: WatchHandle | undefined;
    const current = () => this.entries.get(path) === entry && entry.watcher === handle;
    const failed = () => {
      if (!current()) return;
      entry.watcher = undefined;
      entry.watchRetryAt = galleryWatchPolicy('retry', this.now());
      handle?.close();
    };
    try {
      handle = this.watchFolder(path, () => {
        if (current()) entry.revision = ++this.revision;
      });
      entry.watcher = handle;
      handle.on('error', failed);
    } catch { failed(); }
  }

  observe(path: string, directory: string, plan: Summary): number {
    if (this.disposed) return 0;
    const now = this.now();
    const prior = this.entries.get(path);
    const entry: Entry = prior ?? {
      signature: plan.signature, revision: ++this.revision, cursor: 0, sampled: 0,
      digest: createHash('sha256'), completedDigest: '', watchRetryAt: 0, nextSample: 0,
      sampling: false, touchedAt: now,
    };
    const action = generationRules().gallerySamplePlan(+(entry.signature !== plan.signature),
      +!!entry.watcher, +entry.sampling, this.activeSamples, now, entry.watchRetryAt,
      entry.nextSample, prior ? 0 : this.entries.size, this.capacity);
    if (action & 8) this.retire(this.entries.keys().next().value!);
    if (action & 4) {
      entry.signature = plan.signature;
      entry.cursor = entry.sampled = entry.nextSample = 0;
      entry.digest = createHash('sha256');
      entry.completedDigest = '';
    }
    this.entries.delete(path);
    entry.touchedAt = now;
    this.entries.set(path, entry);
    if (action & 1) this.arm(path, entry);
    if (action & 2) {
      entry.sampling = true;
      entry.nextSample = now + this.interval;
      this.activeSamples++;
      // Use the immutable summary's raw cursor. Build paths only for this
      // page and release the rest of the inventory before starting I/O.
      const page: string[] = [];
      let next = entry.cursor;
      while (entry.sampled + page.length < plan.totalMediaCount && next < plan.entries.length && page.length < this.sampleSize) {
        const row = plan.entries[next++];
        if (row.kind !== 'folder') page.push(join(directory, row.name));
      }
      const complete = entry.sampled + page.length >= plan.totalMediaCount;
      void this.sample(path, entry, page, next, complete)
        .finally(() => { entry.sampling = false; this.activeSamples--; });
    }
    return entry.revision;
  }

  private async sample(path: string, entry: Entry, page: string[], next: number, complete: boolean) {
    // Digest identity also distinguishes inventories that changed and then
    // returned to the same names while a stat batch was in flight.
    const digest = entry.digest;
    const isCurrent = () => this.entries.get(path) === entry
      && entry.digest === digest;
    try {
      const stats: FileStat[] = [];
      for (let offset = 0; offset < page.length; offset += 8) {
        if (!isCurrent()) return;
        const batch = await Promise.allSettled(page.slice(offset, offset + 8).map(file => this.stat(file)));
        for (const result of batch) {
          if (result.status === 'rejected') throw result.reason;
          stats.push(result.value);
        }
      }
      if (!isCurrent()) return;
      for (let i = 0; i < page.length; i++) {
        const stat = stats[i];
        entry.digest.update(JSON.stringify([page[i], stat.size, stat.mtimeMs, stat.ctimeMs]));
      }
      entry.cursor = next;
      entry.sampled += page.length;
      if (complete) {
        const digest = entry.digest.digest('hex');
        if (entry.completedDigest && entry.completedDigest !== digest) entry.revision = ++this.revision;
        entry.completedDigest = digest;
        entry.cursor = entry.sampled = 0;
        entry.digest = createHash('sha256');
      }
    } catch {
      // Keep the previous revision and retry later; never interpret an offline
      // cloud folder or a sharing violation as an empty/deleted directory.
      if (isCurrent()) entry.nextSample = galleryWatchPolicy('retry', this.now());
    }
  }

  retireIdle(maxIdleMs?: number) {
    const cutoff = galleryWatchPolicy('sampleCutoff', this.now(), maxIdleMs);
    for (const path of galleryRetireKeys(this.entries, cutoff)) this.retire(path);
  }

  close() {
    this.disposed = true;
    for (const path of this.entries.keys()) this.retire(path);
  }
}
