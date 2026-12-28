import { reviewManagedObservation } from './ManagedReview';
import { Flow, Probe, repairArguments } from './ManagedDependencyRules';
import { inspectionRules, repairRules } from './ManagedPolicy';
import { validMetadata } from './ManagedInspection';
import { Idle, idleDecision, Plan, planChecks } from './ManagedRepairPolicy';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { listenersClosed, localEndpoint, markerProcessActive, processListClear,
  repairDecision, verifiedOwner } from './ManagedVerification';
import { isUmbraProcessAlive } from '../shared/umbraProcessIdentity';
import { managedProbe } from './ManagedProbe';
import { inspectLoopbackListeners, listenerHoldMessage } from '../shared/loopbackListener';
import { join } from 'node:path';
import { resolveComfyEndpoint } from '../backend/comfyEndpoint';
import { isUmbraShutdownMarkerForProcess, readUmbraShutdownMarker } from '../shared/umbraShutdownMarker';
import type { inspectManagedRequirements } from './ManagedDependencyStatus';
import { BACKGROUND_COMPATIBILITY_RECIPE } from '../setup/BackgroundRemovalCompatibility';

type DependencyStatus = Awaited<ReturnType<typeof inspectManagedRequirements>>;
export type ManagedRepairStep = {
  kind: 'comfyui' | 'node' | 'package'; target: string; pins: string[]; installedVersion: string; verified: boolean;
  installedCommit: string; requiredVersion: string; requiredCommits: string[];
  installedFrontendVersion: string; requiredFrontendVersion: string;
  filesVerified: boolean; pythonDependenciesVerified: boolean;
  runtimeReadiness: 'ready' | 'held' | 'unverified';
};
export type ManagedRepairPlan = {
  id: string; featureId: string; label: string; workflowIds: string[]; steps: ManagedRepairStep[]; holds: string[];
  requirementsHash: string; featureIds: string[]; modelProfiles: string[];
  filesVerified: boolean; runtimeReadiness: 'unverified';
};
export type ManagedRepairState = {
  schemaVersion: 1; planId: string; featureId: string;
  phase: 'running' | 'held' | 'failed' | 'restart-required' | 'preflight-held' | 'preflight-passed';
  completedTargets: string[]; priorVersions: Record<string, string>; priorCommits?: Record<string, string>; lines: string[]; error: string; updatedAt: string;
};

export function managedRepairStepArgs(step: Pick<ManagedRepairStep, 'kind' | 'target'>): string[] {
  return repairArguments(step.kind, step.target);
}

function repairGroup(status: DependencyStatus, featureId: string) {
  const group = status.repairEvidence.groups.find(entry => entry.id === featureId);
  const checks = planChecks(featureId, group?.selection.length || 0, !!group?.repair?.api?.length, !!group?.repair?.official?.length);
  if (!group || !checks) throw new Error('Choose a declared managed dependency plan.');
  return { group, checks };
}

// Rechecking consent should not clone every repair step or generate a
// second public plan. Only the reviewed declaration bytes feed the ID.
function repairSnapshot(status: DependencyStatus, featureId: string) {
  const { group, checks } = repairGroup(status, featureId);
  const features = group.selection.map(i => status.features[i]);
  // Consent includes duplicate declarations in their original order.
  const nodes = features.flatMap(entry => entry.customNodes);
  // Consent remains bound to the build's declared requirements, independent of repair progress.
  const id = createHash('sha256').update(JSON.stringify({ featureId, requirementsHash: status.requirementsHash, core: [group.core.value, group.frontend.value],
    nodes: nodes.map((node) => ({ name: node.name, pin: node.minimumCommit, assets: node.frontendAssets, classes: node.requiredClasses, frontendClasses: node.requiredFrontendClasses })),
    ...(checks & Plan.BackgroundRecipe ? { backgroundRecipe: BACKGROUND_COMPATIBILITY_RECIPE, backgroundUpdatePolicy: 'preserve-optional-v1' } : {}) })).digest('hex');
  return { id, group, checks };
}

