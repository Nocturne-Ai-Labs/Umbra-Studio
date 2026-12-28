import { generationRules } from './GenerationRules';

type Batch = {
  backend: string;
  stream: string;
  chunks: string[];
  lines: number;
  length: number;
  truncated: boolean;
  cancel?: () => void;
};

function schedule(ms: number, flush: () => void) {
  const timer = setTimeout(flush, ms);
  return () => clearTimeout(timer);
}

// Each producer has independent stdout and stderr deadlines. Count every
// line for scheduling, but stop retaining text once a batch is full.
export function backendLogBuffer(send: (text: string) => void, after = schedule, subscribed = () => true) {
  const batches = new Map<string, Batch>();

  function flush(key: string) {
    const batch = batches.get(key);
    if (!batch) return;
    batches.delete(key);
    batch.cancel?.();
    if (!subscribed()) return;
    const { backend, stream, chunks, truncated } = batch;
    const message = chunks.join('') + (truncated ? '\n...[log batch truncated]' : '');
    send(JSON.stringify({ type: 'backend_log', data: { backend, stream, message, batched: true } }));
  }

  function push(backend: string, stream: string, value: unknown) {
    const key = backend + '_' + stream;
    let batch = batches.get(key);
    if (!batch) {
      batch = { backend, stream, chunks: [], lines: 0, length: 0, truncated: false };
      batches.set(key, batch);
    }
    const api = generationRules();
    if (!batch.truncated) {
      const text = String(value ?? '');
      const plan = api.logAllowance(batch.length, text.length);
      const visible = plan & 0xffff;
      const remaining = plan >>> 16;
      const line = text.length <= visible ? text
        : text.slice(0, visible) + '\n...[truncated ' + (text.length - visible) + ' chars]';
      const entry = batch.lines ? '\n' + line : line;
      batch.truncated = entry.length > remaining;
      const kept = entry.slice(0, remaining);
      batch.length += kept.length;
      if (kept) batch.chunks.push(kept);
    }
    const delay = api.logDeadline(++batch.lines);
    if (delay < 0) flush(key);
    else if (delay > 0) batch.cancel = after(delay, () => {
      if (batches.get(key) === batch) flush(key);
    });
  }
  return { push, flush };
}
