import { watch } from 'node:fs';
import { galleryWatchIdentity } from '../backend/native/GalleryPlan';
import {
  galleryChangedPaths, galleryRetireKeys, galleryWatchPolicy, galleryWatchSignal,
} from '../backend/native/GalleryDelivery';
import { scanGalleryWatch } from './NativeGalleryScan';

type WatchHandle = { close(): void; on(event: 'error', handler: () => void): unknown };
type Entry = {
  signature?: string;
  generation: number;
  revision: number;
  touchedAt: number;
  subscribers: number;
  watcher?: WatchHandle;
  identity?: string;
  check?: Promise<boolean>;
  retryAt: number;
  timer?: ReturnType<typeof setTimeout>;
  scan?: Promise<void>;
  rescan: boolean;
  dirty: boolean;
};
type Options = {
  capacity?: number;
  maxPendingWaits?: number;
  debounceMs?: number;
  now?: () => number;
  signature?: (path: string) => Promise<string>;
  read?: (path: string) => Promise<string[]>;
  identity?: (path: string) => Promise<string>;
  watch?: (path: string, changed: (event: string) => void) => WatchHandle;
  changed: (path: string) => void;
};

export class GalleryTreeChanges {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();
  private readonly epoch = crypto.randomUUID();
  private revision = 0;
  private pendingWaits = 0;
  private disposed = false;
  private readonly now: () => number;
  private readonly signature: (path: string) => Promise<string>;
  private readonly identity: (path: string) => Promise<string>;
  private readonly watchFolder: NonNullable<Options['watch']>;

  constructor(private readonly options: Options) {
    this.now = options.now ?? Date.now;
    // Explicit name providers are retained for injected filesystems.
    // Local production scans send just a digest from the Blood watch lane.
    const read = options.read;
    this.signature = options.signature ?? (read ? async path => JSON.stringify((await read(path)).sort()) : scanGalleryWatch);
    this.identity = options.identity ?? galleryWatchIdentity;
    this.watchFolder = options.watch ?? ((path, changed) => watch(path, { persistent: false }, changed));
  }

  get size() { return this.entries.size; }

  private live(path: string, entry: Entry) {
    return !this.disposed && this.entries.get(path) === entry;
  }

  private notify(path: string, entry: Entry) {
    this.options.changed(path);
    entry.revision = ++this.revision;
    for (const listener of this.listeners) listener();
  }

  private detach(entry: Entry) {
    const watcher = entry.watcher;
    entry.watcher = undefined;
    watcher?.close();
  }

  private check(path: string, entry: Entry): Promise<boolean> {
    if (entry.check) return entry.check;
    entry.check = this.identity(path).then(identity => {
      const now = this.now();
      const action = galleryWatchSignal('identity', this.live(path, entry),
        entry.identity !== undefined && entry.identity !== identity, !!entry.watcher, now, entry.retryAt);
      if (!action) return false;
      if (action & 2) {
        this.detach(entry);
        entry.retryAt = 0;
        entry.signature = undefined;
        entry.rescan = true;
        entry.generation++;
        this.notify(path, entry);
      }
      entry.identity = identity;
      if (action & 4) {
        entry.retryAt = galleryWatchPolicy('retry', now);
        // Reopening even the same directory reconciles a watch outage.
        entry.rescan = true;
        const generation = ++entry.generation;
        try {
          const handle = this.watchFolder(path, event => {
            if (event === 'rename' && entry.watcher && generation === entry.generation) this.schedule(path, entry);
          });
          entry.watcher = handle;
          handle.on('error', () => {
            // A closing watcher may report its error after replacement.
            if (entry.watcher !== handle) return;
            this.detach(entry);
            entry.retryAt = galleryWatchPolicy('retry', this.now());
          });
        } catch { /* The existing periodic refresh handles unsupported drives. */ }
      }
      return true;
    }).catch(() => {
      this.detach(entry);
      entry.retryAt = galleryWatchPolicy('retry', this.now());
      return false;
    }).finally(() => { entry.check = undefined; });
    return entry.check;
  }

  private schedule(path: string, entry: Entry) {
    const action = galleryWatchSignal('rename', this.live(path, entry), !!entry.scan, !!entry.timer);
    if (action === 2) entry.dirty = true;
    if (action !== 4) return;
    entry.timer = setTimeout(() => {
      entry.timer = undefined;
      void this.scan(path, entry);
    }, galleryWatchPolicy('debounce', 0, this.options.debounceMs));
  }

