import { generationRules } from './GenerationRules';
import { type toolDiscovery, type toolLaunch, toolOwners, toolStop } from './ToolProcess';
import { shutdownRoster, type ToolIdentity } from './ToolShutdown';

type Result = {
  success: boolean; error?: string; message?: string; running?: boolean; healthy?: boolean;
  ownership?: string; external?: boolean; pid?: number | null; port?: string | number;
  portPids?: number[]; stopped?: boolean;
};
type Ownership = {
  kind: 'owned' | 'external-compatible' | 'unknown-port' | 'stopped'; port: number; portOpen: boolean;
  portPids: number[]; trackedAlive: boolean; ownedPids: number[]; unknownPortPids: number[]; signaturePids: number[];
};
type Plan = 'launch' | 'node' | 'dependencies' | 'assets' | 'python' | 'canceled' | 'probe';
type StartHost = {
  current(): boolean;
  shutdown(): boolean;
  same(): boolean;
  owner(): Parameters<typeof toolLaunch>[1];
  clear(): void;
  tracked(): Promise<Result>;
  target(): boolean;
  port(): number;
  probe(): Promise<boolean>;
  detect(): Promise<Parameters<typeof toolLaunch>[1]>;
  prepare(): Promise<Plan>;
  verify(): Promise<ReturnType<typeof toolDiscovery>>;
  launch(): Result | Promise<Result>;
} & ({
  toolkit: false;
  session(): Promise<Result>;
  inventory(): Promise<void>;
  configure(): Promise<void | Result>;
  report(adopted: boolean): Ownership;
} | {
  toolkit: true;
  listener(): Promise<boolean>;
  version(): string | null | undefined;
});

const startSteps = [
  'inspect', 'session', 'tracked', 'clear', 'target', 'remote', 'detect', 'listener', 'existing', 'prepare',
  'inventory', 'verify', 'configure', 'confirm', 'launch', 'completed', 'connected', 'offline', 'missing',
  'available', 'occupied', 'node', 'dependencies', 'assets', 'python', 'canceled', 'changed', 'adopt', 'block', 'done',
] as const;
const plans = ['launch', 'node', 'dependencies', 'assets', 'python', 'canceled', 'probe'];
const discoveryResults = ['invalid', 'changed', 'adopt', 'block', 'launch'];
// Indexed by tool_control_finish. Keep rendering lazy so early failures
// never consult a target, interpreter, or ownership snapshot.
function controlText(id: number, toolkit: boolean, port?: number, version?: string | null) {
  const label = toolkit ? 'AI-Toolkit' : 'ComfyUI';
  const messages = [
    undefined,
    () => `Connected to the configured external ${label} server`,
    () => 'The configured external ComfyUI server is unavailable. Managed ComfyUI launch requires a loopback HTTP URL.',
    () => 'The configured AI-Toolkit URL is unavailable. Use a loopback URL to launch the installed toolkit on this host.',
    () => 'ComfyUI install is missing or incomplete. Run Reinstall ComfyUI to repair runtime and launch configuration.',
    () => 'AI-Toolkit is missing or incomplete. Install or repair it from Umbra Setup.',
    () => `An existing AI-Toolkit server is available on port ${port}`,
    () => `Port ${port} is in use by a server that could not be verified as AI-Toolkit.`,
    () => `AI-Toolkit requires Node.js 20 or newer. Detected: ${version || 'not installed'}.`,
    () => 'AI-Toolkit UI dependencies are not installed. Run Repair Install in Umbra Setup.',
    () => 'AI-Toolkit production assets are missing. Run Repair Install in Umbra Setup.',
    () => 'AI Toolkit Python is missing, outdated or unverified. Use Update Python 3.12 or Repair Install in Umbra Setup before launching.',
    () => `${label} launch was canceled.`,
    () => `${label} configuration changed during discovery. Retry the launch.`,
    () => 'Already running',
    () => `Port ${port} is already in use by an unknown process. Stop the stale server or change the ComfyUI port before launching.`,
    () => 'External ComfyUI is not managed by Umbra',
    () => `Port ${port} is owned by an unknown process. Umbra will not stop it automatically.`,
    () => 'External ComfyUI left running',
    () => 'External AI-Toolkit server left running',
    () => 'Configured port is in use by another server',
    () => 'AI-Toolkit is already stopped',
    () => 'AI-Toolkit is still running or changed during stop. Refresh its status.',
    () => 'Failed to fully stop ComfyUI',
    () => 'ComfyUI stopped',
    () => 'AI-Toolkit stopped',
    () => 'AI-Toolkit stopped, but its configured port is still in use.',
    () => `${label} changed during stop. Refresh its status.`,
  ];
  const render = messages[id];
  if (!render) throw new Error('Invalid tool control transition.');
  return render();
}

