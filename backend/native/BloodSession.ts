import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { thumbnailFrame, ThumbnailReply, type ThumbnailMessage } from './ThumbnailWire';
import { CoreError, checkBloodReply, decodeBlood } from './CoreError';

const limit = 64 * 1024 * 1024;
const executable = process.platform === 'win32' ? 'umbra-core.exe' : 'umbra-core';
// The server bundle lives at the installation root. Unbundled workers
// import this module from backend/native. Never search the working directory.
export const bloodRoot = existsSync(join(import.meta.dir, 'native', 'bin', executable))
  ? import.meta.dir : resolve(import.meta.dir, '../..');
type Options = {
  sourceRoot?: string;
  lane?: string;
  timeoutMs?: number;
  deadline?: number;
  // Stateful indexes opt out of idle eviction. Their owner releases the
  // lane explicitly, or the process-wide shutdown drain releases it.
  keepAlive?: boolean;
  // Bulk indexing can consume the budget in productive work. Once it
  // expires, attempt BEGIN once without waiting after a successful batch.
  tryImmediate?: boolean;
};
type Frame = string | Buffer | ReturnType<typeof thumbnailFrame>;
type Pending = { binary?: ThumbnailReply; resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> };
const lanes = new Map<string, Lane>();

// Small frames need no scanner. Large frames share the cooperative
// Blood scanner with uploads, even for one-shot commands like catalog.
export async function decodeBloodFrame<T>(parts: Buffer[], length: number): Promise<T> {
  if (length >= 2 * 1024 * 1024) {
    const { parseByteJson } = await import('./UploadJson');
    return checkBloodReply<T>(await parseByteJson(parts, length));
  }
  const frame = parts.length === 1 ? parts[0] : Buffer.concat(parts, length);
  return decodeBlood<T>(new TextDecoder('utf-8', { fatal: true }).decode(frame.subarray(0, length)));
}

// A cold child_process.spawn can hold the JS thread for several ms.
// Stagger new pipes across event-loop turns. Live pipes bypass this queue
// entirely, even when a different worker is stuck waiting on SQLite.
let starting = false;
const waiting: Array<() => void> = [];
function nextStart() {
  const next = waiting.shift();
  if (!next) { starting = false; return; }
  next();
  setTimeout(nextStart, 0);
}

function coldTurn() {
  if (starting) return new Promise<void>(resolve => waiting.push(resolve));
  starting = true;
  setTimeout(nextStart, 0);
}

// The source bootstrap can run setup commands before building the
// rules module. Only deadline-bearing database sessions need this policy.
let budget: import('./StudioBatchRules').StudioBatchRules['studioBudget'] | undefined;

class Lane {
  tail = Promise.resolve();
  queued = 0;
  private child?: ChildProcessWithoutNullStreams;
  private idle?: ReturnType<typeof setTimeout>;
  private blocked = false;
  private holds = 0;
  private pending?: Pending;
  private closed = new Set<Promise<void>>();

  constructor(readonly key: string, readonly root: string, readonly action: string) {}

