import { parse, resolve, sep } from 'node:path';
import { BrowseCache } from './FsBrowse';
import { generationRules } from './GenerationRules';
import { ScanDispatch } from './FileWorkerRules';

// Pass only parent links to Blood, never raw paths. Interned component
// keys keep "Set" and "Set2" distinct and preserve Linux backslashes.
const pageSize = 2048;
const maxNodes = 8192;
let address = 0;
function scratch(length: number) {
  const rules = generationRules();
  address ||= rules.blood_alloc(maxNodes * 8, 16);
  return new Uint32Array(rules.memory.buffer, address, length);
}

export async function partitionScan<T extends { name: string; kind: string }>(entries: T[]) {
  const media: T[] = [];
  const folders: T[] = [];
  const rules = generationRules();
  let weight = 0;
  for (let at = 0; at < entries.length; at += pageSize) {
    if (at) await new Promise<void>(done => setImmediate(done));
    const words = scratch(Math.min(pageSize, entries.length - at));
    const fromMedia = media.length;
    const fromFolders = folders.length;
    for (let i = 0; i < words.length; i++) {
      const entry = entries[at + i];
      words[i] = entry.name.length * 2 + +(entry.kind === 'folder');
    }
    weight += rules.fsScanPage(address, words.length);
    for (let i = 0; i < words.length; i++) {
      const ordinal = words[i] >>> 1;
      if (words[i] & 1) folders[fromFolders + ordinal] = entries[at + i];
      else media[fromMedia + ordinal] = entries[at + i];
    }
  }
  return { media, folders, weight };
}

const folder = (path: string) => {
  const key = resolve(path);
  return process.platform === 'win32' ? key.toLowerCase() : key;
};

type Flight<T> = { current: boolean; task: Promise<T> };
type Observed<T> = { value: T; seedSource: 'cache' | 'scan' | 'inflight'; seedWaitMs: number; seedBuildMs: number };

class Scans<T> {
  readonly cached: BrowseCache<T>;
  readonly pending = new Map<string, Flight<T>>();
  constructor(kind: 'seed' | 'tree', private readonly weight: (value: T) => number) {
    this.cached = new BrowseCache(kind);
  }

  keys() { return new Set([...this.cached.keys(), ...this.pending.keys()]); }

  forget(key: string) {
    const flight = this.pending.get(key);
    if (flight) flight.current = false;
    this.pending.delete(key);
    this.cached.delete(key);
  }

  async read(key: string, build: () => Promise<T>, force = false, signal?: AbortSignal): Promise<Observed<T>> {
    const started = Date.now();
    const rules = generationRules();
    for (let attempt = 0; ; attempt++) {
      const cached = this.cached.get(key);
      const running = this.pending.get(key);
      const flags = +(cached !== undefined) | (+!!running << 1) | (+force << 2);
      const source = rules.fsScanAction(1, flags, 0);
      if (source === 1) return { value: cached!, seedSource: 'cache', seedWaitMs: 0, seedBuildMs: 0 };
      if (force) { this.forget(key); force = false; }
      const owner = source === 3;
      const flight = owner ? { current: true, task: build() } : running!;
      if (owner) this.pending.set(key, flight);
      try {
        const value = await flight.task;
        const action = rules.fsScanAction(2, +flight.current, attempt);
        if (action === 2) { signal?.throwIfAborted(); continue; }
        if (action !== 1) throw new Error('Gallery listing expired. Refresh the folder to retry.');
        if (owner) this.cached.set(key, value, this.weight(value));
        const elapsed = Date.now() - started;
        return { value, seedSource: owner ? 'scan' : 'inflight', seedWaitMs: owner ? 0 : elapsed, seedBuildMs: owner ? elapsed : 0 };
      } finally {
        if (owner && this.pending.get(key) === flight) this.pending.delete(key);
      }
    }
  }
}

export class WorkerScans<S extends { weight: number }, T extends { length: number }> {
  private readonly seeds = new Scans<S>('seed', seed => seed.weight);
  private readonly trees = new Scans<T>('tree', tree => tree.length);

  // Keep observing while a fresh page builds its dates, order and
  // display rows, even if the seed exceeds the cache budget. Issued
  // snapshot IDs are intentionally independent of these subscriptions.
  private readonly observing = new Map<string, Set<AbortController>>();

  watchSeed(path: string, controller: AbortController) {
    const key = folder(path);
    let group = this.observing.get(key);
    if (!group) this.observing.set(key, group = new Set());
    group.add(controller);
    return () => {
      group.delete(controller);
      if (!group.size && this.observing.get(key) === group) this.observing.delete(key);
    };
  }

