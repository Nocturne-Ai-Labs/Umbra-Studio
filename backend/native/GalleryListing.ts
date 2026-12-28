import { randomUUID } from 'node:crypto';
import { runBlood } from './BloodSession';
import { generationRules } from './GenerationRules';
import { galleryNameCollator, stableGallerySort } from './GalleryPlan';

type Scope = {
  dirPath: string;
  clientFolderPath: string;
  sortBy: 'created' | 'modified' | 'name' | 'custom';
  sortOrder: 'asc' | 'desc';
  fastPage: boolean;
};
export type ListingIndex = { id: string; total: number };
type ListingWindow = {
  indices: number[];
  input: number[];
  stats: { index: number; size: number; createdMs: number; modifiedMs: number }[];
  positions: number[];
  nextCursor: number | null;
  total: number;
};
const command = <T>(body: object) => runBlood<T>('gallery-listing', { ...body, now: Date.now() },
  { lane: 'indexes', keepAlive: true, timeoutMs: 59_000 });

export async function openListingIndex(scope: Scope, count: number, options: {
  ties?: number[];
  linked?: { index: number; previous: number }[];
  keys?: (number | null)[];
  worker?: boolean;
  media?: { name: string }[];
  signal?: AbortSignal;
} = {}): Promise<ListingIndex> {
  const { sortBy, sortOrder, fastPage, dirPath } = scope;
  const { worker, media, signal, keys, ties } = options;
  const id = randomUUID();
  signal?.throwIfAborted();
  try {
    let total = await command<number>({
      action: 'open', id, worker, fast: fastPage,
      plan: { action: 'order', count, sortBy, descending: sortOrder === 'desc', keys, ties, linked: options.linked },
    });
    signal?.throwIfAborted();
    if (worker && (sortBy === 'created' || sortBy === 'modified')) {
      if (media?.length !== count) throw new Error('Missing Gallery listing names');
      // Keep filesystem waits bounded. Unlike indexed Gallery timestamps,
      // worker dates retain fractional milliseconds and reverse ordinal ties.
      for (let cursor = 0; cursor < count; cursor += 512) {
        const names = media.slice(cursor, cursor + 512).map(entry => entry.name);
        total = await command<number>({ action: 'dates', id, cursor, plan: { action: 'dates', directory: dirPath, names } });
        signal?.throwIfAborted();
      }
    }
    return { id, total };
  } catch (error) {
    discardListingIndex({ id, total: 0 });
    throw error;
  }
}

export function discardListingIndex(index: ListingIndex) {
  // A lost session already released every cursor. Never replay a build.
  void command<boolean>({ action: 'release', id: index.id }).catch(() => {});
}

export async function readListingWindow(index: ListingIndex, cursor: number, limit: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const start = Math.min(index.total, Math.max(0, Math.trunc(cursor || 0)));
  const page = await command<ListingWindow>({ action: 'page', id: index.id, cursor: start, limit });
  signal?.throwIfAborted();
  if (page.total !== index.total || page.indices.length !== Math.min(limit || page.total, page.total - start)) {
    throw new Error('Incomplete Gallery listing response');
  }
  return page;
}

function listingCacheState(age: number, count = 0, bytes = 0, matches = 31) {
  return generationRules().galleryListingCache(age, matches, count, bytes);
}

// Keep the logical path as well as the authorized directory in the scope.
// Expired entries release their native cursor even if nobody opens a new one.
export class ListingCache<T extends Scope & { index: ListingIndex; weight: number }> {
  private readonly entries = new Map<string, { snapshot: T; touched: number }>();
  constructor(private readonly prefix: string, private readonly now = Date.now) {}

