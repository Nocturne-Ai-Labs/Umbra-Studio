import { newRulesInstance } from './EmbeddedRules';
import { dirname, resolve, sep } from 'node:path';
import { isUmbraUpdaterWorkspace } from '../shared/umbraUpdaterWorkspace';
import { requireUpdateRules } from './UpdateRulesMacro' with { type: 'macro' };
import type { UmbraWindowsLauncherFlavor } from '../shared/portableLauncher';

type UpdateRules = import('../setup/ProvisionSwap').TransferRules & {
  launchOptions(ptr: number, count: number, web: number, inline: number, prior: number): number;
  launchPath(stage: number, index: number, compiled: number, source: number, cli: number, env: number): number;
  launchPoll(stage: number, elapsed: number, limit: number, settled: number): number;
  launchAdoption(stage: number, a: number, b: number, c: number, d: number): number;
  launchProcess(stage: number, pid: number, self: number, a: number, b: number): number;
  updateOption(ptr: number, length: number, tab: number): number;
  updateLaunch(kind: number, value: number): number;
  updateSourceProbe(phase: number, facts: number, elapsed: number): number;
  updateSession(stage: number, a: number, b: number, c: number, d: number, pid: number, port: number): number;
  updateReadiness(elapsed: number, limit: number, error: number, exited: number, ready: number, polled: number): number;
  updateCheckpoint(kind: number, a: number, b: number, c: number, x: number, y: number, z: number): number;
  updateInterval(kind: number, configured: number): number;
  updateStopped(phase: number, alive: number, expired: number): number;
  updateTransaction(done: number, failed: number, swapped: number, keep: number): number;
  updateRequest(schema: number, request: number, parent: number, owned: number, inside: number): number;
  updateControl(kind: number, busy: number, launch: number, setup: number, valid: number, newer: number, reopen: number): number;
  updateRetry(attempt: number, owner: number, result: number): number;
  workerObservation(op: number, a: number, b: number, c: number, d: number, e: number, requested: number, earliest: number): number;
  workerArchive(inside: number, directory: number, elapsed: number, windows: number, mode: number): number;
  workerAdvance(done: number, health: number, graceful: number, identities: number, closed: number): number;
  memory: WebAssembly.Memory;
  blood_alloc(bytes: number, alignment: number): number;
  updateEntry(ptr: number, length: number, windows: number, count: number, bytes: number, kind: number): number;
  updateInventory(flavor: number): number;
  updateVersion(ptr: number, length: number, split: number): number;
  updateProtected(ptr: number, length: number): number;
  updatePreserve(source: number, redirected: number, destination: number, restoring: number): number;
  updateRecovery(legacy: number, source: number, destination: number): number;
  updateNodeResult(installed: number, available: number, finished: number, success: number, confirmed: number): number;
};

// The worker runs from a temporary session while the installed application
// (including the original core) may be moved into or back out of a backup.
const rules = newRulesInstance<UpdateRules>(requireUpdateRules());
for (const name of ['provisionSwap', 'provisionPath', 'provisionJournal', 'workerObservation', 'workerArchive', 'workerAdvance',
  'launchOptions', 'launchPath', 'launchPoll', 'launchAdoption', 'launchProcess',
  'updateOption', 'updateLaunch', 'updateSourceProbe', 'updateSession', 'updateReadiness', 'updateCheckpoint', 'updateInterval',
  'updateStopped', 'updateTransaction', 'updateRequest', 'updateControl', 'updateRetry'] as const) {
  if (typeof rules[name] !== 'function') throw new Error('Missing update policy. Rebuild the Blood runtime before packaging.');
}

export const updateSourceProbe = rules.updateSourceProbe;

export const updateTransfer = {
  provisionSwap: rules.provisionSwap, provisionPath: rules.provisionPath, provisionJournal: rules.provisionJournal,
};

