import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { bloodRoot } from './BloodSession';
import { generationRules } from './GenerationRules';

const HEADER = 16;
const PREFIX = 29; // Header plus the largest fixed payload.
const TIMEOUT = 60_000;
const WORDS = 42;
const HEADER_OFFSET = WORDS * 8;
const enum Mode { Apply, Union, Grain }
const enum Plan { Invalid, Packed, Pitched }
const enum State { Written = 1, Buffered = 2, Covered = 4, Last = 8 }
const enum Reply { Unexpected, Wait, Buffer, Invalid, Accepted, Covered, Empty }
const enum Field {
  Cursor = 12, Sequence, Request, Response, Capacity, Output, Planes,
  Target, Pitch, RowBytes, Rows, Prefix, Copies,
}
type Tile = {
  expected: number;
  received: number;
  parts: Buffer[];
  buffered?: Buffer;
  written: boolean;
  flags: number;
  result: Reply;
  resolve(): void;
  reject(error: Error): void;
};
type Region = {
  width: number;
  height: number;
  block: number;
  mask?: Buffer;
  // Only overlapping mosaic regions need the original crop separately.
  original?: Buffer;
  left?: number;
  top?: number;
  stride?: number;
};

// A single reusable control page, independent of image dimensions and the
// number of active workers. Only descriptor fields and fixed prefixes cross WASM.
// No view escapes a synchronous call or survives an await.
let control: number | undefined;
function page(rules: ReturnType<typeof generationRules>) {
  control ??= rules.blood_alloc(HEADER_OFFSET + HEADER * 2, 16);
  if (!control) throw new Error('Native pixel planning memory unavailable.');
  return control;
}

function bufferSize(value?: Buffer) {
  return value == null ? -1 : Buffer.isBuffer(value) ? value.length : NaN;
}

function rows(from: Buffer, start: number, pitch: number, to: Buffer, offset: number,
  step: number, width: number, height: number) {
  for (let row = 0; row < height; row++, start += pitch, offset += step) {
    if (from.copy(to, offset, start, start + width) !== width) throw new Error('Pixel buffer changed during transfer.');
  }
}

function unpack(tile: Tile, target: Buffer, plan: Float64Array) {
  if (target.length !== plan[Field.Output]) throw new Error('Pixel buffer changed during transfer.');
  if (tile.buffered) {
    rows(tile.buffered, HEADER, plan[Field.RowBytes], target, plan[Field.Target], plan[Field.Pitch],
      plan[Field.RowBytes], plan[Field.Rows]);
    return;
  }
  // A complete, validated contiguous reply needs no intermediate plane.
  // Header bytes may span multiple pipe fragments.
  let position = -HEADER;
  for (const part of tile.parts) {
    if (position + part.length > 0) {
      part.copy(target, plan[Field.Target] + Math.max(0, position), Math.max(0, -position));
    }
    position += part.length;
  }
}

// One isolated worker per image. Only complete block-aligned tiles cross
// the pipe. The image stays private to the caller until close() succeeds.
export class MediaPixels {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly closed: Promise<void>;
  private pending?: Tile;
  private failure?: Error;
  private closing = false;
  private active?: Promise<Buffer>;
  private stopping?: Promise<void>;
  private readonly headers = Buffer.alloc(HEADER * 2);
  private sequence = 0;
  private request = Buffer.alloc(0);
  private response = Buffer.alloc(0);

  constructor(signal?: AbortSignal) {
    signal?.throwIfAborted();
    const path = join(bloodRoot, 'native', 'bin', process.platform === 'win32' ? 'umbra-core.exe' : 'umbra-core');
    const child = this.child = spawn(path, ['media-pixels'], { cwd: bloodRoot, windowsHide: true, stdio: 'pipe' });
    const abort = () => this.fail(signal?.reason instanceof Error ? signal.reason : new Error('Media processing canceled.'));
    const failed = () => this.fail(new Error('The native pixel worker stopped unexpectedly.'));
    signal?.addEventListener('abort', abort, { once: true });
    child.on('error', failed);
    child.stdin.on('error', failed);
    child.stdout.on('error', failed);
    child.stderr.on('error', failed);
    child.stderr.resume();
    // Read concurrently with write(). Neither pipe has to fit one tile.
    child.stdout.on('data', (chunk: Buffer) => this.receive(chunk));
    this.closed = new Promise(resolve => child.once('close', code => {
      signal?.removeEventListener('abort', abort);
      if (code !== 0 || !this.closing || this.pending) failed();
      resolve();
    }));
  }

  private fail(error: Error) {
    if (this.failure) return;
    this.failure = error;
    this.pending?.reject(error);
    this.pending = undefined;
    if (this.child.pid && this.child.exitCode === null) this.child.kill('SIGKILL');
  }

  private receive(chunk: Buffer) {
    const tile = this.pending;
    if (!tile) return this.fail(new Error('Unexpected native pixel response.'));
    if (tile.received < HEADER) chunk.copy(this.headers, HEADER + tile.received, 0, HEADER - tile.received);
    if (tile.buffered) chunk.copy(tile.buffered, tile.received);
    else tile.parts.push(chunk);
    tile.received += chunk.length;
    this.complete(tile);
  }

  private buffer(size: number) {
    if (this.response.length < size) this.response = Buffer.allocUnsafe(size);
    return this.response.subarray(0, size);
  }