  get(id: string, scope: Scope) {
    const entry = this.entries.get(id);
    const stored = entry?.snapshot;
    const now = this.now();
    const matches = +(stored?.dirPath === scope.dirPath) | (+(stored?.clientFolderPath === scope.clientFolderPath) << 1)
      | (+(stored?.sortBy === scope.sortBy) << 2) | (+(stored?.sortOrder === scope.sortOrder) << 3)
      | (+(stored?.fastPage === scope.fastPage) << 4);
    const state = listingCacheState(now - (entry?.touched ?? now), 0, 0, matches);
    if (entry && state === 1) this.remove(id, entry);
    if (!entry || state !== 0) throw new Error('Gallery listing expired. Refresh the folder to retry.');
    entry.touched = now;
    this.entries.delete(id);
    this.entries.set(id, entry);
    return entry.snapshot;
  }

  private remove(id: string, entry: { snapshot: T }) {
    this.entries.delete(id);
    discardListingIndex(entry.snapshot.index);
  }

  remember(snapshot: T) {
    if (listingCacheState(0, 1, snapshot.weight) === 2) return undefined;
    const now = this.now();
    let total = snapshot.weight;
    for (const [id, entry] of this.entries) {
      if (listingCacheState(now - entry.touched) === 1) this.remove(id, entry);
      else total += entry.snapshot.weight;
    }
    while (listingCacheState(0, this.entries.size + 1, total) === 2) {
      const [id, entry] = this.entries.entries().next().value!;
      total -= entry.snapshot.weight;
      this.remove(id, entry);
    }
    const id = this.prefix + randomUUID();
    this.entries.set(id, { snapshot, touched: now });
    return id;
  }
}

const slotBlock = 4096;
let slotAddress: number | undefined;

// A single bounded scratch window is reused only during synchronous calls.
// Nothing in WASM is retained while another page may be registering a prefix.
export async function* listingRegistrationBatches(
  pending: Uint8Array, first: number, visible: number[], signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  if (first < 0 || !visible.length) return;
  const api = generationRules();
  slotAddress ??= api.blood_alloc(slotBlock * 4, 8);
  const address = slotAddress;
  const frame = (n: number) => new Uint32Array(api.memory.buffer, address, n);
  const run = (n: number, mode: number, start = 0, remaining = 0) =>
    api.galleryListingSlots(address, n, mode, start, remaining);
  let end = 0;
  for (let i = 0; i < visible.length; i += slotBlock / 2) {
    const count = Math.min(slotBlock / 2, visible.length - i);
    const pairs = frame(count * 2);
    for (let j = 0; j < count; j++) {
      const ordinal = visible[i + j];
      pairs[2 * j] = ordinal;
      pairs[2 * j + 1] = pending[ordinal];
    }
    end = Math.max(end, run(pairs.length, 0));
  }
  let turns = 0;
  async function pause() {
    await new Promise<void>(done => setImmediate(done));
    signal?.throwIfAborted();
  }
  // A sparse directory can span millions of already-registered slots.
  // Search backwards for the last pending slot outside the visible tail.
  let boundary = 0;
  while (end > first) {
    if (++turns % 16 === 0) await pause();
    const low = Math.max(first, end - slotBlock);
    const flags = frame(end - low);
    flags.set(pending.subarray(low, end));
    for (const index of visible) if (index >= low && index < end) flags[index - low] = 2;
    boundary = run(flags.length, 1, low);
    if (boundary) break;
    end = low;
  }

  // Preserve the 256-file registration and 32-write transaction limits.
  let batch: number[] = [];
  for (let start = first; start < boundary;) {
    if (++turns % 16 === 0) await pause();
    const stop = Math.min(start + slotBlock, boundary);
    const flags = frame(stop - start);
    flags.set(pending.subarray(start, stop));
    const count = run(flags.length, 2, start, 256 - batch.length);
    for (let i = 0; i < count; i++) batch.push(flags[i]);
    if (batch.length === 256) {
      start = batch[batch.length - 1] + 1;
      yield batch;
      signal?.throwIfAborted();
      batch = [];
    } else start = stop;
  }
  if (batch.length) yield batch;
}