// A ZIP name occupies at most 65,535 encoded bytes. Reuse a single scratch
// region and keep all filesystem paths, side effects and handles in the host.
const scratch = rules.blood_alloc(131072, 8);
let units = new Uint16Array(rules.memory.buffer, scratch, 65536);
function encode(value: string) {
  if (value.length > units.length) {
    const capacity = Math.max(units.length * 2, value.length);
    const ptr = rules.blood_alloc(capacity * 2, 8);
    units = new Uint16Array(rules.memory.buffer, ptr, capacity);
  }
  for (let i = 0; i < value.length; i++) units[i] = value.charCodeAt(i);
  return units.byteOffset;
}

export function checkedUpdateEntry(value: string, windows: boolean, count: number, bytes: number, kind: number) {
  const code = rules.updateEntry(encode(value), value.length, +windows, count, bytes, kind);
  if (code === 1) throw new Error('Release archive exceeds the supported extraction size.');
  if (code === 2) throw new Error(`Release archive contains a non-regular entry: ${value}`);
  if (code < 3) throw new Error(`Release archive contains an unsafe path: ${value}`);
  return value.slice(code - 3).replaceAll('\\', '/');
}

// The inventory indices are shared with updateInventory in update_policy.blood.
// The result can select only these known launchers and runtime assets.
const candidates = [
  ...['package.json', 'UmbraServer.js', 'launcher/UmbraUpdateWorker.js', 'launcher/UmbraUpdaterBootstrap.js',
    'setup/UmbraSetupApp.js', 'setup/index.html', 'setup/models.js', 'setup/onboarding.js',
    'updater/update-panel.html', 'updater/update-panel.css', 'updater/update-panel.js',
    'updater/update-panel.bundle.js', 'updater/UmbraRelaunchWorker.js'].map(file => 'resources/app/' + file),
  'UmbraStudio.exe', 'UmbraStudio.bat', 'start-umbra.sh', 'UmbraSetup.bat', 'umbra-setup.sh',
];
export function requiredUpdateFiles(windows: boolean, launcher?: UmbraWindowsLauncherFlavor) {
  const mask = rules.updateInventory(!windows ? 3 : launcher === 'exe' ? 1 : launcher === 'bat' ? 2 : 0);
  if (!mask) throw new Error('The installed Umbra Studio launcher is missing. Re-extract the matching Windows package before updating.');
  return candidates.filter((_, i) => mask & (1 << i));
}

export function requireUpdateVersion(raw: unknown, target: string) {
  const payload = String(raw || '').trim();
  const code = rules.updateVersion(encode(payload + target), payload.length + target.length, payload.length);
  if (!(code & 1)) {
    const actual = payload.slice(code >> 1);
    throw new Error(`Release version mismatch: expected ${target}, found ${actual || 'unknown'}.`);
  }
}

export function protectedUpdateEntry(name: string) {
  const key = name.trim().toLowerCase();
  return !!rules.updateProtected(encode(key), key.length);
}

export function transferPersistentRuntime(name: string, source: boolean, redirected: boolean, destination: boolean, restoring: boolean) {
  switch (rules.updatePreserve(+source, +redirected, +destination, +restoring)) {
    case 0: return false;
    case 1: return true;
    case 2: throw new Error('Python runtime preservation refuses redirected paths.');
    default: throw new Error(`Release package conflicts with preserved Python runtime: ${name}`);
  }
}

export function shouldRecoverUpdate(legacy: 'User' | 'Tools' | null, source: boolean, destination: boolean) {
  switch (rules.updateRecovery(+!!legacy, +source, +destination)) {
    case 0: return false;
    case 1: return true;
    case 2: throw new Error('The original application root and its backup are both missing.');
    default: throw new Error(`Refusing to overwrite the live ${legacy} directory while recovering an older update transaction.`);
  }
}

