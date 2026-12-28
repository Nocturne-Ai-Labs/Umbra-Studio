import { generationRules } from './native/GenerationRules';

type Catalog = Record<string, unknown>;
interface Runtime {
  baseUrl: string;
  processId: string;
}
interface Result { value: Catalog | null; error?: unknown }
interface Entry extends Runtime {
  lifetime: AbortController;
  snapshot?: { value: Catalog; at: number };
  pending?: Promise<Result>;
}

/** A simultaneous catalog refresh and queue lookup share the provider request.
 * Only a queue lookup can reuse a recent snapshot on a managed process timeout. */
export class ComfyNodeCatalogCache {
  private current?: Entry;

  constructor(
    private readonly runtime: () => Runtime,
    private readonly load: (url: string, signal: AbortSignal) => Promise<unknown>,
    private readonly now = Date.now,
  ) {}

  capture() {
    const { baseUrl, processId } = this.runtime();
    if (this.current?.baseUrl !== baseUrl || this.current.processId !== processId) {
      const previous = this.current;
      this.current = { baseUrl, processId, lifetime: new AbortController() };
      previous?.lifetime.abort();
    }
    return this.current;
  }

  isCurrent(value: Catalog): boolean {
    const snapshot = this.capture().snapshot;
    return !!snapshot && snapshot.value === value
      && generationRules().studioCatalogCache(3, 5, this.now() - snapshot.at, 0) === 3;
  }

  private async request(entry: Entry): Promise<Result> {
    const signal = AbortSignal.any([entry.lifetime.signal, AbortSignal.timeout(12_000)]);
    let value: unknown, error: unknown;
    try { value = await this.load(entry.baseUrl, signal); }
    catch (cause) { error = cause; }
    const at = this.now(), previous = entry.snapshot;
    const valid = !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0;
    const timeout = signal.aborted || (error instanceof Error && error.name === 'TimeoutError');
    if (timeout && error == null) error = new Error('ComfyUI catalog timed out.');
    const flags = +(this.capture() === entry) | (+!!previous << 2) | (+valid << 3) | (+timeout << 4) | (+!!entry.processId << 5);
    const decision = generationRules().studioCatalogCache(1, flags, at - (previous?.at ?? at), 0);
    if (decision === 3) {
      entry.snapshot = { value: value as Catalog, at };
      return { value: entry.snapshot.value };
    }
    if (decision === 4) return { value: null, error: new Error('ComfyUI catalog source changed.') };
    if (decision === 5) return { value: previous!.value, error };
    entry.snapshot = undefined;
    return { value: null, error };
  }

  private async lookup(entry: Entry, since?: number): Promise<Result> {
    const at = this.now(), snapshot = entry.snapshot;
    const flags = +(entry === this.capture()) | (+!!entry.pending << 1) | (+!!snapshot << 2);
    const decision = generationRules().studioCatalogCache(0, flags, at - (snapshot?.at ?? at),
      since === undefined ? 0 : at - since + 1);
    if (decision === 4) return { value: null, error: new Error('ComfyUI catalog source changed.') };
    if (decision === 2) return entry.pending!;
    if (decision === 3) return { value: snapshot!.value };
    const task = this.request(entry);
    entry.pending = task;
    try { return await task; }
    finally { if (entry.pending === task) entry.pending = undefined; }
  }

  async read(freshSince = this.now() - 15_000): Promise<Catalog | null> {
    const entry = this.capture();
    const result = await this.lookup(entry, freshSince);
    return entry === this.capture() ? result.value : null;
  }

  async refresh(entry = this.capture()) {
    const result = await this.lookup(entry);
    if (entry !== this.capture()) throw new Error('ComfyUI catalog source changed.');
    if (result.error) throw result.error;
    return result.value ?? {};
  }
}