type TreeNode = { parent: number; name: string; boundary: boolean };
export async function orderListingTree(nodes: TreeNode[], flat = false) {
  if (!nodes.length) return [];
  // Flat Gallery folders use stable primary ties. The recursive filesystem
  // worker uses the locale's secondary order before assigning siblings.
  const sorted = await stableGallerySort(nodes.map((_, index) => index), (a, b) =>
    galleryNameCollator.compare(nodes[a].name, nodes[b].name) || (flat ? 0 : nodes[a].name.localeCompare(nodes[b].name)));
  const ranks = new Array<number>(nodes.length);
  for (let i = 0; i < nodes.length; i++) ranks[sorted[i]] = i;
  const order = await runBlood<{ index: number; hasChildren: boolean }[]>('gallery-listing', {
    action: 'tree', ranks, parents: nodes.map(node => node.parent), boundaries: nodes.map(node => node.boundary),
  }, { lane: 'tree' });
  return order.map(({ index, hasChildren }) => ({ ...nodes[index], index, hasChildren }));
}

const joinSlots = 1024;
let joinAddress = 0;
type ListingGroup = { indexed: number[]; visible: number[] };

export async function matchListingRows<T extends { path: string }>(
  visible: string[], indexed: T[], normalize: (path: string) => string, signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  if (!indexed.length) return [];
  const groups: ListingGroup[] = [];
  const keys = new Map<string, number>();
  const matched = new Array<T | undefined>(visible.length).fill(undefined);
  const pause = async () => {
    await new Promise<void>(done => setImmediate(done));
    signal?.throwIfAborted();
  };
  // Intern once. Each pair is a group-local key and an ordinal in the
  // original input. Neither the spellings nor the rows cross the WASM ABI.
  for (let i = 0; i < indexed.length; i++) {
    if (i && i % 2048 === 0) await pause();
    const path = normalize(String(indexed[i].path || '').trim());
    if (!path) continue;
    let key = keys.get(path);
    if (key === undefined) { key = keys.size; keys.set(path, key); }
    const group = groups[Math.floor(key / joinSlots)] ??= { indexed: [], visible: [] };
    group.indexed.push(key % joinSlots, i + 1);
  }
  for (let i = 0; i < visible.length; i++) {
    if (i && i % 2048 === 0) await pause();
    const key = keys.get(visible[i]);
    if (key !== undefined) groups[Math.floor(key / joinSlots)].visible.push(key % joinSlots, i);
  }
  const rules = generationRules();
  joinAddress ||= rules.blood_alloc(joinSlots * 12, 16);
  // A suspended call cannot share its current lookup plane. Preserve it
  // only for unusually long duplicate runs, using the same fixed workspace.
  let turns = 0;
  for (const group of groups) {
    if (!group.visible.length) continue;
    let retained: Uint32Array | undefined;
    for (const pairs of [group.indexed, group.visible]) {
      const project = pairs === group.visible;
      for (let start = 0; start < pairs.length; start += joinSlots * 2) {
        const step = project ? 2 : start ? 1 : 0;
        if (++turns % 8 === 0) {
          if (step) retained = new Uint32Array(rules.memory.buffer, joinAddress, joinSlots).slice();
          await pause();
        }
        const count = Math.min(joinSlots * 2, pairs.length - start);
        const words = new Uint32Array(rules.memory.buffer, joinAddress, joinSlots + count);
        if (retained) { words.set(retained); retained = undefined; }
        for (let i = 0; i < count; i++) words[joinSlots + i] = pairs[start + i];
        if (!rules.fsListPage(joinAddress, words.length, step)) throw new Error('Invalid Gallery join');
        if (project) {
          for (let i = 1; i < count; i += 2) matched[pairs[start + i]] = indexed[words[joinSlots + i] - 1];
        }
      }
    }
  }
  return matched;
}