type MaintenanceResult = { status: 'skipped' | 'warning' | 'updated'; warning: string };
// null means the fixed host-side recipe is needed.
export function updateNodeMaintenance(installed: boolean, available: boolean,
  result?: { status: number | null; output: string }): MaintenanceResult | null {
  const output = result?.output || '';
  switch (rules.updateNodeResult(+installed, +available, +!!result, +(result?.status === 0), +output.includes('UMBRA_VERIFY_OK|setup-tools'))) {
    case 0: return { status: 'skipped', warning: '' };
    case 1: return { status: 'warning', warning: 'Umbra Nodes could not be checked because its setup runtime is missing.' };
    case 2: return null;
    case 3: return { status: 'updated', warning: '' };
    default: return { status: 'warning', warning: output || 'Umbra Nodes could not be updated. Use ComfyUI custom-node setup after Umbra restarts.' };
  }
}

export function freshShutdownMarker(requested: number | undefined, earliest: number, matches?: () => boolean) {
  const status = rules.workerObservation(0, +Number.isFinite(requested), +Number.isFinite(earliest), 0, 0, 0,
    requested ?? 0, earliest);
  // Polling checks time only. Adoption also verifies the marker against
  // the process, after the timestamp check and before any PID lookup.
  return status === 1 && (!matches || matches());
}

export function checkShutdownServer(known: boolean, attributed: boolean, alive: boolean) {
  if (rules.workerObservation(1, +known, +attributed, +alive, 0, 0, 0, 0) !== 1) {
    throw new Error('The shutdown server identity could not be verified for this installation. No application files were replaced.');
  }
}

export function adoptShutdownIdentity(pid: number, missing: boolean, alive: boolean, saved: boolean, owned: boolean, child: boolean) {
  const code = rules.workerObservation(2, +missing, +alive, +saved, +owned, +child, 0, 0);
  if (code === 0) return false;
  if (code === 2) throw new Error(`Process ${pid} identity could not be verified. No application files were replaced.`);
  if (code !== 1) throw new Error(`Process ${pid} ownership could not be verified. No application files were replaced.`);
  return true;
}

type Identity = { pid: number; parentPid: number; started: string; commandLine: string };
type ShutdownMarker = {
  serverPid: number; managedProcessPids: number[]; launcherPid?: number;
  requestedAtMs: number; processIdentities?: Identity[];
};
type ProcessEvidence = {
  self: number; fresh(): boolean;
  read(pid: number): Identity | null; alive(pid: number): boolean;
  owned(identity: Identity): boolean; matches(identity: Identity): boolean;
};

function checkPid(pid: number, self: number, required: boolean) {
  const action = rules.launchProcess(0, pid, self, 0, 0);
  if (action === 4 && required) throw new Error('The updater cannot stop its own process. No application files were replaced.');
  if (action === 3) throw new Error('Invalid shutdown process identity. No application files were replaced.');
  return action === 1;
}

