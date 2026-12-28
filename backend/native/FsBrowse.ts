import * as fs from 'node:fs/promises';
import { gallerySearchPathKey } from '../../gallery/GallerySearchPathKey';
import { createGalleryPathAuthorizer, resolveAllowedGalleryPath } from '../GalleryPathAccess';
import { runBlood } from './BloodSession';
import { generationRules } from './GenerationRules';

export type LegacyListing = {
  path: string; folders: any[]; files: any[]; total: number; counts?: Record<string, number>;
};

const filterId = (filter: string | null) => filter === 'text' ? 1 : filter === 'font' ? 2 : filter === 'all' ? 3 : 0;

export function listRoute(
  params: URLSearchParams, target: string, outputs: string[], trash: string, progressiveLegacy?: boolean,
) {
  const normalized = target.replace(/\\/g, '/');
  const isTrashRoot = normalized === trash;
  const isTrashPath = isTrashRoot || normalized.startsWith(trash + '/');
  const special = target === 'User/FontforWatermark' || target.startsWith('User/PowerPrompter/');
  const scope = +isTrashPath + 2 * +isTrashRoot + 4 * +outputs.includes(target) + 8 * +special;
  const filter = params.get('filter');
  const recursive = (params.get('recursive') || '').toLowerCase() === 'true';
  const flags = generationRules().fsBrowseFlags(
    progressiveLegacy === undefined ? 0 : 1, scope, Number(!!progressiveLegacy), filterId(filter), +recursive,
  );
  return { filter, recursive, isTrashRoot, isTrashPath,
    legacy: !!(flags & 1), cache: !!(flags & 2), create: !!(flags & 4) };
}

export function workerRoute(filter: string | null, trash: boolean, root: boolean, recursive = false) {
  const flags = generationRules().fsBrowseFlags(2, +trash + 2 * +root, 0, filterId(filter), +recursive);
  return { recursive: !!(flags & 8), simple: !!(flags & 16), font: !!(flags & 32), deletedFirst: !!(flags & 64) };
}

export function legacyPage(base: LegacyListing, limit: number, offset: number) {
  const api = generationRules();
  const count = api.fsBrowseNumber(0, limit, 0, 0);
  const start = api.fsBrowseNumber(0, offset, 0, 0);
  return {
    path: base.path, folders: base.folders,
    files: count > 0 ? base.files.slice(start, start + count) : base.files, total: base.total,
    hasMore: !!api.fsBrowseNumber(1, count, start, base.total),
    ...(base.counts ? { counts: base.counts } : {}),
  };
}

export function listingWeight(weight: number, sort: string, total: number) {
  return generationRules().fsBrowseNumber(2, weight, sort === 'name' ? 3 : sort === 'custom' ? 4 : 0, total);
}

export class BrowseCache<T> {
  private readonly entries = new Map<string, { value: T; weight: number; createdAt: number }>();
  private readonly kind: number;
  private weight = 0;
  constructor(kind: 'seed' | 'tree' | 'list' | 'summary') {
    this.kind = { seed: 0, tree: 1, list: 2, summary: 3 }[kind];
  }

  keys() { return this.entries.keys(); }

  delete(key: string) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.weight -= entry.weight;
  }

  get(key: string) {
    const entry = this.entries.get(key);
    if (!entry) return;
    if (generationRules().fsBrowseCache(this.kind, Date.now() - entry.createdAt, 0, 0) === 1) {
      this.delete(key);
      return;
    }
    return entry.value;
  }

  set(key: string, value: T, weight = 0, createdAt = Date.now()) {
    this.weight += weight - (this.entries.get(key)?.weight || 0);
    this.entries.set(key, { value, weight, createdAt });
    const api = generationRules();
    const over = () => api.fsBrowseCache(this.kind, 0, this.entries.size, this.weight) === 2;
    if (!over()) return;
    // Sweep expired rows only under pressure. A hit never walks every seed.
    const now = Date.now();
    for (const [path, entry] of this.entries) {
      if (api.fsBrowseCache(this.kind, now - entry.createdAt, 0, 0) === 1) this.delete(path);
    }
    while (this.entries.size && over()) this.delete(this.entries.keys().next().value!);
  }
}

// Share concurrent physical probes only. Completed observations are never
// reused to authorize a later request, even during a cache hit.
const pendingStats = new Map<string, Promise<import('node:fs').Stats | null>>();
function probe(path: string) {
  const existing = pendingStats.get(path);
  if (existing) return existing;
  const task = fs.stat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  }).finally(() => pendingStats.delete(path));
  pendingStats.set(path, task);
  return task;
}

export async function listingFolder(path: string, create: boolean, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const stat = await probe(path);
  signal?.throwIfAborted();
  if (stat || !create) return stat;
  await fs.mkdir(path, { recursive: true });
  signal?.throwIfAborted();
  return fs.stat(path);
}

// Cancel only the waiting request. The shared producer still owns its scan.
export function waitForListing<T>(done: Promise<T>, signal?: AbortSignal) {
  if (!signal) return done;
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    void done.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

type SearchRoot = { clientRootPath: string; fullPath: string };
export async function searchDirectories(params: URLSearchParams, fallback: string,
  normalize: (path: string) => string, resolve: (path: string) => { fullPath: string } | null | undefined,
  allowed: string[], signal?: AbortSignal): Promise<SearchRoot[]> {
  signal?.throwIfAborted();
  const inputs = new Set<string>();
  for (const value of [...params.getAll('root'), ...params.getAll('roots')]) {
    for (const part of value.split('|')) {
      const root = normalize(part.trim());
      if (root) inputs.add(root);
    }
  }
  if (!inputs.size) inputs.add(fallback);
  // Preserve the first logical spelling for each authorized physical root.
  // Remote authorization batches requests made in the same microtask.
  const authorize = inputs.size > 1
    ? await createGalleryPathAuthorizer(allowed)
    : (path: string) => resolveAllowedGalleryPath(path, allowed);
  const roots = [...inputs];
  const candidates: SearchRoot[] = [];
  for (let i = 0; i < roots.length; i += 16) {
    signal?.throwIfAborted();
    const group = await Promise.all(roots.slice(i, i + 16).map(async root => {
      const resolved = resolve(root);
      const fullPath = resolved && await authorize(resolved.fullPath);
      return fullPath ? { clientRootPath: normalize(root), fullPath } : null;
    }));
    for (const item of group) if (item) candidates.push(item);
  }
  signal?.throwIfAborted();
  if (!candidates.length) return [];
  const indices = await waitForListing(runBlood<number[]>('fs-browse', {
    action: 'roots', roots: candidates.map(({ fullPath: path }) => ({ path, key: gallerySearchPathKey(path) })),
  }, { lane: 'roots' }), signal);
  signal?.throwIfAborted();
  return indices.map(index => candidates[index]);
}
