type Catalog = Record<string, unknown>;
interface Runtime {
  baseUrl: string;
  processId: string;
}

/** Share the expensive object_info read, including between queue and UI requests. */
export class ComfyNodeCatalogCache {
  private current?: {
    key: string;
    snapshot?: { value: Catalog; at: number };
    pending?: Promise<Catalog | null>;
  };

  constructor(
    private readonly runtime: () => Runtime,
    private readonly load: (url: string, signal: AbortSignal) => Promise<unknown>,
    private readonly now = Date.now,
  ) {}

  async read(freshSince = this.now() - 15_000): Promise<Catalog | null> {
    const { baseUrl, processId } = this.runtime();
    const key = JSON.stringify([baseUrl, processId]);
    if (this.current?.key !== key) this.current = { key };
    const entry = this.current;
    if (entry.pending) return entry.pending;
    if (entry.snapshot && entry.snapshot.at >= freshSince) return entry.snapshot.value;

    const stillCurrent = () => {
      const live = this.runtime();
      return this.current === entry && live.baseUrl === baseUrl && live.processId === processId;
    };
    const signal = AbortSignal.timeout(12_000);
    entry.pending = (async () => {
      try {
        const value = await this.load(baseUrl, signal);
        if (!stillCurrent()) return null;
        if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length) {
          entry.snapshot = undefined;
          return null;
        }
        entry.snapshot = { value: value as Catalog, at: this.now() };
        return entry.snapshot.value;
      } catch (error) {
        // Only a slow, positively identified managed process can reuse its recent catalog.
        // A stopped server, a new process, HTTP errors and malformed replies must fail closed.
        const timedOut = signal.aborted || (error instanceof Error && error.name === 'TimeoutError');
        if (timedOut && processId && stillCurrent() && entry.snapshot && this.now() - entry.snapshot.at < 120_000) {
          return entry.snapshot.value;
        }
        entry.snapshot = undefined;
        return null;
      }
    })();
    try { return await entry.pending; }
    finally { entry.pending = undefined; }
  }
}
