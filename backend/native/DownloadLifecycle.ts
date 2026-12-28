import type { ReadableStreamDefaultReader } from 'node:stream/web';
import type { Writable } from 'node:stream';
import { generationRules } from './GenerationRules';
import { workerLines } from './FileWorker';

// A fetch implementation need not propagate the abort to a pending read.
// Take ownership before opening any file, including on setup failure.
export async function withDownloadReader<T>(body: ReadableStream<Uint8Array>, signal: AbortSignal,
  work: (reader: ReadableStreamDefaultReader<Uint8Array>) => Promise<T>): Promise<T> {
  const reader = body.getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    return await work(reader);
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

// Consume one request at a time. Let the OS pipe apply backpressure instead
// of accumulating a promise and a captured snapshot per unread request.
export async function readDownloadRequests(input: AsyncIterable<Uint8Array>, handle: (line: string) => Promise<void>) {
  const decoder = new TextDecoder();
  const parts: string[] = [];
  for await (const chunk of input) {
    for (const line of workerLines(parts, decoder.decode(chunk, { stream: true }))) await handle(line);
  }
  const tail = (parts.join('') + decoder.decode()).trim();
  if (tail) await handle(tail);
}

type Pending = {
  resolve: (value: any) => void;
  reject: (reason: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
  frame?: string;
  bytes: number;
};

// One drain listener per child. An expired request still waiting for drain
// is removed from the same map used by replies, so it can never run later.
export class DownloadRequests {
  private pending = new Map<string, Pending>();
  private bytes = 0;
  private blocked?: { pipe: Writable; resume: () => void };

  constructor(private timeoutMs = 60_000) {}

  take(id: string) {
    const request = this.pending.get(id);
    if (!request) return;
    this.pending.delete(id);
    clearTimeout(request.timeout);
    this.bytes -= request.bytes;
    return request;
  }

  fail(error: Error) {
    if (this.blocked) {
      this.blocked.pipe.removeListener('drain', this.blocked.resume);
      this.blocked = undefined;
    }
    for (const id of this.pending.keys()) this.take(id)!.reject(error);
  }

  send(pipe: Writable, id: string, type: string, frame: string) {
    const bytes = Buffer.byteLength(frame);
    const action = generationRules().transferEvent(this.pending.size, this.bytes, bytes, +(type === 'cancel'), +!!this.blocked);
    if (action === 3) throw new Error('Model download worker request is too large');
    if (action === 2) throw new Error('Too many model download worker requests are waiting');
    return new Promise<any>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.take(id)?.reject(new Error('Model download worker request timed out: ' + type));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timeout, bytes, frame });
      this.bytes += bytes;
      if (!action) this.flush(pipe);
    });
  }

  private flush(pipe: Writable) {
    for (const [id, entry] of this.pending) {
      if (entry.frame === undefined) continue;
      const frame = entry.frame;
      entry.frame = undefined;
      try {
        const ready = pipe.write(frame, error => {
          if (error) this.take(id)?.reject(error);
        });
        if (!ready) {
          const resume = () => {
            if (this.blocked?.resume !== resume) return;
            this.blocked = undefined;
            this.flush(pipe);
          };
          this.blocked = { pipe, resume };
          pipe.once('drain', resume);
          return;
        }
      } catch (error) {
        this.take(id)?.reject(error as Error);
      }
    }
  }
}