// An offline worker has no authority to stop a PID from the session.
// Read the marker once, use its first consistent identity per PID, and
// reuse the actual observation that passed the installation check.
export function shutdownEvidence(marker: ShutdownMarker | null, earliest: number, required: boolean,
  fallback: readonly number[], evidence: ProcessEvidence): Identity[] | null {
  const fresh = !!marker && freshShutdownMarker(marker.requestedAtMs, earliest, evidence.fresh);
  const route = rules.launchAdoption(0, +!!marker, +fresh, +required, 0);
  if (route === 3) {
    throw new Error('A fresh owned shutdown marker is required. Close Umbra Studio and retry; no application files were replaced.');
  }
  if (!marker) {
    checkUnverifiedShutdown(false, fallback.some(pid => checkPid(pid, evidence.self, false) && evidence.alive(pid)));
    return null;
  }
  const pids = new Set([marker.serverPid, ...marker.managedProcessPids]);
  if (marker.launcherPid) pids.add(marker.launcherPid);
  const saved = new Map<number, Identity>();
  for (const identity of marker.processIdentities ?? []) {
    if (!pids.has(identity.pid) || (route === 1 && identity.pid === evidence.self)) continue;
    const previous = saved.get(identity.pid);
    if (rules.launchProcess(2, identity.pid, evidence.self, +!!identity.started,
      +(!!previous && previous.started !== identity.started)) !== 1) {
      if (identity.pid === evidence.self) checkPid(identity.pid, evidence.self, true);
      throw new Error('Conflicting or invalid shutdown process identity. No application files were replaced.');
    }
    if (!previous) saved.set(identity.pid, identity);
  }
  if (route === 1) {
    for (const pid of pids) {
      if (!checkPid(pid, evidence.self, false)) continue;
      const known = saved.get(pid);
      checkUnverifiedShutdown(true, known ? evidence.matches(known) : evidence.alive(pid));
    }
    return null;
  }
  for (const pid of pids) checkPid(pid, evidence.self, true);
  const observations = new Map<number, Identity | null>();
  function observe(pid: number) {
    if (!observations.has(pid)) {
      const identity = saved.get(pid) ?? evidence.read(pid);
      if (identity && (identity.pid !== pid || !identity.started)) {
        throw new Error('Invalid observed shutdown identity. No application files were replaced.');
      }
      observations.set(pid, identity);
    }
    return observations.get(pid) ?? null;
  }
  const server = observe(marker.serverPid);
  checkShutdownServer(!!server, !!server && evidence.owned(server), !server && evidence.alive(marker.serverPid));
  if (server && rules.launchAdoption(1, +!!marker.launcherPid, +!!server.parentPid, 0, 0) === 1
    && checkPid(server.parentPid, evidence.self, false)) {
    const parent = observe(server.parentPid);
    if (parent && rules.launchAdoption(1, 0, 1, +evidence.owned(parent),
      +/UmbraWebLauncher|UmbraStudio\.bat|start-umbra\.sh/i.test(parent.commandLine)) === 2) pids.add(parent.pid);
  }
  const identities: Identity[] = [];
  let legacyChild = 0;
  for (const pid of pids) {
    if (!pid) continue;
    const identity = observe(pid);
    const recorded = saved.has(pid);
    const owned = !!identity && !recorded && (identity === server || evidence.owned(identity));
    // A numeric parent alone may refer to a recycled server PID.
    const child = identity?.parentPid === marker.serverPid;
    const verifyParent = rules.launchAdoption(2, +recorded, +owned, +child, 0) === 1;
    if (verifyParent && !legacyChild) legacyChild = pid;
    const accept = adoptShutdownIdentity(pid, !identity, !identity && pid !== marker.serverPid && evidence.alive(pid),
      recorded, owned, verifyParent);
    if (identity && accept) identities.push(identity);
  }
  // Check the server once after all legacy children have been observed.
  // No signal target escapes this function until the whole group passes.
  if (legacyChild && rules.launchAdoption(2, 0, 0, 1, +(!!server && evidence.matches(server))) !== 2) {
    throw new Error('Process ' + legacyChild + ' ownership could not be verified. No application files were replaced.');
  }
  return identities;
}

// A process can exit or be recycled between the timeout and the force
// operation. Recheck each start identity immediately before its signal.
export function stopVerifiedProcesses(identities: readonly Identity[], self: number, windows: boolean,
  matches: (identity: Identity) => boolean, stop: (pid: number, windows: boolean) => void) {
  for (let i = identities.length - 1; i >= 0; --i) {
    const identity = identities[i];
    if (!checkPid(identity.pid, self, true)) continue;
    const action = rules.launchProcess(1, identity.pid, self, +matches(identity), +windows);
    if (action === 1 || action === 2) stop(identity.pid, action === 1);
  }
}

export function workerPoll(kind: 'probe' | 'listener' | 'marker', elapsed: number, limit: number, settled = false) {
  return rules.launchPoll(kind === 'probe' ? 0 : kind === 'listener' ? 1 : 2, elapsed, limit, +settled);
}

