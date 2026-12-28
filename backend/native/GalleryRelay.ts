import { generationRules } from './GenerationRules';
import { bridgeTime } from './GallerySupervisor';

const prefix = '/api/gallery-bridge/fs/';
const routes = [
  undefined, 'changes', 'tree', 'list', 'summary', 'search', 'metadataSearch', 'thumbnail', 'image',
  'metadata', undefined, 'preview', 'delete', undefined, 'add', 'set', 'suggestions', 'tags', 'remove',
] as const;
let pointer: number | undefined;

export function galleryRelayRoute(path: string, method: string) {
  if (!path.startsWith(prefix)) return;
  const name = path.slice(prefix.length);
  if (!/^[a-z/-]{1,32}$/.test(name)) return;
  const api = generationRules();
  pointer ??= api.blood_alloc(32, 8);
  const bytes = new Uint8Array(api.memory.buffer, pointer, name.length);
  for (let i = 0; i < name.length; i++) bytes[i] = name.charCodeAt(i);
  const route = routes[api.galleryRelayRoute(pointer, name.length, method === 'GET' ? 1 : method === 'POST' ? 2 : 0)];
  if (route) return { route, target: '/api/fs/' + name };
}

export function galleryWatchAllowed(paths: string[]) {
  const rules = generationRules();
  return rules.galleryTreeRequest(1, paths.length, 0, 0) === 200
    && rules.galleryTreeRequest(1, paths.length, +paths.some(path => !path.trim()), 0) === 200;
}

export function galleryRelayHeaders(request: Request, token: string, delegate: (headers: Headers, token: string) => void) {
  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('origin');
  headers.delete('referer');
  headers.set('X-Umbra-Gallery-Bridge-Token', token);
  delegate(headers, token);
  return headers;
}

// Preserve ETags and explicit media cache directives. In particular, do not
// let a cacheable-by-default 404 outlive a transient fallback.
export function galleryRelayCache(response: Response, transient = false) {
  if (generationRules().galleryRelayCache(1, +response.headers.has('cache-control'), +transient, response.status)) {
    response.headers.set('Cache-Control', 'no-store');
  }
  return response;
}

export function galleryRelayShouldLog(elapsed: number) {
  return !!generationRules().galleryRelayCache(2, 0, 0, elapsed);
}

export class GalleryRelayAuthorization<T> {
  private cache?: { key: string; until: number; request: Promise<T> };

  async read(roots: string[], scoped: boolean, create: (roots: string[]) => Promise<T>, now = Date.now()) {
    const key = scoped ? '' : roots.join('\0');
    const cache = this.cache;
    const action = generationRules().galleryRelayCache(0, +(cache?.key === key), +scoped, (cache?.until ?? 0) - now);
    if (action === 2) return create(roots);
    if (action === 1) return cache!.request;
    const entry = { key, until: bridgeTime('authorization', now), request: create(roots) };
    this.cache = entry;
    try { return await entry.request; }
    catch (error) {
      if (this.cache === entry) this.cache = undefined;
      throw error;
    }
  }
}

export class GalleryRelaySamples<T> {
  private issued = 0;
  private committed = 0;

  constructor(private readonly capture: () => T, private readonly current: (stamp: T) => boolean) {}

  begin() { return { stamp: this.capture(), id: ++this.issued }; }

  commit(sample: { stamp: T; id: number }) {
    const decision = generationRules().galleryRelaySample(1, +this.current(sample.stamp), 0, sample.id, this.committed);
    if (decision) this.committed = sample.id;
    return !!decision;
  }

  async probe(read: () => Promise<boolean>) {
    for (let retry = true; ; retry = false) {
      const stamp = this.capture();
      const healthy = await read();
      const decision = generationRules().galleryRelaySample(0, +this.current(stamp), +retry, 0, 0);
      if (decision === 2) continue;
      return { stamp, healthy: decision === 1 && healthy };
    }
  }
}

type State = { epoch: number; shutdown: boolean };
type Host<T> = {
  state(): T;
  current(stamp: T): boolean;
  running(): boolean;
  suppressed(): boolean;
  healthy(fresh: boolean): Promise<boolean>;
  start(): Promise<{ stamp: T; accepted: boolean }>;
  recover(): void;
  now(): number;
};

const actions = [
  'forward', 'cancel', 'snapshot-pinned', 'start', 'expired', 'bridge-stopped', 'bridge-backoff',
  'timeout', 'reject', 'reset', 'watch', 'bridge-error', 'probe', 'unavailable', 'recover',
] as const;
type Result = { action: typeof actions[number]; upstream?: Response; error?: any };

// A cancelled request may leave a shared health/start operation running for
// other callers. Detach its own waiter without waiting for child readiness.
function wait<T>(pending: Promise<T>, signal: AbortSignal): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const cancel = () => resolve(undefined);
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
    pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

function discard(response: Response) {
  void response.body?.cancel().catch(() => undefined);
}

// Every continuation takes a fresh lifecycle snapshot before doing I/O.
// The token and original query never cross the native boundary.
export class GalleryRelay<T extends State> {
  private until = 0;
  private failed = 0;
  constructor(private readonly io: Host<T>) {}

  get failures() { return this.failed; }
  reset() { this.failed = this.until = 0; }

  async request(epoch: number, signal: AbortSignal, plan: number | null, send: () => Promise<Response>,
    timedOut?: () => boolean): Promise<Result> {
    const io = this.io;
    const post = plan === null;
    let stamp = io.state();
    const next = (stage: number, result = 0) => {
      const state = io.state();
      const code = generationRules().galleryRelayStep(stage, plan ?? 0, +post, +signal.aborted,
        +(state.shutdown || epoch !== state.epoch), +io.current(stamp),
        +(stage === 0 || stage === 5 ? io.running() : false), +io.suppressed(), this.until - io.now(), result, this.failed);
      return { action: actions[code & 15], record: !!(code & 16), recover: !!(code & 32) };
    };
    let step = next(0);
    if (step.action === 'probe') step = next(1, +(await wait(io.healthy(true), signal) ?? false));
    if (step.action === 'start') {
      const started = await wait(io.start().catch(() => undefined), signal);
      if (started) stamp = started.stamp;
      step = next(2, +!!started?.accepted);
    }
    let error: any;
    if (step.action === 'forward') {
      // Never retry or obscure the result of a submitted destructive POST.
      if (post) return { action: 'forward', upstream: await send() };
      try {
        const upstream = await send();
        step = next(3, upstream.status);
        if (step.action === 'reset') this.reset();
        if (step.action === 'reset' || step.action === 'forward') return { action: 'forward', upstream };
        discard(upstream);
        if (step.action === 'reject') throw new Error('Gallery service returned ' + upstream.status);
      } catch (cause: any) {
        error = cause;
        step = next(4, +(cause?.name === 'TimeoutError' || !!timedOut?.()));
      }
    }
    if (step.record) {
      this.failed++;
      this.until = bridgeTime('backoff', io.now());
      if (step.recover && !io.running()) {
        // Do not queue a second health round-trip ahead of local fallback.
        void io.healthy(false).then(healthy => {
          if (next(5, +healthy).action === 'recover') io.recover();
        }).catch(() => undefined);
      }
    }
    return { action: step.action, error };
  }
}
