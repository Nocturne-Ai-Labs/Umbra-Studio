import { basename, join, relative } from 'node:path';
import type { GalleryFileInput, GalleryIndexedFile } from '../../gallery/GalleryDb';
import { currentGalleryPathPolicy, withGalleryPathPolicy, type GalleryPathPolicy } from '../GalleryPathAccess';
import { BrowseCache, waitForListing, type LegacyListing } from './FsBrowse';
import { matchListingRows } from './GalleryListing';
import { inferGalleryMediaType, overlayListingRows } from './GalleryPolicy';
import { generationRules } from './GenerationRules';

type ProgressiveFile = Parameters<typeof overlayListingRows>[1][number] & { name?: string };
type Policy = Parameters<typeof overlayListingRows>[0];
type Matches = (path: string) => boolean;
type RefreshItem = Pick<GalleryFileInput, 'path' | 'name' | 'type'> & {
  baseline?: Pick<GalleryIndexedFile, 'createdMs' | 'modifiedMs' | 'size'>;
};
type StatItem = Omit<RefreshItem, 'baseline'> & { fullPath: string; folderPath: string };
type Access = GalleryPathPolicy | undefined;
type View = { folder: string; physical: string; access: Access };
type Job = View & { items: RefreshItem[]; at: number; started: number; statMs: number; dbMs: number };
type Services = {
  resolve(path: string): string | undefined;
  folder(path: string): Promise<string | null>;
  authorize(paths: string[]): Promise<(string | null)[]>;
  stat(items: StatItem[]): Promise<GalleryFileInput[]>;
  index(folder: string, items: GalleryFileInput[]): Promise<unknown>;
  log(record: Record<string, unknown>): void;
  debug: boolean;
  slow: number;
};

const step = (op: number, flags: number, first = 0, second = 0) =>
  generationRules().fsListStep(op, flags, first, second);
const pause = () => new Promise<void>(done => setImmediate(done));

export function listingStatus(stat: { isDirectory(): boolean } | null, progressive: boolean, signal?: AbortSignal) {
  return step(3, +!!signal?.aborted | (+!stat << 1) | (+progressive << 2) | (+!!(stat && !stat.isDirectory()) << 3));
}

export class ListingChanged extends Error {
  constructor() { super('Folder changed while listing. Refresh the folder to retry.'); }
}

export class LegacyLists {
  private readonly cache = new BrowseCache<LegacyListing>('list');
  private readonly pending = new Map<string, { task: Promise<LegacyListing>; retire(): void }>();

  invalidate(matches: Matches) {
    for (const key of this.cache.keys()) if (matches(JSON.parse(key)[0])) this.cache.delete(key);
    for (const [key, flight] of this.pending) {
      if (!matches(JSON.parse(key)[0])) continue;
      this.pending.delete(key);
      flight.retire();
    }
  }

  async read(key: string, load: () => Promise<LegacyListing>, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const cached = key ? this.cache.get(key) : undefined;
    const pending = key ? this.pending.get(key) : undefined;
    const action = step(0, +!!key | (+!!cached << 1) | (+!!pending << 2));
    if (action === 1) return { base: cached!, cacheHit: true, scanMs: 0, singleFlightWaitMs: 0 };
    const start = Date.now();
    if (action === 2) {
      const base = await waitForListing(pending!.task, signal);
      const singleFlightWaitMs = Date.now() - start;
      if (step(1, 0, singleFlightWaitMs)) console.warn('[FS List] single-flight wait', singleFlightWaitMs, 'ms', base.path);
      return { base, cacheHit: true, scanMs: 0, singleFlightWaitMs };
    }
    // A disconnected owner may still be serving another caller. An
    // invalidation detaches the flight before a new request can join it.
    let scan = load();
    if (action === 3) {
      const retired = Promise.withResolvers<never>();
      scan = Promise.race([scan, retired.promise]);
      const flight = { task: scan, retire: () => retired.reject(new ListingChanged()) };
      this.pending.set(key, flight);
      const settle = (value?: LegacyListing) => {
        const publish = step(5, +(this.pending.get(key) === flight) | (+!!value << 1));
        if (publish) this.pending.delete(key);
        if (publish === 2) this.cache.set(key, value!);
      };
      void scan.then(settle, () => settle());
    }
    const base = await waitForListing(scan, signal);
    return { base, cacheHit: false, scanMs: Date.now() - start, singleFlightWaitMs: 0 };
  }
}