export function nodeRuntimePath(windows: boolean) {
  return rules.launchPath(4, 0, +windows, 0, 0, 0) === 1 ? 'Runtime/Bun/win32/bun.exe' : 'Runtime/Bun/linux/bun';
}

export function archiveDisposition(inside: boolean, directory: boolean, elapsed: number, windows: boolean, mode: number) {
  const bits = rules.workerArchive(+inside, +directory, elapsed, +windows, mode);
  if (!bits) return null;
  return { directory: !!(bits & 2), notify: !!(bits & 4), permissions: bits & 8 ? bits >>> 4 : null };
}

type ShutdownActions = {
  stopping(): Promise<void>;
  request(): Promise<{ graceful: boolean; verified: boolean }>;
  alreadyClosed(): void;
  wait(first: boolean): Promise<void>;
  settle(): Promise<void>;
  closed(): Promise<boolean>;
};

// Each operation returns evidence to Blood. Any thrown error stops the
// sequence before a package can be applied, including during the recheck.
export async function prepareWorkerUpdate(port: number, health: 'owned' | 'absent' | 'foreign', actions: ShutdownActions) {
  const owner = health === 'owned' ? 1 : health === 'absent' ? 2 : 0;
  let graceful = false, verified = false, closed = false, step = 0;
  for (;;) {
    step = rules.workerAdvance(step, owner, +graceful, +verified, +closed);
    switch (step) {
      case 1: await actions.stopping(); break;
      case 2: ({ graceful, verified } = await actions.request()); break;
      case 3: actions.alreadyClosed(); break;
      case 4: await actions.wait(true); break;
      case 5: await actions.settle(); break;
      case 6: await actions.wait(false); break;
      case 7: closed = await actions.closed(); break;
      case 8: return;
      case 10: throw new Error(`Port ${port} belongs to another or unverified installation. No shutdown was requested and no application files were replaced. Close the intended Umbra Studio and retry.`);
      case 11: throw new Error(`Umbra is still listening on port ${port}, but this standalone updater does not own that process. Close Umbra Studio and try again. No application files were replaced.`);
      case 12: throw new Error(`Port ${port} is still in use after shutdown. No application files were replaced.`);
      default: throw new Error('Invalid update shutdown state. No application files were replaced.');
    }
  }
}

const enum Switch { Root = 1, Source, Port, Token, Server, Launcher, AppPort, Host, Tab, NoOpen, NoReuse, Request }

// Bootstrap accepts forwarded overrides, last occurrence wins. Worker
// requests historically prefer the first separate argument over an inline one.
export function setupArguments(args: string[]) {
  const values = new Map<number, string>();
  let requestRank = 0;
  for (let i = 0; i < args.length; i++) {
    const entry = args[i];
    if (!entry.startsWith('--')) continue;
    const split = entry.indexOf('=');
    const length = split < 0 ? entry.length : split;
    if (length > 14) continue;
    const plan = rules.launchOptions(encode(entry.slice(0, length)), length, 0, +(split >= 0), requestRank);
    if (!plan) continue;
    values.set(plan & 15, plan & 16 ? entry.slice(split + 1) : args[i + 1] || '');
    if (plan >= 64) requestRank = plan >>> 6;
  }
  const tabName = values.get(Switch.Tab) || 'updates';
  const tab = tabName.length > 32 ? 0 : rules.updateOption(encode(tabName), tabName.length, 1);
  return {
    root: values.get(Switch.Root), source: values.get(Switch.Source), token: values.get(Switch.Token),
    preferredPort: rules.updateLaunch(0, Number(values.get(Switch.Port) || NaN)),
    serverPid: rules.updateLaunch(2, Number.parseInt(values.get(Switch.Server) || '', 10)),
    launcherPid: rules.updateLaunch(2, Number.parseInt(values.get(Switch.Launcher) || '', 10)),
    appPort: (fallback: number) => rules.updateLaunch(1, Number.parseInt(values.get(Switch.AppPort) || String(fallback), 10)),
    appHost: values.get(Switch.Host) || '127.0.0.1',
    tab: ['onboarding', 'tools', 'models', 'updates'][tab],
    noOpen: values.has(Switch.NoOpen), noReuse: values.has(Switch.NoReuse),
    request: values.get(Switch.Request) ?? '',
  };
}

