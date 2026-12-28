import { generationRules } from './GenerationRules';

const kinds = { summary: 0, tree: 1, metadata: 2, thumbnail: 3 };
type Version = string | number;
type Entry<T> = { value: T; slot: number; at: number; version?: Version };

// One index per process-lifetime Gallery cache. Only the bounded links and
// accounting live in WASM. Names, JS values and original buffers stay here.
export class GalleryCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly slots: (string | undefined)[] = [];
  private readonly kind: number;
  private readonly length: number;
  private readonly pointer: number;
  private view: Uint32Array;

  constructor(kind: keyof typeof kinds) {
    const api = generationRules();
    this.kind = kinds[kind];
    this.length = api.galleryCacheWords(this.kind);
    this.pointer = api.blood_alloc(this.length * 4, 8);
    this.view = new Uint32Array(api.memory.buffer, this.pointer, this.length);
    this.view.fill(0);
  }

  private data() {
    const buffer = generationRules().memory.buffer;
    if (this.view.buffer !== buffer) this.view = new Uint32Array(buffer, this.pointer, this.length);
    return this.view;
  }

  get size() { return this.entries.size; }
  get bytes() { return this.data()[1]; }
  peek(key: string) { return this.entries.get(key)?.value; }

  private step(op: number, slot: number, age = 0, current = true, bytes = 0) {
    const result = generationRules().galleryCacheStep(
      this.pointer, this.length, this.kind, op, slot, age, +current, bytes,
    ) >>> 0;
    if (result === 0xffffffff) throw new Error('Invalid Gallery cache operation');
    if (op === 1 && result) return result;
    const data = this.data();
    for (let i = 1; i <= data[0]; ++i) {
      const retired = data[data.length - i];
      this.entries.delete(this.slots[retired]!);
      this.slots[retired] = undefined;
    }
    return result;
  }

  read(key: string, version?: Version, now?: number): T | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    const age = this.kind === kinds.thumbnail ? 0 : (now ?? Date.now()) - entry.at;
    const current = version === undefined || entry.version === version;
    return this.step(1, entry.slot, age, current) ? entry.value : null;
  }

  set(key: string, value: T, version?: Version, bytes = 0, now = Date.now()) {
    const slot = this.step(2, this.entries.get(key)?.slot || 0, 0, true, bytes);
    if (slot) {
      this.slots[slot] = key;
      this.entries.set(key, { value, slot, version, at: now });
    }
  }

  forget(key: string, descendants = false) {
    const entry = this.entries.get(key);
    if (entry) this.step(3, entry.slot);
    if (!descendants) return;
    const prefix = key + '/';
    for (const [path, row] of this.entries) if (path.startsWith(prefix)) this.step(3, row.slot);
  }
}

type Running = { generation: number; count: number };

// Generation counters exist only while scans are active. Invalidation
// retires both old results and join handles for an earlier forced scan.
export class GalleryFolderCache<T> extends GalleryCache<T> {
  private readonly scans = new Map<string, Running>();
  private readonly forced = new Map<string, Promise<T>>();

  constructor(kind: 'tree' | 'summary') { super(kind); }

  begin(key: string) {
    const api = generationRules();
    const state = this.scans.get(key) ?? { generation: 0, count: 0 };
    this.scans.set(key, state);
    const started = state.generation;
    state.count = api.galleryScanStep(0, state.count, started, started);
    let active = true;
    return {
      cache: (result: T, revision?: number) => {
        if (active && api.galleryScanStep(2, state.count, state.generation, started)) this.set(key, result, revision);
      },
      release: () => {
        if (!active) return;
        active = false;
        state.count = api.galleryScanStep(3, state.count, state.generation, started);
        if (!state.count) this.scans.delete(key);
      },
    };
  }

  invalidate(key: string, descendants = false) {
    if (!key) return;
    this.forget(key, descendants);
    const retire = (state: Running) => {
      state.generation = generationRules().galleryScanStep(1, state.count, state.generation, 0);
    };
    const state = this.scans.get(key);
    if (state) retire(state);
    this.forced.delete(key);
    if (!descendants) return;
    const prefix = key + '/';
    for (const [path, running] of this.scans) if (path.startsWith(prefix)) retire(running);
    for (const path of this.forced.keys()) if (path.startsWith(prefix)) this.forced.delete(path);
  }

  shouldWarm(key: string, cached: () => T | null) {
    const forced = this.forced.has(key);
    return generationRules().gallerySummaryStep(2, +(!forced && !!cached()), +forced) === 5;
  }

  async summary(key: string, force: boolean, cached: () => T | null, scan: (key: string) => Promise<T>) {
    const api = generationRules();
    let mode = force ? 1 : 0;
    for (;;) {
      const value = mode === 1 ? null : cached();
      const pending = this.forced.get(key);
      switch (api.gallerySummaryStep(mode, +(value !== null), +!!pending)) {
        case 1: return value!;
        case 2: return pending!;
        case 3:
          await scan('folder-summary:' + key);
          mode = 3;
          continue;
        case 4: {
          this.invalidate(key);
          const work = scan('folder-summary-force:' + key + ':' + crypto.randomUUID());
          this.forced.set(key, work);
          try { return await work; }
          finally { if (this.forced.get(key) === work) this.forced.delete(key); }
        }
        default: throw new Error('Invalid Gallery summary action');
      }
    }
  }
}