  private forgetSeed(key: string) {
    this.seeds.forget(key);
    const group = this.observing.get(key);
    if (!group) return;
    this.observing.delete(key);
    for (const controller of group) controller.abort();
  }

  async seed(path: string, build: () => Promise<S>, force = false, signal?: AbortSignal) {
    if (force) this.invalidate([path], 'refresh');
    const { value, ...debug } = await this.seeds.read(folder(path), build, false, signal);
    return { ...value, ...debug };
  }

  async tree(path: string, maxDepth: number, build: (depth: number) => Promise<T>, force = false) {
    const depth = generationRules().fsScanAction(0, 0, maxDepth);
    const key = depth + '\0' + folder(path);
    return (await this.trees.read(key, () => build(depth), force)).value;
  }

  // Complete in pipe order before accepting another read. A forced seed
  // refresh leaves descendants alone. Rename/delete invalidate the branch,
  // including unfinished scans. Issued cursor snapshots are immutable.
  invalidate(paths: Iterable<string | undefined>, reason: 'change' | 'refresh' | 'create' = 'change') {
    const seeds = this.seeds.keys();
    for (const key of this.observing.keys()) seeds.add(key);
    const trees = this.trees.keys();
    if (!seeds.size && !trees.size) return;
    const ids = new Map<string, number>();
    const words = scratch(maxNodes * 2);
    function intern(path: string) {
      const root = parse(path).root;
      let id = 0;
      for (const part of [root, ...path.slice(root.length).split(sep)]) {
        if (!part) continue;
        const name = id + ':' + part;
        const existing = ids.get(name);
        if (existing) { id = existing; continue; }
        if (ids.size === maxNodes) return 0;
        const next = ids.size + 1;
        ids.set(name, next);
        words[next * 2 - 2] = id;
        words[next * 2 - 1] = 0;
        id = next;
      }
      return id;
    }

    function plan() {
      for (const path of paths) {
        if (!path || typeof path !== 'string') continue;
        const node = intern(folder(path));
        if (!node) return;
        words[node * 2 - 1] = reason === 'refresh' ? 1 : reason === 'create' ? 3 : 2;
      }
      const entries: Array<{ key: string; mask: number; offset: number }> = [];
      for (const key of seeds) {
        const node = intern(key);
        if (!node) return;
        entries.push({ key, mask: 1, offset: node * 2 - 1 });
      }
      for (const key of trees) {
        const node = intern(key.slice(2));
        if (!node) return;
        entries.push({ key, mask: 2 << Number(key[0]), offset: node * 2 - 1 });
      }
      if (generationRules().fsScanInvalidate(address, ids.size * 2)) return entries;
    }
    const entries = plan();
    if (!entries) {
      // An unusually wide/deep batch exceeds the fixed native workspace.
      // Drop the bounded caches instead of retaining ambiguous data.
      for (const key of seeds) this.forgetSeed(key);
      for (const key of trees) this.trees.forget(key);
      return;
    }
    // Abort listeners may enter another adapter. Finish reading the
    // shared WASM view before triggering any notification.
    for (const { key, mask } of entries.filter(row => words[row.offset] & row.mask)) {
      if (mask === 1) this.forgetSeed(key);
      else this.trees.forget(key);
    }
  }
}

type Task = (lane: number) => Promise<void>;

// Assign at dispatch, never while a slot is busy. One slow folder cannot
// strand a second request behind it while other readers sit idle.
export class ScanQueue {
  private readonly reads = new Map<string, Task>();
  private readonly writes = new Map<string, Task>();
  private readonly active = new Set<Promise<void>>();
  private busy = 0;

  enqueue(id: string, flags: number, task: Task) {
    const queue = flags & ScanDispatch.Write ? this.writes : this.reads;
    queue.set(id, task);
    this.start(queue);
  }

  cancelRead(id: string) { return this.reads.delete(id); }

  private start(queue: Map<string, Task>) {
    if (!queue.size) return;
    const slot = generationRules().fsScanLane(+(queue === this.writes), this.busy);
    if (!slot) return;
    this.busy |= slot;
    const [id, task] = queue.entries().next().value!;
    queue.delete(id);
    const job = Promise.resolve().then(() => task(Math.log2(slot))).finally(() => {
      this.active.delete(job);
      this.busy &= ~slot;
      this.start(queue);
    });
    this.active.add(job);
  }

  async drain() {
    while (this.active.size) await Promise.all(this.active);
  }
}