// Decode tool_control_result. The caller supplies only the observed values
// and message text. Omitted fields must stay absent on the wire.
function resultFor(stop: boolean, phase: number, toolkit: boolean, text: string, facts: {
  port?: number; owner?: Ownership; healthy?: boolean; stopped?: boolean;
  hadRunning?: boolean; idleText?: string; clear?: () => void;
} = {}): Result {
  const bits = generationRules().toolControlResult(+stop, phase, +toolkit,
    +!!(facts.owner?.portOpen ?? facts.healthy), +!!facts.hadRunning);
  const result: Result = { success: !!(bits & 1) };
  if (result.success) result.message = bits & 32768 ? facts.idleText! : text;
  else result.error = text;
  if (bits & 2) result.running = !!(bits & 4);
  if (bits & 8) result.healthy = !!(bits & 16);
  if (bits & 32) result.external = !!(bits & 64);
  if (bits & 128) result.port = facts.owner?.port ?? facts.port!;
  if (bits & 256) result.ownership = facts.owner!.kind;
  if (bits & 512) result.ownership = 'external-compatible';
  if (bits & 1024) result.ownership = 'stopped';
  if (bits & 2048) result.portPids = facts.owner!.portPids;
  if (bits & 4096) result.pid = null;
  if (bits & 8192) result.stopped = facts.stopped!;
  if (bits & 16384) facts.clear!();
  return result;
}

// All operations are selected by Blood. Sample the lifecycle generation,
// shutdown flag and exact child identity after each asynchronous effect.
// The launch callback starts synchronously, with no yield after admission.
export async function startTool(host: StartHost): Promise<Result> {
  const api = generationRules();
  const { toolkit } = host;
  const step = (phase: typeof startSteps[number], result = 0) =>
    startSteps[api.toolStartStep(startSteps.indexOf(phase), +toolkit, result, +host.current(), +host.shutdown(), +host.same())];
  const owner = host.owner();
  let next = step('inspect', +!!owner.official | (+!!owner.alive << 1) | (+!!owner.handle << 2));
  let completed: Result | undefined;
  for (;;) {
    switch (next) {
      case 'session':
        if (host.toolkit !== false) throw new Error('Unexpected AI-Toolkit session.');
        completed = await host.session();
        next = step('completed');
        break;
      case 'tracked':
        completed = await host.tracked();
        next = step(next, +completed.success);
        break;
      case 'clear': host.clear(); next = step(next); break;
      case 'target': next = step(next, +host.target()); break;
      case 'remote':
      case 'existing': next = step(next, +(await host.probe())); break;
      case 'detect': {
        const files = await host.detect();
        next = step(next, +!!files.installed | (+!!files.path << 1) | (+!!files.entry << 2));
        break;
      }
      case 'listener':
        if (!toolkit) throw new Error('Unexpected ComfyUI listener check.');
        next = step(next, +(await host.listener()));
        break;
      case 'prepare': next = step(next, plans.indexOf(await host.prepare())); break;
      case 'inventory':
        if (host.toolkit !== false) throw new Error('Unexpected Toolkit inventory.');
        await host.inventory();
        next = step(next);
        break;
      case 'verify':
      case 'confirm': next = step(next, discoveryResults.indexOf(await host.verify())); break;
      case 'configure': {
        if (host.toolkit !== false) throw new Error('Unexpected Toolkit configuration.');
        const issue = await host.configure();
        if (issue) completed = issue;
        next = step(next, +!!issue);
        break;
      }
      case 'launch': return host.launch();
      case 'done': return completed!;
      default: {
        const phase = startSteps.indexOf(next);
        const finish = api.toolControlFinish(0, phase, +toolkit);
        const input = finish >>> 5;
        let snapshot: Ownership | undefined;
        if (input === 3 || input === 4) {
          if (host.toolkit !== false) throw new Error('Unexpected Toolkit ownership check.');
          snapshot = host.report(input === 3);
        }
        const port = input === 1 ? host.port() : snapshot?.port;
        const version = input === 2 && toolkit ? host.version() : undefined;
        return resultFor(false, phase, toolkit, controlText(finish & 31, toolkit, port, version), { port, owner: snapshot });
      }
    }
  }
}