type WorkerRequest = { schemaVersion: number; runtimeRoot: string; requestPath: string; workspaceRoot: string };
export function matchesWorkerRequest(requestPath: string, request: WorkerRequest) {
  const root = resolve(request.runtimeRoot);
  const workspace = resolve(request.workspaceRoot);
  return !!rules.updateRequest(+(request.schemaVersion === 1), +(resolve(request.requestPath) === requestPath),
    +(workspace === dirname(requestPath)), +isUmbraUpdaterWorkspace(root, workspace),
    +(root === workspace || root.startsWith(workspace + sep)));
}

export function canProbeSetup(rootMatches: boolean, token: unknown, pid: unknown, port: unknown) {
  return !!rules.updateSession(0, +rootMatches, +!!token, 0, 0, typeof pid === 'number' ? pid : 0, typeof port === 'number' ? port : 0);
}

export function setupSessionAction(ok: boolean, success: boolean, owned: boolean, cached: boolean,
  sameSource: boolean, live: boolean, reopen: boolean) {
  if (!rules.updateSession(1, +ok, +success, +owned, 0, 0, 0)) return 'skip';
  return rules.updateSession(2, +cached, +sameSource, +live, +reopen, 0, 0) === 1 ? 'reuse' : 'close';
}

export const enum UpdateInterval { Graceful, Forced, Poll, Listener, ShutdownRequest, Settle, Startup, Relaunch }

export function updateInterval(interval: UpdateInterval, value?: number) {
  return rules.updateInterval(interval, Number(value));
}

export function readinessDelay(elapsed: number, limit: number, error: boolean, exited: boolean, ready: boolean, polled: boolean) {
  return rules.updateReadiness(elapsed, limit, +error, +exited, +ready, +polled);
}

export function checkUnverifiedShutdown(stale: boolean, alive: boolean) {
  switch (rules.updateStopped(+stale, +alive, 0)) {
    case -1: throw new Error('Umbra is still releasing files and has no verified shutdown marker. No application files were replaced.');
    case -2: throw new Error('An earlier Umbra shutdown is still releasing files. Close its tools and retry; no application files were replaced.');
  }
}

export async function waitForVerifiedStop(options: { gracefulTimeoutMs?: number; forcedTimeoutMs?: number; pollIntervalMs?: number },
  actions: { running(): boolean; force(): Promise<void>; clock(): number; sleep(delay: number): Promise<unknown> }) {
  const poll = updateInterval(UpdateInterval.Poll, options.pollIntervalMs);
  let phase = 2;
  let deadline = actions.clock() + updateInterval(UpdateInterval.Graceful, options.gracefulTimeoutMs);
  for (;;) {
    const state = rules.updateStopped(phase, +actions.running(), +(actions.clock() >= deadline));
    if (state === 0) return;
    if (state === 1) { await actions.sleep(poll); continue; }
    if (state !== 2) throw new Error('An owned Umbra process did not exit. No application files were replaced.');
    await actions.force();
    phase = 3;
    deadline = actions.clock() + updateInterval(UpdateInterval.Forced, options.forcedTimeoutMs);
  }
}

export function updateProgressDue(elapsed: number, processed: number, total: number) {
  return !!rules.updateCheckpoint(0, 0, 0, 0, elapsed, processed, total);
}

export function persistedUpdateAction(complete: boolean, active: boolean, occupied: boolean, completedAt: number, sessionStartedAt: number) {
  return ['keep', 'clear', 'recover'][rules.updateCheckpoint(1, +complete, +active, +occupied, completedAt, sessionStartedAt, 0)];
}

