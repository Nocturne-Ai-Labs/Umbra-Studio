import type { BigIntStats } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { generationRules } from './GenerationRules';

enum Evidence { Owner, Directory, Stable }
function matches(scope: Evidence, a: BigIntStats, b: BigIntStats | undefined) {
  if (!b) return false;
  const facts = +(a.ino !== 0n && a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs)
    | +(a.isFile() && b.isFile()) << 1 | +(a.isDirectory() && b.isDirectory()) << 2
    | +(a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs && a.mode === b.mode) << 3;
  return generationRules().lastFrameEvidence(scope, facts) === 1;
}

export interface LastFrameRequest {
  videoPath: string;
  comfyRoot: string;
  allowedRoots: string[];
  signal?: AbortSignal;
}
export interface LastFrameHost {
  scope(): unknown;
  authorize(path: string, roots: string[]): Promise<string | null>;
  inspect(path: string): Promise<BigIntStats | undefined>;
  mkdir(path: string): Promise<unknown>;
  staging(prefix: string): Promise<string>;
  remove(path: string): Promise<void>;
  clear(path: string): Promise<void>;
  link(from: string, to: string): Promise<void>;
  copyExclusive(from: string, to: string): Promise<void>;
  fast(input: string, output: string, root: string, signal: AbortSignal): Promise<unknown>;
  managed(input: string, output: string, cancel: string, root: string, signal: AbortSignal,
    check: () => Promise<void>, beforeSpawn: () => Promise<void>): Promise<void>;
  readHeader(path: string): Promise<{ header: Uint8Array; stat: BigIntStats }>;
  warn(error: unknown): void;
}

// Scratch holds a suffix, a bounded errno or a PNG header. No WASM view
// survives a host callback, allocation or await.
let pointer = 0;
function scratch() {
  const api = generationRules();
  pointer ||= api.blood_alloc(64, 16);
  if (!pointer) throw new Error('Last-frame rule memory unavailable.');
  return api;
}
function video(name: string, output: boolean) {
  const tail = name.slice(-5);
  const api = scratch();
  Buffer.from(api.memory.buffer, pointer, 32).write(tail, 'utf16le');
  return api.lastFrameFormat(pointer, tail.length, +output) === 1;
}
export function isLastFrameVideoOutput(output: Record<string, unknown>): boolean {
  const outputFile = output.type === 'output';
  return video(outputFile ? String(output.filename || output.fullpath || '') : '', outputFile);
}
function validHeader(header: Uint8Array) {
  const api = scratch();
  if (header.length > 24) return false;
  new Uint8Array(api.memory.buffer, pointer, header.length).set(header);
  return api.lastFrameReceipt(pointer, header.length) === 1;
}

enum Step { Fail, Fast, Managed, Link, Copy, Committed, Probe, Limit, BothFailed }
function next(cursor: number, success: boolean, error?: unknown) {
  const raw = (error as NodeJS.ErrnoException)?.code;
  const code = typeof raw === 'string' && raw.length <= 16 ? raw : '';
  const api = scratch();
  Buffer.from(api.memory.buffer, pointer, 32).write(code, 'utf16le');
  const state = api.lastFrameStep(pointer, code.length, cursor, +success, pointer + 32, 32);
  const step = (state & 255) as Step, length = state >>> 18;
  if (step === Step.Limit) throw new Error('Too many last-frame filename conflicts.');
  if (length > 32 || (!length && (step === Step.Probe || step === Step.Link || step === Step.Copy))) {
    throw new Error('Invalid last-frame filename plan.');
  }
  const suffix = Buffer.from(api.memory.buffer, pointer + 32, length).toString('ascii');
  return { cursor: state, step, suffix };
}
enum Check { Join, Leave, Subscriber, Publication }
enum Fact { Live = 1, Roots = 2, Scope = 4, Paths = 8, Source = 16, Folder = 32 }
const owner = (phase: Check, facts: number, size = 0) => generationRules().lastFrameOwner(phase, facts, size);
const unavailable = () => new Error('The video is outside the authorized output folders or is unavailable.');
const changed = () => new Error('The video or last-frame folder changed during export.');
const outside = () => new Error('The last-frame folder is outside the video output folder.');

interface Ticket {
  request: LastFrameRequest;
  input: string;
  video: string;
  directory: string;
  comfy: string;
  roots: string;
  scope: unknown;
  source: BigIntStats;
  folder: BigIntStats;
}
type Listener = { ticket: Ticket; reject(error: unknown): void; resolve(path: string): void };
type Flight = { key: Ticket; waiting: Set<Listener>; controller: AbortController };

function compatible(active: Flight, b: Ticket) {
  const a = active.key;
  const facts = (active.controller.signal.aborted ? 0 : Fact.Live)
    | (a.roots === b.roots ? Fact.Roots : 0)
    | (a.scope === b.scope ? Fact.Scope : 0)
    | (a.input === b.input && a.comfy === b.comfy && a.video === b.video && a.directory === b.directory ? Fact.Paths : 0)
    | (matches(Evidence.Stable, a.source, b.source) ? Fact.Source : 0)
    | (matches(Evidence.Directory, a.folder, b.folder) ? Fact.Folder : 0);
  return owner(Check.Join, facts, active.waiting.size) === 1;
}