// Share the normalized paths between index lookup, response projection
// and delayed refresh. Keep large unpaged requests cooperative.
export async function progressiveRows(
  folder: string, files: ProgressiveFile[], policy: Policy, normalize: (path: string) => string,
  lookup: (folder: string, paths: string[]) => Promise<GalleryIndexedFile[]>, signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const paths: string[] = [];
  const first = new Map<string, number>();
  for (let i = 0; i < files.length; i++) {
    if (i && i % 1024 === 0) { await pause(); signal?.throwIfAborted(); }
    const path = normalize(String(files[i]?.path || files[i]?.relativePath || '').trim());
    paths.push(path);
    if (path && !first.has(path)) first.set(path, i);
  }
  const unique = Array.from(first.keys());
  const indexed: GalleryIndexedFile[] = [];
  const batch = step(2, 0);
  let dbMs = 0;
  for (let at = 0; at < unique.length; at += batch) {
    if (at) { await pause(); signal?.throwIfAborted(); }
    const started = Date.now();
    indexed.push(...await lookup(folder, unique.slice(at, at + batch)));
    dbMs += Date.now() - started;
    signal?.throwIfAborted();
  }
  const started = Date.now();
  const matched = await matchListingRows(paths, indexed, normalize, signal);
  const rows = await overlayListingRows(policy, files, paths, matched, signal);
  const refresh: RefreshItem[] = [];
  for (const [path, i] of first) {
    if (refresh.length && refresh.length % 1024 === 0) { await pause(); signal?.throwIfAborted(); }
    const name = String(files[i]?.name || '').trim() || basename(path);
    const type = inferGalleryMediaType(path, files[i]?.type);
    const old = matched[i];
    const baseline = old?.metadataReady && old.name === name && old.type === type && old.folderPath === folder
      ? { size: old.size, createdMs: old.createdMs, modifiedMs: old.modifiedMs } : undefined;
    refresh.push({ path, name, type, baseline });
  }
  signal?.throwIfAborted();
  return { rows, refresh, indexedCount: indexed.length, dbMs, augmentMs: Date.now() - started };
}

let refreshAddress = 0;
function refreshRows(folder: string, expected: Map<string, RefreshItem>, rows: GalleryFileInput[]) {
  const api = generationRules();
  const n = expected.size;
  if (!n || !Array.isArray(rows) || !rows.length || rows.length > n) return [];
  const ids = new Map<string, number>();
  for (const path of expected.keys()) ids.set(path, ids.size + 1);
  refreshAddress ||= api.blood_alloc(256 * 4, 16);
  const slots = new Uint32Array(api.memory.buffer, refreshAddress, n + rows.length);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const item = expected.get(row?.path);
    const old = item?.baseline;
    const valid = !!item && row.folderPath === folder && row.name === item.name && row.type === item.type;
    slots[n + i] = (ids.get(row?.path) || 0) | (+valid << 8)
      | (+!!old << 10) | (+(old?.size === row?.size) << 11)
      | (+(old?.createdMs === row?.createdMs) << 12) | (+(old?.modifiedMs === row?.modifiedMs) << 13);
  }
  const count = api.fsListRefresh(refreshAddress, slots.length, n);
  return Array.from(slots.subarray(0, count), index => rows[index]);
}

// Refresh work outlives the HTTP response. A timer can run in a different
// AsyncLocalStorage scope from a later job, so explicitly restore the
// originating scope for each turn, including local (undefined) access.
export class ListingRefresh {
  private readonly active = new Set<View>();
  private readonly queued = new Set<Job>();
  private readonly owners = new Map<Access, Map<string, Job>>();
  private timer?: ReturnType<typeof setTimeout>;
  private pumping?: Promise<void>;

  constructor(private readonly services: Services) {}

  begin(folder: string, physical: string): View {
    const view = { folder, physical, access: currentGalleryPathPolicy() };
    this.active.add(view);
    return view;
  }

