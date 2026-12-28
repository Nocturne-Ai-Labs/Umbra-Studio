import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { generationRules } from './GenerationRules';

type Batch = { path: string; rows: string[]; bytes: number };
type Channel = 'backend-process-lifecycle' | 'backend-route-timing' | 'gallery-list-progressive'
  | 'powerprompter-queue' | 'powerprompter-diagnostics' | 'comfyui-backend' | 'gallery-backend' | 'aitoolkit-backend';

// One asynchronous writer for diagnostic files only. Never run these
// appends on the Studio database queues or in a tool's output callback.
export class DiagnosticWriter {
  private pending: Batch[] = [];
  private tail = new Map<string, Batch>();
  private writing: Promise<void> | undefined;
  private heldBytes = 0;
  private heldRows = 0;
  dropped = 0;

  constructor(private directory: string, private append = appendFile) {}

  json(channel: Channel, value: Record<string, unknown>) {
    try { this.enqueue(channel, JSON.stringify(value) + '\n', 'jsonl'); }
    catch { this.dropped++; }
  }

  enqueue(channel: Channel, line: string, extension: 'log' | 'jsonl' = 'log') {
    const date = new Date().toISOString().slice(0, 10);
    const path = join(this.directory, channel + '-' + date + '.' + extension);
    const bytes = Buffer.byteLength(line);
    let batch = this.tail.get(path);
    const action = generationRules().traceBatch(this.heldBytes, this.heldRows,
      batch?.bytes ?? 0, batch?.rows.length ?? 0, bytes);
    if (!action) { this.dropped++; return; }
    if (!batch || action === 2) {
      batch = { path, rows: [], bytes: 0 };
      this.tail.set(path, batch);
      this.pending.push(batch);
    }
    batch.rows.push(line);
    batch.bytes += bytes;
    this.heldRows++;
    this.heldBytes += bytes;
    this.writing ??= Promise.resolve().then(() => this.drain());
  }

  private async drain() {
    try {
      while (this.pending.length) {
        const batches = this.pending;
        this.pending = [];
        this.tail.clear();
        try { await mkdir(this.directory, { recursive: true }); }
        catch { /* Existing directories may still permit appends. */ }
        for (const batch of batches) {
          try { await this.append(batch.path, batch.rows.join(''), 'utf8'); }
          catch { this.dropped += batch.rows.length; }
          this.heldBytes -= batch.bytes;
          this.heldRows -= batch.rows.length;
          batch.rows.length = 0;
        }
      }
    } finally { this.writing = undefined; }
  }

  async flush() {
    while (this.writing) await this.writing;
  }
}

let pointer: number | undefined;
export function diagnosticEvent(event: string, failed: boolean, pause: boolean) {
  if (event.length > 40) return 0;
  const api = generationRules();
  pointer ??= api.blood_alloc(40, 16);
  const data = new Uint8Array(api.memory.buffer, pointer, event.length);
  for (let i = 0; i < event.length; ++i) {
    const code = event.charCodeAt(i);
    if (code > 127) return 0;
    data[i] = code;
  }
  return api.traceEvent(pointer, event.length, +failed, +pause);
}

export function rememberDiagnostic<T>(kind: 1 | 2, state: Map<string, T>, key: string, value: T) {
  state.delete(key);
  if (generationRules().traceWindow(kind, state.size)) {
    const first = state.keys().next();
    if (!first.done) state.delete(first.value);
  }
  state.set(key, value);
}