const events = { output: 0, error: 1, exit: 2 };
export function toolChildEvent(toolkit: boolean, event: keyof typeof events, same: boolean,
  stopping = false, code: number | null = null, signal: unknown = null) {
  return generationRules().toolChildEvent(+toolkit, events[event], +same, +stopping, +(code === 0), +(signal != null));
}

type Handle = { pid?: number };
type StopHost<H extends Handle> = {
  current(): boolean;
  child(): H | null;
  alive(child: H | null): boolean;
  local: boolean;
  port: number;
  probe(): Promise<boolean>;
  open(port: number, timeout: number): Promise<boolean>;
  terminate(child: H | null, current: () => boolean): Promise<boolean>;
  clear(): void;
  sleep(ms: number): Promise<unknown>;
  uptime(): number | null;
  log(event: string, detail: Record<string, unknown>): void;
} & ({ toolkit: true } | {
  toolkit: false;
  ownership(): Promise<Ownership>;
  invalidate(): void;
  identities(pids: number[]): Promise<Map<number, ToolIdentity>>;
  parents(): Promise<Map<number, number>>;
  family(pid: number | null, alive: boolean, pids: number[], parents: Map<number, number>): Promise<number[]>;
  signatures(): Promise<number[]>;
  remnants(before: Map<number, ToolIdentity>, pids: number[], current: () => boolean): Promise<boolean>;
  snapshot(pids: number[], details: Record<string, unknown>): void;
});

const stopSteps = [
  'target', 'remote', 'inventory', 'listener', 'probe', 'family', 'gate', 'terminate', 'signatures', 'remnants',
  'refresh', 'pause', 'settle', 'check', 'health', 'unmanaged', 'blocked', 'adopted', 'external', 'occupied',
  'idle', 'incomplete', 'remaining', 'completed', 'stopped', 'inUse', 'changed', 'held',
  'identities', 'parents', 'related', 'inventoryRead', 'unresolved', 'snapshot',
] as const;
const observation = { inventory: 0, settle: 3, listener: 4, release: 5, log: 6 };