  private scan(path: string, entry: Entry, checked = false): Promise<void> {
    if (entry.scan) return entry.scan;
    let generation: number;
    entry.scan = (checked ? Promise.resolve(true) : this.check(path, entry)).then(async readable => {
      if (!readable || !this.live(path, entry)) return;
      generation = entry.generation;
      return this.signature(path);
    }).then(signature => {
      if (signature === undefined) return;
      const action = galleryWatchSignal('publish', this.live(path, entry), generation !== entry.generation,
        entry.signature !== undefined && entry.signature !== signature);
      if (action === 2) entry.dirty = true;
      if (!(action & 1)) return;
      entry.rescan = false;
      if (action & 4) this.notify(path, entry);
      entry.signature = signature;
    }).catch(() => {
      // An unavailable drive is not an empty folder. Periodic tree reads remain
      // the fallback if watching or a shallow directory scan fails.
    }).finally(() => {
      entry.scan = undefined;
      if (entry.dirty) {
        entry.dirty = false;
        this.schedule(path, entry);
      }
    });
    return entry.scan;
  }

  private acquire(path: string): Entry {
    if (this.disposed) throw new Error('Gallery folder watch closed');
    let entry = this.entries.get(path);
    if (!entry) {
      const capacity = this.options.capacity ?? 256;
      this.retire(undefined, capacity);
      if (!galleryWatchPolicy('acquire', this.entries.size, capacity)) {
        throw new Error('Gallery folder watch capacity reached');
      }
      // A fresh subscription must reconcile a branch even if its previous
      // watch expired while the browser was hidden or watching other folders.
      this.options.changed(path);
      entry = { generation: 0, revision: ++this.revision, touchedAt: this.now(), subscribers: 0, retryAt: 0, dirty: false, rescan: false };
      this.entries.set(path, entry);
    }
    entry.touchedAt = this.now();
    entry.subscribers++;
    return entry;
  }

  async wait(paths: string[], cursor: string, signal?: AbortSignal, timeoutMs?: number): Promise<{ cursor: string; paths: string[] }> {
    signal?.throwIfAborted();
    if (!galleryWatchPolicy('wait', this.pendingWaits, this.options.maxPendingWaits)) throw new Error('Gallery folder wait capacity reached');
    this.pendingWaits++;
    const acquired: Entry[] = [];
    try {
      for (const path of paths) acquired.push(this.acquire(path));
      await new Promise<void>((resolve, reject) => {
        const abort = () => { signal?.removeEventListener('abort', abort); reject(signal?.reason); };
        signal?.addEventListener('abort', abort, { once: true });
        Promise.all(acquired.map((entry, index) => this.check(paths[index], entry).then(readable => {
          if (galleryWatchSignal('scan', readable, entry.signature === undefined, entry.rescan)) {
            return this.scan(paths[index], entry, true);
          }
          return entry.scan;
        }))).then(() => {
          signal?.removeEventListener('abort', abort); resolve();
        }, error => { signal?.removeEventListener('abort', abort); reject(error); });
        if (signal?.aborted) abort();
      });
      signal?.throwIfAborted();
      const prefix = `${this.epoch}:`;
      const since = cursor.startsWith(prefix) ? Number(cursor.slice(prefix.length)) : NaN;
      const changes = () => galleryChangedPaths(paths, this.entries, this.revision, since);
      const listening = () => galleryWatchSignal('listen', !this.disposed, changes().length !== 0);
      if (listening()) {
        await new Promise<void>((resolve, reject) => {
          const finish = () => {
            clearTimeout(timer);
            this.listeners.delete(changed);
            signal?.removeEventListener('abort', abort);
          };
          const changed = () => {
            if (listening()) return;
            finish(); resolve();
          };
          const abort = () => { finish(); reject(signal?.reason); };
          const timer = setTimeout(() => { finish(); resolve(); }, galleryWatchPolicy('timeout', 0, timeoutMs));
          this.listeners.add(changed);
          signal?.addEventListener('abort', abort, { once: true });
          if (signal?.aborted) abort();
          else changed();
        });
      }
      return { cursor: `${this.epoch}:${this.revision}`, paths: changes() };
    } finally {
      this.pendingWaits--;
      for (const entry of acquired) {
        entry.subscribers--;
        entry.touchedAt = this.now();
      }
    }
  }

  private retire(idleMs?: number, capacity?: number) {
    const cutoff = galleryWatchPolicy('cutoff', this.now(), idleMs);
    for (const path of galleryRetireKeys(this.entries, cutoff, capacity)) {
      const entry = this.entries.get(path)!;
      this.detach(entry);
      clearTimeout(entry.timer);
      this.entries.delete(path);
    }
  }

  retireIdle(maxIdleMs?: number) { this.retire(maxIdleMs); }

  close() {
    this.disposed = true;
    for (const entry of this.entries.values()) {
      this.detach(entry);
      clearTimeout(entry.timer);
    }
    this.entries.clear();
    for (const listener of this.listeners) listener();
    this.listeners.clear();
  }
}
