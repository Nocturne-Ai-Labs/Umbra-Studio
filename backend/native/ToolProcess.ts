import { generationRules } from './GenerationRules';

const owners = ['none', 'stopped', 'owned', 'external-compatible', 'unknown-port'] as const;
export { owners as toolOwners };
type Owner = typeof owners[number];
type Handle = { pid?: number };
type Ownership = {
  port: number; trackedPid: number | null; trackedAlive: boolean; portOpen: boolean;
  kind: Owner; portPids: number[]; signaturePids: number[];
};

const admission = { start: 0, stop: 1, auto: 2, setting: 3 };
export function toolAdmission(op: keyof typeof admission, facts: {
  starting?: boolean; stopping?: boolean; attempted?: boolean; enabled?: unknown; host?: boolean; changed?: boolean;
}) {
  const enabled = facts.enabled === true ? 1 : facts.enabled === false ? 0 : 2;
  const code = generationRules().toolAdmission(admission[op], +!!facts.starting, +!!facts.stopping, +!!facts.attempted,
    enabled, +!!facts.host, +!!facts.changed);
  return (['skip', 'busy', 'join-start', 'start', 'join-stop', 'stop', 'invalid', 'host-only'] as const)[code];
}

const launch = { owner: 0, target: 1, files: 2, listener: 3, health: 4, spawn: 5 };
export function toolLaunch(phase: keyof typeof launch, facts: {
  official?: boolean; alive?: boolean; handle?: boolean; local?: boolean; installed?: boolean; path?: boolean;
  entry?: boolean; open?: boolean; healthy?: boolean; current?: boolean; shutdown?: boolean;
}) {
  const code = generationRules().toolLaunch(launch[phase], +!!facts.official, +!!facts.alive, +!!facts.handle,
    +!!facts.local, +!!facts.installed, +!!facts.path, +!!facts.entry, +!!facts.open, +!!facts.healthy,
    +!!facts.current, +!!facts.shutdown);
  return (['invalid', 'session', 'tracked', 'clear', 'continue', 'probe', 'missing', 'connected',
    'occupied', 'offline', 'canceled'] as const)[code];
}

type Discovery = {
  pending: boolean; target: boolean; port: boolean; address: boolean; path: boolean; interpreter: boolean;
} & ({ toolkit: true } | {
  toolkit: false; script: boolean; ready: boolean; vram: boolean; attention: boolean; owner: Owner; unresolved: boolean;
});
export function toolDiscovery(facts: Discovery) {
  const comfy = facts.toolkit === false ? facts : undefined;
  const code = generationRules().toolDiscovery(+facts.toolkit, +facts.pending, +facts.target, +facts.port, +facts.address,
    +facts.path, +facts.interpreter, +!!comfy?.script, +!!comfy?.ready, +!!comfy?.vram, +!!comfy?.attention,
    owners.indexOf(comfy?.owner ?? 'none'), +!!comfy?.unresolved);
  return (['invalid', 'changed', 'adopt', 'block', 'launch'] as const)[code];
}

export function toolActive(current: boolean, same: boolean, alive: boolean, stopping: boolean) {
  return generationRules().toolReadiness(+current, +same, +alive, +stopping, 0, 0, -1) === 0;
}
export function toolReadiness(active: boolean, healthy: boolean, failed: boolean, elapsed: number) {
  const code = generationRules().toolReadiness(+active, 1, 1, 0, +healthy, +failed, elapsed);
  return (['poll', 'stopped', 'ready', 'failure', 'timeout'] as const)[code];
}

// A status poll can share a guarded result. Lifecycle requests always make
// their own observations. Cache keys include the handle itself, not just
// its numeric PID. Even joiners must observe post-probe identity validation.
export class ToolOwnershipCache<H extends Handle, S extends Ownership> {
  private cache?: { at: number; tracked: H | null; snapshot: S };
  private pending?: { port: number; tracked: H | null; task: Promise<S> };
  constructor(
    private readonly endpoint: () => number,
    private readonly handle: () => H | null,
    private readonly live: (tracked: H | null) => boolean,
    private readonly sample: (port: number, tracked: H | null) => Promise<S>,
    private readonly clock = Date.now,
  ) {}
  invalidate() { this.cache = undefined; this.pending = undefined; }
  age() { return this.cache ? Math.max(0, this.clock() - this.cache.at) : 0; }