  private connect() {
    const child = spawn(join(this.root, 'native', 'bin', executable), ['session', this.action], {
      cwd: this.root, windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child = child;
    const stopped = new Promise<void>(done => child.once('close', () => done()));
    this.closed.add(stopped);
    void stopped.then(() => this.closed.delete(stopped));
    const lost = () => this.fail(child);
    child.on('error', lost);
    child.once('close', lost);
    child.stdin.on('error', lost);
    child.stdout.on('error', lost);
    child.stderr.on('error', lost);
    child.stderr.resume();
    let size = 0;
    let chunks: Buffer[] = [];
    let suffix = '';
    child.stdout.on('data', (part: Buffer) => {
      if (this.child !== child) return;
      const pending = this.pending;
      if (pending?.binary) {
        let result: Buffer | undefined;
        try { result = pending.binary.accept(part, child.stdout); } catch { return lost(); }
        if (result === undefined) return;
        clearTimeout(pending.timer);
        this.pending = undefined;
        pending.resolve(result);
        return;
      }
      size += part.length;
      if (!pending || size > limit + 3) return lost();
      chunks.push(part);
      suffix = (suffix + part.subarray(-3).toString('latin1')).slice(-3);
      if (suffix !== '\n.\n') return;
      // Complete frames belong to the pending request even if the worker
      // exits while we decode them. The lane remains ordered by its tail.
      const length = size - 3;
      const parts = chunks;
      clearTimeout(pending.timer);
      this.pending = undefined;
      size = 0;
      chunks = [];
      suffix = '';

      const rejectFrame = (error: unknown) => {
        if (error instanceof CoreError) return pending.reject(error);
        lost();
        pending.reject(this.stopped());
      };
      void decodeBloodFrame(parts, length).then(pending.resolve, rejectFrame);
    });
    return child;
  }

  private stopped() {
    return new CoreError('Native ' + this.action + ' session stopped. Check the saved state before retrying.');
  }

  // Never replay a write after losing its acknowledgement. Later calls
  // establish a fresh connection, including after a malformed response.
  private fail(child: ChildProcessWithoutNullStreams) {
    if (this.child !== child) return;
    this.child = undefined;
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.reject(this.stopped());
      this.pending = undefined;
    }
    if (child.pid && child.exitCode === null) child.kill();
  }

  submit(payload: Frame, { deadline, tryImmediate = false, timeoutMs = 30_000, keepAlive = false }: Options) {
    clearTimeout(this.idle);
    this.queued++;
    const result = this.tail.then(async () => {
      if (deadline !== undefined && !budget) {
        const { prepareGenerationRules } = await import('./GenerationRules');
        budget = (await prepareGenerationRules()).studioBudget;
      }
      const turn = this.child ? undefined : coldTurn();
      if (turn) await turn;
      return new Promise<unknown>((resolve, reject) => {
        if (deadline !== undefined) {
          const remaining = budget!(deadline - performance.now(), +tryImmediate, +this.blocked);
          if (remaining < 0) {
            return reject(new CoreError('Studio ' + this.action + ' storage is busy. Try again.', 503));
          }
          if (typeof payload !== 'string') return reject(new Error('Prepared frames cannot have write deadlines.'));
          // Payload was snapshotted on submission without the old waitMs.
          payload = payload.slice(0, -1) + (payload.length > 2 ? ',' : '') + '"waitMs":' + remaining + '}';
          if (Buffer.byteLength(payload) > limit) return reject(new CoreError('Native request exceeds 64 MiB.', 413));
        }
        const child = this.child ?? this.connect();
        this.pending = { resolve, reject, timer: setTimeout(() => this.fail(child), timeoutMs) };
        try {
          if (typeof payload === 'string') child.stdin.write(payload + '\n');
          else if (Buffer.isBuffer(payload)) child.stdin.write(payload);
          else {
            this.pending.binary = new ThumbnailReply();
            child.stdin.write(payload.head);
            if (payload.body?.length) child.stdin.write(payload.body);
          }
        } catch { this.fail(child); }
      });
    });
    const complete = (error?: unknown) => {
      this.blocked = error instanceof CoreError && error.status === 503;
      if (--this.queued === 0 && !keepAlive) this.scheduleRetirement();
    };
    this.tail = result.then(() => complete(), complete);
    return result;
  }

  private scheduleRetirement() {
    if (!this.queued && !this.holds) this.idle = setTimeout(() => void this.retire(), 1500);
  }

  async hold<T>(work: () => Promise<T>) {
    clearTimeout(this.idle);
    this.holds++;
    try { return await work(); }
    finally { this.holds--; this.scheduleRetirement(); }
  }

  async retire() {
    while (this.queued) await this.tail;
    clearTimeout(this.idle);
    if (lanes.get(this.key) === this) lanes.delete(this.key);
    const child = this.child;
    this.child = undefined;
    child?.stdin.end();
    await Promise.all(this.closed);
  }
}

export async function runBlood<T>(action: string, request: object, options: Options = {}): Promise<T> {
  const payload = JSON.stringify(options.deadline === undefined ? request : { ...request, waitMs: undefined });
  if (Buffer.byteLength(payload) > limit) throw new CoreError('Native request exceeds 64 MiB.', 413);
  return submitFrame<T>(action, payload, options);
}

// Inventory arrays are owned by the caller for the duration of this call.
// Encode complete JSON pages between turns. A frame is submitted as one
// write only after every page passes the size and cancellation checks.
export async function runBloodInventory<T>(
  action: 'gallery-plan' | 'dataset-selection',
  request: Record<string, string | readonly unknown[]>,
  options: Pick<Options, 'lane' | 'timeoutMs'> = {},
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  const keys = Object.keys(request);
  const width = 1024;
  if (keys.every(key => request[key].length <= width)) return runBlood<T>(action, request, options);
  const parts: Buffer[] = [];
  let bytes = 0;
  function push(text: string) {
    const part = Buffer.from(text);
    bytes += part.length;
    if (bytes > limit) throw new CoreError('Native request exceeds 64 MiB.', 413);
    parts.push(part);
  }
  push('{');
  for (const key of keys) {
    push((parts.length === 1 ? '' : ',') + JSON.stringify(key) + ':');
    const rows = request[key];
    if (typeof rows === 'string') { push(JSON.stringify(rows)); continue; }
    push('[');
    for (let at = 0; at < rows.length; at += width) {
      if (at) {
        await new Promise<void>(resolve => setImmediate(resolve));
        signal?.throwIfAborted();
        push(',');
      }
      push(JSON.stringify(rows.slice(at, at + width)).slice(1, -1));
    }
    push(']');
  }
  push('}');
  signal?.throwIfAborted();
  parts.push(Buffer.from('\n'));
  return submitFrame<T>(action, Buffer.concat(parts, bytes + 1), options);
}

// Binary frames use separate lanes, never the JSON delimiter decoder.
// Keep the body immutable until the native worker acknowledges it.
export async function runThumbnailIo(request: ThumbnailMessage, lane: string, body?: Buffer) {
  return submitFrame<Buffer>('thumbnail-io', thumbnailFrame(request, body), { lane });
}

function submitFrame<T>(action: string, payload: Frame, options: Options) {
  return getLane(action, options.lane, options.sourceRoot).submit(payload, options) as Promise<T>;
}

function getLane(action: string, name?: string, root = bloodRoot) {
  const key = JSON.stringify([root, action, name]);
  let lane = lanes.get(key);
  if (!lane) {
    lane = new Lane(key, root, action);
    lanes.set(key, lane);
  }
  return lane;
}

// A stateful scan can wait behind unrelated disk operations between frames.
export function withThumbnailInventory<T>(lane: string, work: () => Promise<T>) {
  return getLane('thumbnail', lane).hold(work);
}

// Reserve an entire request/acknowledgement sequence. Never let another
// caller's initial request be consumed as the current writer's commit.
const streams = new Set<string>();
export function sendCanvasSlice(lane: string, part: Uint8Array) {
  return submitFrame<unknown>('canvas-publication', Buffer.from(part.buffer, part.byteOffset, part.byteLength), { lane });
}

export function sendUploadSlice<T>(lane: string, bytes: Uint8Array, action: 'gallery-upload' | 'gallery-zip' = 'gallery-upload') {
  const frame = Buffer.allocUnsafe(4 + bytes.length);
  frame.writeUInt32LE(bytes.length, 0);
  frame.set(bytes, 4);
  return submitFrame<T>(action, frame, { lane });
}

export async function withFileStream<T>(action: 'gallery-upload' | 'gallery-zip' | 'dataset-move-stream' | 'pinned-video' | 'model-proof' | 'copy-stream' | 'transfer-tree' | 'worker-write' | 'canvas-publication', work: (lane: string) => Promise<T>) {
  let slot = 0;
  while (streams.has(action + slot)) slot++;
  const lane = 'stream:' + slot;
  streams.add(action + slot);
  try {
    return await getLane(action, lane).hold(() => work(lane));
  } catch (error) {
    // EOF aborts the staged operation. Wait for handle release before cleanup.
    await closeBloodLane(action, lane);
    throw error;
  } finally {
    streams.delete(action + slot);
  }
}

export async function closeBloodLane(action: string, lane: string, sourceRoot = bloodRoot) {
  await lanes.get(JSON.stringify([sourceRoot, action, lane]))?.retire();
}

export async function drainBloodSessions() {
  await Promise.all(Array.from(lanes.values(), lane => lane.retire()));
}