function checkRequest(io: LastFrameHost, key: Ticket) {
  const req = key.request;
  req.signal?.throwIfAborted();
  const facts = Fact.Live
    | (JSON.stringify(req.allowedRoots) === key.roots ? Fact.Roots : 0)
    | (io.scope() === key.scope ? Fact.Scope : 0)
    | (req.videoPath === key.input && req.comfyRoot === key.comfy ? Fact.Paths : 0);
  if (owner(Check.Subscriber, facts) !== 1) throw unavailable();
}

async function admit(io: LastFrameHost, request: LastFrameRequest): Promise<Ticket> {
  const { videoPath: input, comfyRoot: comfy, signal } = request;
  signal?.throwIfAborted();
  // Remote Gallery policy distinguishes its original root array by identity.
  // Keep using it for every lookup, but snapshot the grant values for joins.
  const roots = JSON.stringify(request.allowedRoots), scope = io.scope();
  const path = await io.authorize(input, request.allowedRoots);
  if (!path) throw unavailable();
  const source = await io.inspect(path);
  if (!source?.isFile()) throw unavailable();
  if (!video(extname(path), true)) throw new Error('Last-frame export requires a supported local video file.');
  const parent = dirname(path), target = join(parent, 'Last Frames');
  const directory = await io.authorize(target, [parent]);
  if (!directory || await io.authorize(directory, request.allowedRoots) !== directory) throw outside();
  signal?.throwIfAborted();
  if (roots !== JSON.stringify(request.allowedRoots) || scope !== io.scope()) throw unavailable();
  await io.mkdir(directory);
  if (directory !== await io.authorize(target, [parent])) throw outside();
  const folder = await io.inspect(directory);
  if (!folder?.isDirectory()) throw outside();
  const ticket = { request, input, video: path, directory, comfy, roots, scope, source, folder };
  checkRequest(io, ticket);
  return ticket;
}

function requireWaiting(active: Flight, row: Listener, error: unknown) {
  if (active.waiting.has(row) && active.waiting.size === 1) throw error;
  row.reject(error);
}

// Check mutable request data again after the last filesystem await. An
// abort or grant change for one listener cannot invalidate another's job.
function live(io: LastFrameHost, active: Flight) {
  active.controller.signal.throwIfAborted();
  for (const row of active.waiting) {
    try { checkRequest(io, row.ticket); }
    catch (error) { requireWaiting(active, row, error); }
  }
  if (!active.waiting.size) throw unavailable();
}

async function guard(io: LastFrameHost, active: Flight) {
  const { key, waiting } = active;
  live(io, active);
  await Promise.all(Array.from(waiting, async row => {
    try {
      const { input, video, directory, request } = row.ticket;
      if (await io.authorize(input, request.allowedRoots) !== video
        || await io.authorize(directory, request.allowedRoots) !== directory) throw unavailable();
    } catch (error) { requireWaiting(active, row, error); }
  }));
  const parent = dirname(key.video);
  if (await io.authorize(join(parent, 'Last Frames'), [parent]) !== key.directory) throw outside();
  const [source, folder] = await Promise.all([io.inspect(key.video), io.inspect(key.directory)]);
  const facts = (matches(Evidence.Stable, key.source, source) ? Fact.Source : 0)
    | (matches(Evidence.Directory, key.folder, folder) ? Fact.Folder : 0);
  if (owner(Check.Publication, facts) !== 1) throw changed();
  live(io, active);
}

function briefError(error: unknown): string {
  const message = String((error as Error)?.message || error);
  const useful = message.match(/Bitstream not supported|No sequence header|Timed out[^\r\n]*|No last frame[^\r\n]*|[^\r\n]+$/i);
  return (useful?.[0] || message).slice(0, 500);
}