export async function stopTool<H extends Handle>(host: StopHost<H>): Promise<Result> {
  const api = generationRules();
  const { toolkit, port, local } = host;
  const tracked = host.child(), trackedPid = tracked?.pid ?? null;
  const wasTracked = host.alive(tracked);
  const identity = () => {
    const current = host.current(), child = host.child();
    return { current, same: child === tracked, gone: child === null };
  };
  const valid = () => toolStop('recheck', identity()) === 'continue';
  const step = (phase: typeof stopSteps[number], result = 0) => {
    const { current, same, gone } = identity();
    return stopSteps[api.toolStopStep(stopSteps.indexOf(phase), +toolkit, result, +current, +same, +gone, +host.alive(tracked))];
  };
  const observe = (name: keyof typeof observation, first = 0, second = 0, count = 0) =>
    api.toolStopEvidence(observation[name], +toolkit, first, second, count);
  let before!: Ownership, after!: Ownership;
  let candidates: number[] = [], remaining: number[] = [];
  let identities!: Map<number, ToolIdentity>, related!: Set<number>;
  let parents = new Map<number, number>(), unresolved = false, inventory = 0;
  let healthy = false, open = false, hadRunning = false, stopped = true;
  let next = step('target', +local);
  for (;;) {
    switch (next) {
      case 'remote':
        if (host.toolkit === false) host.invalidate();
        host.clear();
        healthy = await host.probe();
        next = step(next);
        break;
      case 'inventory': {
        if (host.toolkit !== false) throw new Error('Unexpected Toolkit inventory.');
        before = await host.ownership();
        inventory = observe('inventory', +before.portOpen, +before.trackedAlive, before.ownedPids.length);
        next = step('inventoryRead', inventory >>> 1);
        break;
      }
      case 'unresolved':
        unresolved = await host.open(before.port, inventory >>> 1);
        next = step(next);
        break;
      case 'snapshot': {
        if (host.toolkit !== false) throw new Error('Unexpected Toolkit snapshot.');
        candidates = shutdownRoster(before.ownedPids, { phase: 'children', tracked: trackedPid });
        hadRunning = !!(inventory & 1);
        host.log('stop_requested', {
          trackedPid, port: before.port, ownership: before.kind, portPids: before.portPids,
          ownedPids: before.ownedPids, unknownPortPids: before.unknownPortPids, uptimeMs: host.uptime(),
        });
        host.snapshot(before.ownedPids, { port: before.port, trackedPid, ownership: before.kind });
        next = step('inventory', toolOwners.indexOf(before.kind) | (+before.trackedAlive << 3) | (+unresolved << 4));
        break;
      }
      case 'listener':
        open = await host.open(port, observe('listener', +local) >>> 1);
        next = step(next, +open);
        break;
      case 'probe':
      case 'health':
        healthy = await host.probe();
        next = step(next);
        break;
      case 'identities':
        if (host.toolkit !== false) throw new Error('Unexpected Toolkit identity lookup.');
        identities = await host.identities(candidates);
        next = step(next, candidates.length);
        break;
      case 'parents':
        if (host.toolkit !== false) throw new Error('Unexpected Toolkit parent lookup.');
        parents = await host.parents();
        next = step(next);
        break;
      case 'family': {
        if (host.toolkit !== false) throw new Error('Unexpected Toolkit family search.');
        const stable = shutdownRoster(candidates, { phase: 'stable', tracked: trackedPid, identities, parents });
        related = new Set(await host.family(trackedPid, host.alive(tracked), stable, parents));
        next = step(next);
        break;
      }
      case 'gate':
        next = step(next, +wasTracked | (+open << 1) | (+healthy << 2));
        break;
      case 'terminate':
        if (toolkit) host.log('stop_requested', { pid: trackedPid, port, uptimeMs: host.uptime() });
        stopped = await host.terminate(tracked, () => step('held') === 'terminate');
        next = step(next);
        break;
      case 'related': next = step(next, related.size); break;
      case 'signatures':
        if (host.toolkit !== false) throw new Error('Unexpected Toolkit signature search.');
        remaining = shutdownRoster(await host.signatures(), { phase: 'remnants', tracked: trackedPid, members: related });
        next = step(next, remaining.length);
        break;
      case 'remnants':
        if (host.toolkit !== false) throw new Error('Unexpected Toolkit family cleanup.');
        stopped = await host.remnants(identities, remaining, valid) && stopped;
        next = step(next);
        break;
      case 'settle':
      case 'pause': {
        const settle = observe('settle');
        if (settle & 1) host.clear();
        await host.sleep(settle >>> 1);
        next = step(next);
        break;
      }
      case 'refresh': {
        if (host.toolkit !== false) throw new Error('Unexpected Toolkit ownership check.');
        if (observe('release', +host.alive(tracked))) host.clear();
        host.invalidate();
        after = await host.ownership();
        const signatures = new Set(after.signaturePids);
        const survivors = shutdownRoster(candidates, { phase: 'survivors', tracked: trackedPid, members: signatures });
        next = step(next, toolOwners.indexOf(after.kind) | (+!!survivors.length << 3));
        break;
      }
      case 'check': {
        const timeout = observe('listener', +local) >>> 1;
        open = timeout ? await host.open(port, timeout) : await host.probe();
        next = step(next, +open);
        const event = observe('log', stopSteps.indexOf(next), +open);
        if (event) host.log(event === 2 ? 'stop_incomplete' : 'stop_completed', {
          pid: trackedPid, port, stopped, stillOpen: open,
        });
        break;
      }
      default: {
        const phase = stopSteps.indexOf(next);
        const finish = api.toolControlFinish(1, phase, +toolkit);
        const input = finish >>> 5;
        const owner = input === 5 ? before : input >= 6 ? after : undefined;
        if (input >= 6) host.log(input === 7 ? 'stop_incomplete' : 'stop_completed', {
          trackedPid, port: after.port, before: before.kind, after: after.kind, hadRunning, stopped,
          portOpen: after.portOpen, portPids: after.portPids, ownedPids: after.ownedPids,
        });
        return resultFor(true, phase, toolkit, controlText(finish & 31, toolkit, owner?.port ?? port), {
          port, owner, healthy, stopped, hadRunning, idleText: 'ComfyUI already stopped', clear: () => host.clear(),
        });
      }
    }
  }
}