  invalidate(matches: Matches) {
    for (const view of this.active) if (matches(view.folder)) this.finish(view);
  }

  finish(view: View) {
    this.active.delete(view);
    if (!('items' in view)) return;
    const job = view as Job;
    this.queued.delete(job);
    const owners = this.owners.get(view.access);
    if (owners) {
      for (const item of job.items) if (owners.get(item.path) === job) owners.delete(item.path);
      if (!owners.size) this.owners.delete(view.access);
    }
  }

  schedule(view: View, items: RefreshItem[]) {
    if (!this.active.delete(view) || !view.folder || !items.length) return;
    const owners = this.owners.get(view.access) ?? new Map<string, Job>();
    const job: Job = { ...view, items: [], at: 0, started: 0, statMs: 0, dbMs: 0 };
    for (const item of items) {
      if (owners.has(item.path)) continue;
      owners.set(item.path, job);
      job.items.push(item);
    }
    if (!job.items.length) return;
    this.owners.set(view.access, owners);
    this.active.add(job);
    this.queued.add(job);
    if (!this.timer && !this.pumping) {
      this.timer = setTimeout(() => { void this.drain(); }, step(2, 3));
      this.timer.unref?.();
    }
  }

  drain() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    return this.pumping ??= this.pump().finally(() => {
      this.pumping = undefined;
      if (this.queued.size) void this.drain();
    });
  }

  private async pump() {
    while (this.queued.size) {
      const job = this.queued.values().next().value!;
      this.queued.delete(job);
      job.started ||= Date.now();
      try {
        await withGalleryPathPolicy(job.access, () => this.turn(job));
        if (this.active.has(job) && job.at < job.items.length) {
          // Rotate after one bounded stat page so a huge unpaged folder
          // cannot monopolize the worker or SQLite writer.
          this.queued.add(job);
          await pause();
          continue;
        }
      } catch (error: any) {
        this.services.log({ event: 'gallery_list_progressive_refresh_error', path: job.folder,
          elapsedMs: Date.now() - job.started, error: String(error?.message || error || 'Unknown error') });
      }
      this.finish(job);
      const elapsedMs = Date.now() - job.started;
      if (step(4, +this.services.debug, elapsedMs, this.services.slow)) {
        this.services.log({ event: 'gallery_list_progressive_refresh', path: job.folder, elapsedMs,
          statMs: job.statMs, dbMs: job.dbMs, fileCount: job.items.length });
      }
    }
  }

  private async turn(job: Job) {
    const services = this.services;
    const started = Date.now();
    const requested = job.items.slice(job.at, job.at + step(2, 1));
    job.at += requested.length;
    const folder = services.resolve(job.folder);
    const physical = folder && await services.folder(folder);
    if (!this.active.has(job)) return;
    if (!folder || !physical || relative(job.physical, physical)) { this.finish(job); return; }
    const items: StatItem[] = [];
    for (const { path, name, type } of requested) {
      const fullPath = services.resolve(path);
      if (!fullPath || relative(folder, fullPath) !== basename(fullPath)) continue;
      items.push({ path, folderPath: job.folder, name, type, fullPath });
    }
    const allowed = job.access ? await services.authorize(items.map(item => item.fullPath)) : undefined;
    if (!this.active.has(job)) return;
    const permitted: StatItem[] = [];
    for (const [i, item] of items.entries()) {
      const path = join(physical, basename(item.fullPath));
      if (job.access && (!allowed?.[i] || relative(path, allowed[i]!))) continue;
      permitted.push({ ...item, fullPath: path });
    }
    if (!permitted.length) return;
    const rows = await services.stat(permitted);
    if (!this.active.has(job)) return;
    const paths = new Set(permitted.map(item => item.path));
    const expected = new Map(requested.filter(item => paths.has(item.path)).map(item => [item.path, item]));
    const selected = refreshRows(job.folder, expected, rows);
    job.statMs += Date.now() - started;
    const size = step(2, 2);
    for (let at = 0; at < selected.length; at += size) {
      if (at) await pause();
      if (!this.active.has(job)) return;
      const start = Date.now();
      await services.index(job.folder, selected.slice(at, at + size));
      job.dbMs += Date.now() - start;
    }
  }
}