  private complete(tile: Tile) {
    if (this.pending !== tile) return;
    const rules = generationRules(), ptr = page(rules) + HEADER_OFFSET;
    new Uint8Array(rules.memory.buffer, ptr, this.headers.length).set(this.headers);
    const flags = tile.flags | (tile.written ? State.Written : 0) | (tile.buffered ? State.Buffered : 0);
    const action = rules.pixelExchange(tile.expected, tile.received, tile.parts.length, flags, ptr, this.headers.length);
    switch (action) {
      case Reply.Unexpected: return this.fail(new Error('Unexpected native pixel response.'));
      case Reply.Invalid: return this.fail(new Error('Invalid native pixel response.'));
      case Reply.Wait: return;
      case Reply.Buffer: {
        tile.buffered = this.buffer(tile.expected);
        let offset = 0;
        for (const part of tile.parts) offset += part.copy(tile.buffered, offset);
        tile.parts.length = 0;
        return;
      }
      case Reply.Accepted:
      case Reply.Covered:
      case Reply.Empty:
        this.pending = undefined;
        tile.result = action;
        tile.resolve();
        return;
      default: this.fail(new Error('Invalid native pixel exchange state.'));
    }
  }

  private async exchange(request: Buffer, expected: number, mode: Plan, flags: number) {
    request.copy(this.headers, 0, 0, HEADER);
    const timer = setTimeout(() => this.fail(new Error('Native pixel processing timed out.')), TIMEOUT);
    try {
      let tile!: Tile;
      await new Promise<void>((resolve, reject) => {
        tile = { expected, received: 0, parts: [], buffered: mode === Plan.Pitched ? this.buffer(expected) : undefined,
          written: false, flags, result: Reply.Wait, resolve, reject };
        this.pending = tile;
        this.child.stdin.write(request, error => {
          if (error) return this.fail(error);
          tile.written = true;
          this.complete(tile);
        });
      });
      return tile;
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error('Native pixel transfer failed.'));
      throw error;
    } finally { clearTimeout(timer); }
  }

  grain(width: number, height: number, spread: number, alpha: number,
    seed = Math.floor(Math.random() * 0x100000000)) {
    return this.run(Mode.Grain, { width, height, block: 0 }, undefined, spread, alpha, seed);
  }

  async apply(target: Buffer, region: Region) {
    await this.run(Mode.Apply, region, target);
  }

  async union(target: Buffer, region: Omit<Region, 'block' | 'original'> & { mask: Buffer }) {
    await this.run(Mode.Union, { ...region, block: 0 }, target);
  }

  // Reserve the entire operation, including the interval between validating
  // one reply and copying it. A second caller may never reuse those buffers.
  private async run(mode: Mode, region: Region, target?: Buffer, spread?: number, alpha?: number, seed?: number) {
    if (this.failure) throw this.failure;
    if (this.stopping || this.active) throw new Error('Pixel worker is closed or busy.');
    const { width, height, left = 0, top = 0, stride = width, block, mask, original } = region;
    const fields = new Float64Array(WORDS);
    fields.set([width, height, left, top, stride, block, bufferSize(target), bufferSize(mask), bufferSize(original),
      spread, alpha, seed].map(value => typeof value === 'number' ? value : NaN));
    const work = this.active = this.transfer(mode, fields, [target, mask, original]);
    try { return await work; }
    finally { this.active = undefined; }
  }

  private frame(mode: Mode, fields: Float64Array, planes: (Buffer | undefined)[]) {
    const rules = generationRules(), ptr = page(rules);
    const view = new Float64Array(rules.memory.buffer, ptr, WORDS);
    fields[Field.Sequence] = this.sequence;
    view.set(fields);
    const plan = rules.pixelPlan(mode, ptr, WORDS, ptr + HEADER_OFFSET, PREFIX);
    if (plan === Plan.Invalid) {
      throw new Error(mode === Mode.Grain ? 'Invalid thumbnail grain parameters.' : 'Invalid pixel region.');
    }
    fields.set(view);
    if (this.request.length < fields[Field.Capacity]) this.request = Buffer.allocUnsafe(fields[Field.Capacity]);
    const request = this.request.subarray(0, fields[Field.Request]);
    request.set(new Uint8Array(rules.memory.buffer, ptr + HEADER_OFFSET, fields[Field.Prefix]));
    this.sequence = fields[Field.Sequence];
    for (let i = 0; i < fields[Field.Planes]; i++) {
      const at = Field.Copies + i * 6;
      rows(planes[fields[at]]!, fields[at + 1], fields[at + 2], request,
        fields[at + 3], fields[at + 4], fields[at + 4], fields[at + 5]);
    }
    return { plan, request };
  }

  private async transfer(mode: Mode, fields: Float64Array, planes: (Buffer | undefined)[]) {
    let output = planes[0];
    let covered = false;
    for (;;) {
      if (this.failure) throw this.failure;
      const { plan, request } = this.frame(mode, fields, planes);
      output ??= Buffer.allocUnsafe(fields[Field.Output]);
      const last = fields[Field.Cursor] < 0;
      const flags = (covered ? State.Covered : 0) | (last ? State.Last : 0);
      const tile = await this.exchange(request, fields[Field.Response], plan, flags);
      if (this.failure) throw this.failure;
      unpack(tile, output, fields);
      if (tile.result === Reply.Empty) throw new Error('Censor segmentation returned an empty mask.');
      if (last) return output;
      covered = tile.result === Reply.Covered;
    }
  }

  close() {
    return this.stopping ??= this.drain();
  }

  private async drain() {
    // Finish the accepted operation before writing EOF. Every exchange
    // already has its own timeout and remains cancelable while draining.
    await this.active?.catch(() => {});
    this.closing = true;
    const timer = setTimeout(() => this.fail(new Error('Native pixel worker did not exit.')), TIMEOUT);
    try {
      this.child.stdin.end();
      await this.closed;
      if (this.failure) throw this.failure;
    } finally { clearTimeout(timer); }
  }
}
