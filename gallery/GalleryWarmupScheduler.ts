import { closeBloodLane, runBlood } from '../backend/native/BloodSession';

type Registration = { path: string; priority: boolean; expires: number };
type Reply = { count: number; next: { path: string; cursor: number } | null };

// Blood owns the temporary queue. The bridge coalesces synchronous bursts
// from directory discovery and lets the gallery visit one folder at a time.
export class GalleryWarmupScheduler {
  private readonly lane = crypto.randomUUID();
  private running = false;
  private closing?: Promise<void>;
  private sequence = 0;
  private count = 0;
  private initial?: Set<string> = new Set();
  private entries: Registration[] = [];
  private scheduled = false;

  constructor(
    private readonly priorityLimit = 64,
    private readonly intervalMs = 60_000,
    private readonly clock = Date.now,
  ) {}

  register(path: string, priority = false, expires = 0): boolean {
    if (this.closing || !path) return false;
    this.initial?.add(path);
    this.entries.push({ path, priority, expires });
    if (this.entries.length === 128) this.flush();
    if (!this.scheduled) {
      this.scheduled = true;
      queueMicrotask(() => {
        this.scheduled = false;
        this.flush();
      });
    }
    return true;
  }

  // Report the initial unique roots immediately, then the last confirmed
  // count. Never keep an unbounded second copy of the native inventory.
  get size() { return this.initial?.size ?? this.count; }

  private flush() {
    if (this.closing || !this.entries.length) return;
    const entries = this.entries;
    this.entries = [];
    void this.request({ action: 'register', entries, priorityLimit: this.priorityLimit });
  }

  private async request(command: object) {
    if (this.closing) return null;
    try {
      const reply = await runBlood<Reply>('warmup', { ...command, sequence: this.sequence++ },
        { lane: this.lane, keepAlive: true });
      if (this.closing) return null;
      this.initial = undefined;
      this.count = reply.count;
      return reply.next;
    } catch {
      if (!this.closing) {
        void this.close();
        console.warn('[Gallery] Background discovery unavailable; on-demand browsing remains enabled.');
      }
      return null;
    }
  }

  async tick(busy: boolean, visit: (path: string, cursor: number) => Promise<number>, now = this.clock()) {
    if (this.closing || this.running || busy) return;
    this.running = true;
    try {
      // The lane runs commands in order, including registrations made
      // during visit(). No timer can start a second scan while we wait.
      this.flush();
      const next = await this.request({ action: 'next', now });
      if (!next || this.closing) return;
      const started = this.clock();
      let cursor = next.cursor;
      let failed = false;
      try { cursor = await visit(next.path, cursor); }
      catch { failed = true; }
      const completed = now + Math.max(0, this.clock() - started);
      this.flush();
      await this.request({ action: 'complete', failed, cursor, now: completed, intervalMs: this.intervalMs });
    } finally {
      this.running = false;
    }
  }

  close(): Promise<void> {
    this.initial = undefined;
    this.count = 0;
    this.entries = [];
    return this.closing ??= closeBloodLane('warmup', this.lane).catch(() => undefined);
  }
}