export function createManagedWorkflowRepairPlan(status: DependencyStatus, featureId: string): ManagedRepairPlan {
  const { id, group } = repairSnapshot(status, featureId);
  const { label, steps, featureIds, filesVerified } = group.repair;
  return { id, featureId, label, workflowIds: [...group.workflowIds], steps: structuredClone(steps), holds: [...group.holds],
    requirementsHash: status.requirementsHash, featureIds: [...featureIds], modelProfiles: [...group.modelProfiles],
    filesVerified, runtimeReadiness: 'unverified' };
}

export function managedWorkflowRepairPlans(status: DependencyStatus): ManagedRepairPlan[] {
  return status.repairEvidence.repairOrder.map(id => createManagedWorkflowRepairPlan(status, id));
}

const phases = ['running', 'held', 'failed', 'restart-required', 'preflight-held', 'preflight-passed'] as const;
function recent(lines: string[]) {
  const count = inspectionRules()?.managedRepairState(3, 0, 0, 0, 0, 0) ?? 80;
  return lines.slice(-count);
}

export function recoverManagedRepairState(value: unknown): ManagedRepairState | null {
  const state = value as ManagedRepairState;
  if (!state) return null;
  const phase = phases.indexOf(state.phase) + 1;
  const identity = state.schemaVersion === 1 && /^[a-f0-9]{64}$/.test(state.planId) && /^[a-z0-9-]{1,64}$/.test(state.featureId);
  const targets = Array.isArray(state.completedTargets) && state.completedTargets.every(name =>
    typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(name));
  const history = !!state.priorVersions && typeof state.priorVersions === 'object' && Array.isArray(state.lines);
  const prior = state.priorCommits;
  const commits = prior === undefined ? 0 : prior && typeof prior === 'object' && !Array.isArray(prior)
    && Object.values(prior).every(commit => typeof commit === 'string' && (!commit || validMetadata('revision', commit))) ? 1 : 2;
  const restored = inspectionRules()?.managedRepairState(0, phase, +identity, +targets, +history, commits)
    ?? (identity && targets && history && commits !== 2 ? phase === 1 ? 2 : phase : 0);
  if (!restored) return null;
  return { ...state, lines: recent(state.lines.filter(line => typeof line === 'string')),
    ...(restored !== phase ? { phase: phases[restored - 1], error: 'The previous dependency repair was interrupted. Review installed files and explicitly resume; no step was retried automatically.' } : {}) };
}

export function managedRepairStatePath(runtimeRoot: string): string {
  return join(runtimeRoot, 'User', 'Config', 'managed-dependency-repair.json');
}

export function readManagedRepairState(runtimeRoot: string): ManagedRepairState | null {
  try { return recoverManagedRepairState(JSON.parse(readFileSync(managedRepairStatePath(runtimeRoot), 'utf8'))); }
  catch { return null; }
}

async function canonical(path: string) {
  try { return await realpath(path); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return path;
    throw error;
  }
}