async function produce(io: LastFrameHost, active: Flight) {
  const { key, controller: { signal } } = active;
  const { video, directory, comfy } = key;
  await guard(io, active);
  // A private directory keeps both decoder names and the cancellation file
  // exclusive. Cleanup never recursively removes unexpected occupants.
  const stage = await io.staging(join(directory, '.last-frame-'));
  const identity = await io.inspect(stage);
  if (!identity?.isDirectory()) throw changed();
  const temporary = join(stage, '.frame.png'), cancel = join(stage, 'stop.cancel');
  const check = async () => {
    if (!matches(Evidence.Directory, key.folder, await io.inspect(directory))
      || !matches(Evidence.Directory, identity, await io.inspect(stage))) throw changed();
  };
  let staged: BigIntStats | undefined;
  let decoderStarted = false;
  const beforeDecode = async () => {
    await guard(io, active);
    await check();
    if (await io.authorize(temporary, [dirname(video)]) !== temporary || await io.inspect(temporary)) {
      throw new Error('The staging image left the authorized video folder.');
    }
    live(io, active);
    decoderStarted = true;
  };
  const verifyStage = async () => {
    await check();
    if (!matches(Evidence.Stable, staged!, await io.inspect(temporary))) throw changed();
  };
  const stem = basename(video, extname(video));
  let plan: ReturnType<typeof next> = { cursor: Step.Fast, step: Step.Fast, suffix: '' };
  let first: unknown;
  try {
    while (plan.step === Step.Fast || plan.step === Step.Managed) {
      const { step } = plan;
      if (step === Step.Fast) await beforeDecode();
      else live(io, active); // Managed discovery defers beforeDecode until just before spawn.
      let failure: unknown, success = false;
      try {
        if (step === Step.Fast) await io.fast(video, temporary, comfy, signal);
        else await io.managed(video, temporary, cancel, comfy, signal, check, beforeDecode);
        await check();
        const file = await io.inspect(temporary);
        if (!file?.isFile()) throw new Error('No last frame was decoded from the completed video.');
        staged = file;
        const read = await io.readHeader(temporary);
        if (!matches(Evidence.Stable, file, read.stat)) throw changed();
        if (!validHeader(read.header)) throw new Error('No last frame was decoded from the completed video.');
        success = true;
      } catch (error) { failure = error; }
      signal.throwIfAborted();
      plan = next(plan.cursor, success);
      if (plan.step === Step.BothFailed) {
        throw new Error(`Last-frame export failed. FFmpeg: ${briefError(first)}. Managed PyAV: ${briefError(failure)}.`);
      }
      if (plan.step === Step.Managed) {
        first = failure;
        if (staged) await verifyStage();
        else await check();
        await io.remove(temporary);
        staged = undefined;
        decoderStarted = false;
      }
    }
    while (plan.step === Step.Probe || plan.step === Step.Link || plan.step === Step.Copy) {
      const destination = join(directory, stem + plan.suffix);
      if (plan.step === Step.Probe) {
        live(io, active);
        await check();
        plan = next(plan.cursor, !(await io.inspect(destination)));
        continue;
      }
      await guard(io, active);
      await verifyStage();
      live(io, active);
      let failure: unknown, success = false;
      try {
        if (plan.step === Step.Link) await io.link(temporary, destination);
        else await io.copyExclusive(temporary, destination);
        success = true;
      } catch (error) { failure = error; }
      plan = next(plan.cursor, success, failure);
      if (plan.step === Step.Committed) return destination;
      if (plan.step === Step.Fail) throw failure;
    }
    throw new Error('Invalid last-frame export step.');
  } finally {
    // A successful hard link changes ctime. Compare identity only for
    // cleanup and leave any replacement image untouched.
    try {
      await check();
      const current = await io.inspect(temporary);
      if (decoderStarted && current && (!staged || matches(Evidence.Owner, staged, current))) await io.remove(temporary);
    } catch (error) { io.warn(error); }
    try { await check(); await io.remove(cancel); } catch (error) { io.warn(error); }
    try { await check(); await io.clear(stage); } catch (error) { io.warn(error); }
  }
}

export function createLastFrameExporter(io: LastFrameHost) {
  // Distinct files never scan or compare each other's tickets.
  const running = new Map<string, Set<Flight>>();
  async function run(active: Flight, group: Set<Flight>) {
    try {
      let destination: string;
      try {
        destination = await produce(io, active);
      } finally {
        group.delete(active);
        if (!group.size) running.delete(active.key.video);
      }
      // Include callers admitted while the exclusive link/copy was awaiting
      // completion. A revoked grant never receives another caller's path.
      await guard(io, active);
      for (const row of active.waiting) row.resolve(destination);
    } catch (error) {
      for (const row of active.waiting) row.reject(error);
    }
  }

  return async (request: LastFrameRequest): Promise<string> => {
    const key = await admit(io, request);
    checkRequest(io, key);
    const group = running.get(key.video) ?? new Set<Flight>();
    let active: Flight | undefined;
    for (const candidate of group) {
      if (compatible(candidate, key)) { active = candidate; break; }
    }
    const flight = active ?? { key, waiting: new Set<Listener>(), controller: new AbortController() };
    const { waiting, controller } = flight;
    const { signal } = request;
    return new Promise<string>((resolve, reject) => {
      function leave() {
        signal?.removeEventListener('abort', cancel);
        return waiting.delete(row);
      }
      const row: Listener = {
        ticket: key,
        resolve(path) { if (leave()) resolve(path); },
        reject(error) { if (leave()) reject(signal?.aborted ? signal.reason : error); },
      };
      function cancel() {
        if (!waiting.has(row)) return;
        if (owner(Check.Leave, 0, waiting.size) === 2) row.reject(signal!.reason);
        else controller.abort(signal!.reason); // Last caller waits for worker cleanup.
      }
      waiting.add(row);
      signal?.addEventListener('abort', cancel, { once: true });
      if (!active) {
        running.set(key.video, group);
        group.add(flight);
        void run(flight, group);
      }
    });
  };
}