export function checkWorkerCompletion(code: number, phase: string, error: string) {
  switch (rules.updateCheckpoint(2, +(phase === 'failed'), +(code === 0), +(phase === 'complete'), 0, 0, 0)) {
    case 1: return;
    case -1: throw new Error(error || 'The external update worker failed.');
    case -2: throw new Error('The external update worker exited with code ' + code + '.');
    default: throw new Error('The external update worker exited before confirming installation. Review the update log and retry.');
  }
}

export function relaunchConfirmed(code: number, phase: string) {
  return !!rules.updateCheckpoint(3, 0, +(code === 0), +(phase === 'ready'), 0, 0, 0);
}

type UpdateActions = {
  verify(): Promise<void>;
  shutdown(): Promise<void>;
  replace(): Promise<void>;
  maintain(): Promise<void>;
  publish(): Promise<void>;
  discardBackup(): void;
  cleanup(): void;
  rollback(): void;
  fail(error: unknown): Promise<void>;
  warn(stage: 'backup' | 'workspace' | 'rollback', error: unknown): void;
};

export async function executeUpdateTransaction(keepWorkspace: boolean, actions: UpdateActions) {
  let step = 0, failed = false, swapped = false;
  let failure: unknown;
  for (;;) {
    step = rules.updateTransaction(step, +failed, +swapped, +keepWorkspace);
    if (step === 8) return;
    if (step === 10) {
      await actions.fail(failure);
      throw failure;
    }
    try {
      switch (step) {
        case 1: await actions.verify(); break;
        case 2: await actions.shutdown(); break;
        case 3: await actions.replace(); swapped = true; break;
        case 4: await actions.maintain(); break;
        case 5: await actions.publish(); break;
        case 6: actions.discardBackup(); break;
        case 7: actions.cleanup(); break;
        case 9: actions.rollback(); break;
        default: throw new Error('Invalid update transaction state.');
      }
    } catch (error) {
      if (step === 6 || step === 7 || step === 9) {
        actions.warn(step === 6 ? 'backup' : step === 7 ? 'workspace' : 'rollback', error);
      } else {
        failed = true;
        failure = error;
      }
    }
  }
}

const admissionErrors = [
  '',
  'Close and reopen Setup before installing another Umbra Studio update.',
  'Finish the current Setup or update operation first.',
  'The installed app version is unavailable. Restore or review its build metadata before installing another release; no reinstall or downgrade was authorized.',
  'Select a release newer than the installed version.',
  'Finish tool maintenance before installing an update.',
  'Wait for Setup and updates to finish before launching Umbra Studio.',
  'Umbra Studio is already starting.',
  'Install an update successfully before launching Umbra Studio.',
  'Wait for the current operation or model setup to finish before closing Setup.',
] as const;

export function updateAdmission(operation: 'update' | 'install' | 'relaunch' | 'close',
  facts: { busy?: boolean; launch?: boolean; setup?: boolean; valid?: boolean; newer?: boolean; reopen?: boolean }) {
  const kind = { update: 0, install: 1, relaunch: 2, close: 3 }[operation];
  const code = rules.updateControl(kind, +!!facts.busy, +!!facts.launch, +!!facts.setup, +!!facts.valid, +!!facts.newer, +!!facts.reopen);
  return code ? { status: code === 4 ? 400 : 409, error: admissionErrors[code] } : null;
}

export const launchAttempts = rules.updateRetry(0, 0, 0);
export function relaunchDecision(attempt: number, ownership: 'owned' | 'absent' | 'foreign',
  outcome?: 'ready' | 'retry' | 'refuse' | 'cancel' | 'warn' | 'wait') {
  const owner = ownership === 'owned' ? 1 : ownership === 'absent' ? 2 : 0;
  const result = !outcome ? 0 : outcome === 'ready' ? 1 : outcome === 'retry' ? 2 : 3;
  return rules.updateRetry(attempt, owner, result);
}
