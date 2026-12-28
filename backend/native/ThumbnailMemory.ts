import { runBlood } from './BloodSession';

type Entry = { buffer: Buffer; touched: number; serial: number };
type Victim = { key: string; touched: number; serial: number };

// Keep byte ownership and invalidation synchronous. Request the native
// eviction order on pressure, then consume it across later inserts until
// exhausted. No buffer or path crosses the pipe and hits require no IPC.
export class ThumbnailMemory {
  private readonly items = new Map<string, Entry>();
  private bytes = 0;
  private serial = 0;
  private candidates: Victim[] = [];
  private newest = -Infinity;
  private epoch = 0;
  private pruning?: Promise<void>;

  constructor(private readonly countLimit = 320, private readonly byteLimit = 96 * 1024 * 1024) {}

  get size() { return this.items.size; }
  get sizeBytes() { return this.bytes; }

  private discardOrder() {
    this.epoch++;
    this.newest = -Infinity;
    this.candidates = [];
  }

  get(key: string) {
    const entry = this.items.get(key);
    if (!entry) return null;
    const now = Date.now();
    // A hit newer than the snapshot simply retires this one candidate.
    // Ties can move an older insertion ahead of a peer. Replan those.
    if (entry.touched !== now && now <= this.newest) this.discardOrder();
    entry.touched = now;
    return entry.buffer;
  }

  async set(key: string, buffer: Buffer) {
    if (!buffer.byteLength) return;
    const old = this.items.get(key);
    const now = Date.now();
    if (now < this.newest || (old && now === this.newest)) this.discardOrder();
    this.bytes += buffer.byteLength - (old?.buffer.byteLength || 0);
    this.items.set(key, { buffer, touched: now, serial: ++this.serial });
    while (this.size > this.countLimit || this.bytes > this.byteLimit) {
      // Share a pressure snapshot across an entire burst. Joiners recheck
      // capacity even if the first prune finished just before this insert.
      await (this.pruning ??= this.prune().finally(() => { this.pruning = undefined; }));
    }
  }

  private async prune() {
    while (this.size > this.countLimit || this.bytes > this.byteLimit) {
      const victim = this.candidates.pop();
      if (victim) {
        const entry = this.items.get(victim.key);
        if (entry && entry.serial === victim.serial && entry.touched === victim.touched) {
          this.bytes -= entry.buffer.byteLength;
          this.items.delete(victim.key);
        }
        continue;
      }
      const epoch = this.epoch;
      const snapshot: Victim[] = [];
      this.newest = -Infinity;
      for (const [key, entry] of this.items) {
        snapshot.push({ key, touched: entry.touched, serial: entry.serial });
        this.newest = Math.max(this.newest, entry.touched);
      }
      try {
        const order = await runBlood<number[]>('thumbnail-policy', {
          action: 'victims', touched: snapshot.map(row => row.touched),
        }, { lane: 'memory' });
        if (epoch !== this.epoch) continue;
        if (order.length !== snapshot.length || order.some(i => !snapshot[i])) throw new Error('Invalid thumbnail victims');
        this.candidates = order.map(index => snapshot[index]);
      } catch {
        // Cache entries are optional. A lost planner must not allow the
        // in-memory tier to grow without bound or block disk publication.
        this.clear();
        return;
      }
    }
  }

  clear(matches?: (key: string) => boolean) {
    if (!matches) {
      this.items.clear();
      this.bytes = 0;
      this.discardOrder();
      return;
    }
    for (const [key, entry] of this.items) {
      if (!matches(key)) continue;
      this.bytes -= entry.buffer.byteLength;
      this.items.delete(key);
    }
  }
}
