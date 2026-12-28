import { generationRules } from './GenerationRules';

const fields = { health: 0, watchdog: 1, backoff: 2, authorization: 3, suppression: 4, readiness: 5, post: 6 };
export function bridgeTime(field: keyof typeof fields, now = 0) {
  return generationRules().galleryBridgeTime(fields[field], now);
}
export function bridgePort(port: number, override: string | undefined) {
  return generationRules().galleryBridgePort(port, Number(override));
}

let pointer: number | undefined;
let bytes: Uint8Array | undefined;

// Only fixed local route names enter WASM. Keep every supplied path intact
// for the request-scoped authorizer, including repeated search roots.
export function bridgeProxyPlan(target: string, params: URLSearchParams) {
  const api = generationRules();
  const prefix = '/api/fs/';
  const suffix = target.slice(prefix.length);
  if (!target.startsWith(prefix) || !/^[a-z/-]{1,32}$/.test(suffix)) throw new Error('Invalid Gallery bridge endpoint');
  pointer ??= api.blood_alloc(32, 8);
  if (bytes?.buffer !== api.memory.buffer) bytes = new Uint8Array(api.memory.buffer, pointer, 32);
  for (let i = 0; i < suffix.length; i++) bytes[i] = suffix.charCodeAt(i);
  const snapshot = params.get('snapshot') || '';
  const plan = api.galleryProxyPlan(pointer, suffix.length,
    +(params.get('fast') === '1'), +(params.get('sortBy') === 'name'),
    snapshot.startsWith('fs:') ? 1 : snapshot.startsWith('bun:') ? 2 : 0);
  const combined = (a: string, b: string) => params.getAll(a).concat(params.getAll(b)).flatMap(value => value.split('|'));
  const paths = [
    () => [params.get('path') || ''],
    () => params.getAll('path'),
    () => combined('root', 'roots'),
    () => combined('folder', 'path'),
  ][plan & 3]();
  return { paths, timeout: plan >>> 4, plan };
}

// A pending probe belongs to one listener generation. Invalidating on Stop,
// adoption, spawn or exit prevents an old success from validating a new PID.
export class GalleryHealth {
  private cache?: { at: number; healthy: boolean };
  private pending?: Promise<boolean>;
  constructor(private readonly clock = Date.now) {}

  invalidate() {
    this.pending = undefined;
    this.cache = undefined;
  }

  read(probe: () => Promise<boolean>, allowCached = true): Promise<boolean> {
    const action = generationRules().galleryBridgeProbe(+allowCached, +!!this.cache,
      this.clock() - (this.cache?.at ?? 0), +!!this.pending);
    if (action === 1) return Promise.resolve(this.cache!.healthy);
    if (action === 2) return this.pending!;
    const request = Promise.resolve().then(probe).catch(() => false).then(healthy => {
      if (this.pending !== request) return false;
      this.pending = undefined;
      this.cache = { at: this.clock(), healthy };
      return healthy;
    });
    this.pending = request;
    return request;
  }
}

export function bridgeReady(payload: { ok?: unknown; tokenAccepted?: unknown; bridgeUrl?: unknown; rootDir?: unknown; publicDir?: unknown } | null,
  rootDir: string, publicDir: string, expectedUrl: string, normalize: (path: string) => string) {
  const check = (raw: unknown, expected: string) => {
    const path = String(raw || '').trim();
    return !path ? 0 : normalize(path) === normalize(expected) ? 1 : 2;
  };
  const decision = generationRules().galleryBridgeReady(+(payload?.ok === true), +(payload?.tokenAccepted === true),
    +(String(payload?.bridgeUrl || '').trim() === expectedUrl), check(payload?.rootDir, rootDir), check(payload?.publicDir, publicDir));
  return (['rejected', 'accepted', 'wrong-root'] as const)[decision];
}

export function bridgeStatus(desired: boolean, alive: boolean, healthy: boolean, started: number | null, now = Date.now()) {
  const state = generationRules().galleryBridgeStatus(+desired, +alive, +healthy, started === null ? Infinity : now - started);
  const modes = ['in-process-fallback', 'split-process-starting', 'split-process-unhealthy', 'split-process'] as const;
  const mode = modes[state & 3];
  return {
    mode, running: !!(state & 3), workspace: !!(state & 1), recover: !!(state & 4),
    uptime: !(state & 3) ? 0 : started ? Math.floor((now - started) / 1000) : 999,
  };
}

export function bridgeWatch(active: boolean, current: boolean, healthy?: boolean, running = false, failures = 0) {
  const action = generationRules().galleryBridgeWatch(+active, +current, +(healthy === undefined), +running, +!!healthy, failures);
  return (['ignore', 'probe', 'clear', 'count', 'recover'] as const)[action];
}