  async read(force = false): Promise<S> {
    const port = this.endpoint(), tracked = this.handle();
    const { cache, pending } = this;
    const cached = cache?.snapshot;
    const api = generationRules();
    const choice = api.toolOwnership(0, +force, +(cached?.port === port), +(cache?.tracked === tracked),
      +(cached?.trackedPid === (tracked?.pid ?? null)), +!!(!force && cached && cached.trackedAlive === this.live(tracked)),
      cache ? this.clock() - cache.at : -1, +(pending?.port === port && pending.tracked === tracked), 0, 0);
    if (choice === 1) return cached!;
    if (choice === 2) return pending!.task;
    const task = this.sample(port, tracked).then(snapshot => {
      if (!api.toolOwnership(1, 0, +(port === this.endpoint()), +(tracked === this.handle()),
        +(snapshot.trackedPid === (tracked?.pid ?? null)), +(snapshot.trackedAlive === this.live(tracked)), 0, 0, 0, 0)) {
        throw new Error('ComfyUI changed while checking process ownership. Refresh its status.');
      }
      if (this.pending?.task === task) this.cache = { at: this.clock(), tracked, snapshot };
      return snapshot;
    });
    this.pending = { port, tracked, task };
    try { return await task; }
    finally { if (this.pending?.task === task) this.pending = undefined; }
  }
}

// No authentication material crosses this boundary. A port is eligible only
// when every listener belongs to the original child or its verified family.
export async function ownedToolkitListener<H extends Handle>(port: number, probes: {
  tracked: () => H | null;
  launchedPort: () => number | null;
  live: (tracked: H | null) => boolean;
  listeners: (port: number) => Promise<number[]>;
  parents: () => Promise<Map<number, number>>;
  family: (pid: number, alive: boolean, listeners: number[], parents: Map<number, number>) => Promise<number[]>;
}) {
  const tracked = probes.tracked();
  const pid = tracked?.pid;
  const eligible = (phase: number, count = 0, family = false) =>
    generationRules().toolOwnership(phase, 0, +(probes.launchedPort() === port), +(tracked === probes.tracked()),
      +(tracked?.pid === pid), +probes.live(tracked), 0, 0, count, +family) === 1;
  if (!pid || !eligible(2)) return false;
  const [listeners, parents] = await Promise.all([probes.listeners(port), probes.parents()]);
  if (!eligible(3, listeners.length)) return false;
  const family = new Set(await probes.family(pid, true, listeners, parents));
  return eligible(4, listeners.length, listeners.every(candidate => family.has(candidate)));
}

const stop = { target: 0, ownership: 1, recheck: 2, result: 3, toolkit: 4, settled: 5 };
export function toolStop(phase: keyof typeof stop, facts: {
  local?: boolean; tracked?: boolean; owner?: Owner; open?: boolean; healthy?: boolean;
  current?: boolean; same?: boolean; gone?: boolean; remaining?: boolean;
}) {
  const code = generationRules().toolStop(stop[phase], +!!facts.local, +!!facts.tracked, owners.indexOf(facts.owner ?? 'none'),
    +!!facts.open, +!!facts.healthy, +!!facts.current, +!!facts.same, +!!facts.gone, +!!facts.remaining);
  return (['invalid', 'probe', 'continue', 'blocked', 'external', 'incomplete', 'stopped', 'changed',
    'occupied', 'idle'] as const)[code];
}

const modes = { managed: 0, external: 1, toolkit: 2 };
export async function inspectToolStatus(options: {
  mode: keyof typeof modes; local: boolean; running: boolean; pid: number | null; port: number; start: number | null;
  reachable: () => Promise<boolean>; health: () => Promise<boolean>; ownership: () => Promise<Ownership>;
  age: () => number; clock?: () => number;
}) {
  const { local, running, pid, port, start } = options;
  const mode = modes[options.mode];
  const api = generationRules();
  const reachable = local && await options.reachable();
  let snapshot: Ownership | undefined;
  let healthy = false;
  const status = (phase: number) => api.toolStatus(phase, mode, +local, +running, +reachable,
    +!!snapshot?.portOpen, +healthy, owners.indexOf(snapshot?.kind ?? 'none'), +!!snapshot?.trackedAlive);
  let next = status(0);
  if (next === 1) {
    return { running: false, healthy: false, port, pid: null, uptime: 0, ownership: 'stopped' as const,
      ownerPid: null, trackedPid: null, signaturePids: [], portPids: [], ownershipAgeMs: 0 };
  }
  if (next === 2) {
    snapshot = await options.ownership();
    next = status(1);
  }
  if (next === 3) healthy = await options.health();
  const flags = status(2);
  const trackedPid = snapshot ? snapshot.trackedPid : pid;
  return {
    running: !!(flags & 1), healthy: !!(flags & 2), port, pid,
    uptime: api.toolUptime(mode, +running, +(reachable || !!snapshot?.portOpen), +healthy, start || 0, (options.clock ?? Date.now)()),
    ownership: owners[(flags >> 2) & 7],
    ownerPid: flags & 32 ? trackedPid : flags & 64 ? snapshot?.portPids[0] ?? null : null,
    trackedPid, signaturePids: snapshot?.signaturePids ?? [], portPids: snapshot?.portPids ?? [],
    ...(snapshot ? { ownershipAgeMs: options.age() } : {}),
  };
}