export async function proveManagedRuntimeStopped(runtimeRoot: string): Promise<boolean> {
  let settings: Record<string, any> = {};
  try { settings = JSON.parse(await readFile(join(runtimeRoot, 'User', 'Config', 'settings.json'), 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false; }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return false;
  const isolatedPort = process.env.UMBRA_COMFY_PORT;
  const endpoint = isolatedPort ? { protocol: 'http:', host: '127.0.0.1', port: Number(isolatedPort) }
    : resolveComfyEndpoint(settings.app?.['comfyui.url'] || '', settings.servers?.comfyui?.host || '127.0.0.1', Number(settings.servers?.comfyui?.port || 8188));
  if (!localEndpoint(endpoint.protocol, endpoint.host, endpoint.port)) return false;
  const script = "$ErrorActionPreference='Stop'; $rows=@(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID } | ForEach-Object { @{ command=[string]$_.CommandLine; executable=[string]$_.ExecutablePath } }); ConvertTo-Json -InputObject $rows -Compress";
  const processes = process.platform === 'win32'
    ? await managedProbe('powershell', ['-NoProfile', '-NonInteractive', '-Command', script])
    : await managedProbe('ps', ['-eo', 'pid=,args=']);
  // Resolve once per observation, never across idle checks. Access errors,
  // partial inventories and ambiguous listeners are not shutdown evidence.
  if (processes.status !== 0 || processes.error) return false;
  try {
    const [main, venv, runtime] = await Promise.all([
      canonical(join(runtimeRoot, 'Tools', 'ComfyUI', 'main.py')),
      canonical(join(runtimeRoot, 'Tools', 'ComfyUI', 'venv')),
      canonical(join(runtimeRoot, 'Runtime')),
    ]);
    if (!processListClear({ main, venv, runtime }, process.platform === 'win32', processes)) return false;
  } catch { return false; }
  return listenersClosed(endpoint.port, await inspectLoopbackListeners(endpoint.port));
}

export async function assertManagedDependencyRepairIdle(options: {
  runtimeRoot: string; origin: string; serverPid?: number;
  fetch?: typeof fetch; processAlive?: (pid: number) => boolean;
  stoppedProof?: () => Promise<boolean>;
  umbraStoppedProof?: () => Promise<boolean>;
}): Promise<void> {
  const request = options.fetch || fetch;
  const alive = (pid: number) => markerProcessActive(pid, options.processAlive || isUmbraProcessAlive);
  const bridgeResult = await request(`${options.origin}/api/umbrabridge/status?refresh=true`, { signal: AbortSignal.timeout(5_000), redirect: 'error' })
    .then(async (response) => { if (!response.ok) throw new Error('Owned runtime status is unavailable.'); return response.json() as Promise<Record<string, any>>; }).catch(() => null);
  const comfy = bridgeResult?.backends?.comfyui;
  const bridge = idleDecision(0, !!bridgeResult, !!comfy, !!bridgeResult?.stale, !!bridgeResult?.refreshing,
    !!(comfy?.running || comfy?.healthy || comfy?.ownerPid || comfy?.signaturePids?.length || comfy?.portPids?.length),
    ['none', 'stopped'].includes(comfy?.ownership));
  if (bridge === Idle.Refresh) throw new Error('Dependency repair is held: refresh the managed runtime status first.');
  if (bridge === Idle.Running) {
    throw new Error('Dependency repair is held while ComfyUI or an unverified listener is running. Finish jobs and stop the managed instance through Umbra before retrying.');
  }
  let appStopped = true, listenerDetail = '';
  if (bridge === Idle.CheckQueue) {
    const response = await request(`${options.origin}/api/powerprompter/backend-queue-debug`, { signal: AbortSignal.timeout(5_000), redirect: 'error' });
    const queue = await response.json() as Record<string, any>;
    const action = idleDecision(1, response.ok, queue?.success === true, Array.isArray(queue?.activeTasks),
      Array.isArray(queue?.queuedWork), !!(queue?.activeTasks?.length || queue?.queuedWork?.length), !!queue?.controller?.activeRequestId);
    if (action === Idle.Busy) throw new Error('Dependency repair is held while generation work is active or queued. Finish or cancel it explicitly before retrying.');
    if (action !== Idle.CheckRoot) {
      throw new Error('Dependency repair is held: backend queue state is unavailable. An unavailable queue is not an idle queue.');
    }
  } else if (bridge === Idle.CheckStudio) {
    appStopped = await (options.umbraStoppedProof || (async () => {
      const origin = new URL(options.origin);
      const port = Number(origin.port || 80);
      if (!localEndpoint(origin.protocol, origin.hostname, port)) return false;
      const probes = await inspectLoopbackListeners(port);
      listenerDetail = listenerHoldMessage(probes);
      return listenersClosed(port, probes);
    }))();
  } else throw new Error('Unrecognized managed runtime status.');
  // An idle response from a reused port is never proof for the selected installation.
  const stopped = appStopped && await (options.stoppedProof || (() => proveManagedRuntimeStopped(options.runtimeRoot)))();
  switch (idleDecision(4, appStopped, stopped, bridge === Idle.CheckQueue, !!options.serverPid)) {
    case Idle.UnknownStudio: throw new Error(listenerDetail || 'Installation paused: Studio shutdown could not be verified. Close Studio and retry; no installation files were changed.');
    case Idle.UnknownRoot: throw new Error('Dependency repair is held: the selected installation\'s ComfyUI process/listener is not verified stopped.');
    case Idle.UnprovenStop: throw new Error('Dependency repair is held: a ComfyUI process/listener may still be using these files, or its absence could not be verified.');
    case Idle.Ready: return;
    case Idle.CheckMarker: break;
    default: throw new Error('Unrecognized managed shutdown status.');
  }
  const marker = readUmbraShutdownMarker(options.runtimeRoot);
  const matches = isUmbraShutdownMarkerForProcess(marker, options.serverPid!);
  const running = matches && alive(options.serverPid!);
  const child = matches && !running && marker!.managedProcessPids.some(alive);
  if (idleDecision(5, matches, running, child) === Idle.Ready) return;
  throw new Error('Dependency repair is held: managed process shutdown could not be verified. Open Umbra, finish jobs, stop its ComfyUI instance and retry; no process was stopped automatically.');
}

const enum Journal {
  Event = 15, PriorNode = 16, PriorVersion = 32, Complete = 64, Skipped = 128, Sync = 256, Trim = 512,
}

export async function runManagedWorkflowRepair(plan: ManagedRepairPlan, state: ManagedRepairState, hooks: {
  assertIdle: () => Promise<void>;
  install: (step: ManagedRepairStep) => Promise<void>;
  persist: (state: ManagedRepairState) => Promise<void>;
  inspect: () => DependencyStatus | Promise<DependencyStatus>;
}): Promise<void> {
  const policy = repairRules();
  const start = policy.managedRepairState(1, 0, +(state.planId === plan.id), +(state.featureId === plan.featureId), 0, 0);
  if (!start) throw new Error('Managed requirements changed. Review and approve the new repair plan.');
  const { id, featureId } = plan;
  const steps = structuredClone(plan.steps);
  const changed = () => new Error('Managed requirements changed. Review and approve the new repair plan.');
  if (typeof hooks.inspect !== 'function') throw changed();
  const ownsState = () => state.planId === id && state.featureId === featureId;
  const approved = () => ownsState() && plan.id === id && plan.featureId === featureId;
  const persist = async (trim = true) => {
    state.updatedAt = new Date().toISOString();
    if (trim) state.lines = recent(state.lines);
    await hooks.persist(state);
  };
  state.phase = phases[start - 1]; state.error = ''; state.updatedAt = new Date().toISOString(); await hooks.persist(state);
  try {
    for (const step of steps) {
      let current: ManagedRepairStep | undefined, observedCommit: string | undefined;
      let action = 0;
      let event: Flow = Flow.Begin;
      for (;;) {
        const journal = policy.managedRepairJournal(event, action, +(approved() && state.phase === 'running'),
          +(step.kind === 'node'), +!!current, +(action === 3 && state.completedTargets.includes(step.target)));
        event = journal & Journal.Event;
        // A pending inspection can outlive the approval it observed.
        // Only journal a prior revision after the new consent check.
        if (journal & (Journal.PriorNode | Journal.PriorVersion)) {
          state.priorVersions[step.target] ??= journal & Journal.PriorNode ? step.installedCommit : step.installedVersion;
          state.priorCommits ??= {};
          state.priorCommits[step.target] ??= step.installedCommit;
        }
        if (event === Flow.Begin) break;
        switch (event) {
          case Flow.Observe:
          case Flow.Recheck:
          case Flow.Verify: {
            const snapshot = repairSnapshot(await hooks.inspect(), featureId);
            current = snapshot.group.repair.steps.find(entry => entry.target === step.target);
            const stage = event === Flow.Observe ? 0 : event === Flow.Recheck ? 1 : 2;
            action = repairDecision(stage, snapshot.id === id, featureId, step, current, observedCommit);
            if (stage === 0) observedCommit = current?.installedCommit;
            break;
          }
          case Flow.Idle: await hooks.assertIdle(); break;
          case Flow.Intent:
            state.lines.push(`${journal & Journal.Sync ? 'Syncing managed Python requirements for' : 'Installing / verifying'} ${step.target} (${step.pins.join(', ')})`);
            await persist(!!(journal & Journal.Trim));
            break;
          case Flow.Install:
            // No await between rechecking the observed step and invoking its
            // installer. The hook receives an isolated copy, never the plan.
            if (!current) throw changed();
            await hooks.install(structuredClone(current));
            break;
          case Flow.Preserve:
            state.lines.push('Existing background package versions changed during maintenance; preserved without blocking the remaining update. Background preprocessing remains separately verifiable.');
            await persist(!!(journal & Journal.Trim));
            break;
          case Flow.Skip:
          case Flow.Complete:
            if (journal & Journal.Complete) state.completedTargets.push(step.target);
            if (journal & Journal.Skipped) state.lines.push(`Already verified: ${step.target}; installer skipped.`);
            await persist(!!(journal & Journal.Trim));
            break;
          case Flow.Missing: throw new Error('The managed repair steps changed. Refresh the current repair plan.');
          case Flow.Held: throw new Error(`${step.target}: managed file/Python setup verification is still held. Review the installer log and explicitly retry.`);
          default: throw changed();
        }
      }
    }
    if (!approved() || state.phase !== 'running') throw changed();
    state.phase = phases[policy.managedRepairState(2, 1, 0, 0, 0, 0) - 1];
    state.lines.push('Dependency files verified. Start managed ComfyUI normally, refresh its frontend, and recheck runtime readiness. Existing queues remain paused until explicit Resume.');
  } catch (error) {
    // Never append errors or prior evidence to a replacement approval.
    if (!ownsState()) {
      if (state.phase === 'running') state.phase = 'held';
      throw error;
    }
    state.phase = phases[policy.managedRepairState(2, 0, 0, 0, 0, 0) - 1];
    state.error = error instanceof Error ? error.message : String(error);
    state.lines.push(state.error, 'Completed repairs and prior commit evidence are retained. Explicit Resume rechecks remaining steps. No dependency downgrade, reset, model download or automatic rollback was attempted.');
    throw error;
  } finally {
    // A replaced approval must not receive this operation's progress or error.
    if (ownsState()) await persist();
  }
}

export async function preflightManagedWorkflowRepair(plan: ManagedRepairPlan, status: DependencyStatus, origin: string, request: typeof fetch = fetch): Promise<string[]> {
  const { featureId, requirementsHash: approvedHash } = plan, { requirementsHash } = status;
  const { id, group, checks } = repairSnapshot(status, featureId), { repair } = group;
  const changed = () => new Error('Managed requirements changed. Review the current repair plan.');
  const ensureCurrent = () => {
    if (plan.id !== id || plan.featureId !== featureId || plan.requirementsHash !== approvedHash ||
      status.requirementsHash !== requirementsHash || group.repair !== repair ||
      status.repairEvidence.groups.find(entry => entry.id === featureId) !== group) throw changed();
  };
  ensureCurrent();
  const issues = new Set<string>();
  const get = async (path: string) => {
    const response = await request(`${origin}${path}`, { signal: AbortSignal.timeout(5_000), redirect: 'error' });
    ensureCurrent();
    if (!response.ok) throw new Error('Owned runtime readiness is unavailable.');
    const value = await response.json() as Record<string, any>;
    ensureCurrent();
    return value;
  };
  const policy = repairRules();
  let owner: { pid: number; port: number } | undefined;
  let step: Probe = Probe.Done;
  for (;;) {
    ensureCurrent();
    step = policy.managedPreflight(step, checks, +!!owner);
    switch (step) {
      case Probe.Done:
        if (repairSnapshot(status, featureId).id !== id) throw changed();
        return [...issues];
      case Probe.Snapshot:
      case Probe.Confirm: {
        const phase = step === Probe.Snapshot ? 0 : checks & Plan.BackgroundOnly ? 2 : 1;
        const verified = verifiedOwner(phase, await get('/api/umbrabridge/status?refresh=true'), owner);
        if (step === Probe.Snapshot) owner = verified;
        reviewManagedObservation(issues, step, checks, repair, undefined, !!verified);
        break;
      }
      case Probe.Classes:
      case Probe.Pipelines:
      case Probe.Official: {
        const path = step === Probe.Classes ? '/object_info'
          : step === Probe.Pipelines ? '/api/umbra-ui/pipelines' : '/api/video/official-workflows';
        reviewManagedObservation(issues, step, checks, repair, await get(path));
        break;
      }
      case Probe.Frontend: reviewManagedObservation(issues, step, checks, repair); break;
      default: throw new Error('Invalid managed dependency preflight.');
    }
  }
}
