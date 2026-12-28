import { newRulesInstance } from '../launcher/EmbeddedRules';
import { hasManagedRules } from '../updater/ManagedRulesMacro' with { type: 'macro' };

// The standalone Setup bundle runs outside the replaceable application.
// Keep policy embedded even there. A source CLI may import the read-only
// onboarding parser before its first build, but mutations need the rules.
const verified = hasManagedRules();
export const hasOnboardingRules = () => !!verified;
type Rules = {
  setupLogId(ptr: number, words: number): number;
  setupLogStorage(op: number, flags: number, used: number, extra: number): number;
  setupLogState(op: number, phase: number, flags: number, rank: number): number;
  setupLogTail(ptr: number, words: number, base: number, prior: number, spans: number, size: number): number;
  setupAppEntry(op: number, ptr: number, words: number, a: number, b: number, c: number): number;
  setupAppGate(route: number, point: number, stale: number, busy: number, changed: number, launching: number): number;
  setupAppTool(op: number, a: number, b: number, c: number): number;
  setupAppJob(task: number, success: number, cancelled: number): number;
  setupAppRepair(op: number, approved: number, samePlan: number, sameFeature: number, issues: number): number;
  setupAppLaunch(stage: number, destination: number, busy: number, pending: number, current: number): number;
  setupAppModel(op: number, kind: number, checking: number, valid: number): number;
  setupRoute(ptr: number, words: number, method: number): number;
  setupGuard(route: number, reading: number, stale: number): number;
  setupPreparation(operation: number, previous: number, target: number): number;
  setupScriptResult(operation: number, a: number, b: number, c: number, d: number): number;
  memory: WebAssembly.Memory;
  blood_alloc(bytes: number, alignment: number): number;
  setupSelection(ptr: number, words: number): number;
  setupModel(view: number, policy: number, reference: number, selected: number, flux: number, files: number): number;
  setupEvidence(kind: number, a: number, b: number, c: number, d: number, e: number,
    f: number, g: number, h: number, i: number): number;
  setupStage(language: number, core: number, training: number, nodes: number, support: number,
    generation: number, media: number, integrity: number, fingerprint: number, profiles: number, checkpoint: number): number;
  setupState(field: number, valid: number, count: number, allowed: number): number;
  setupAdmission(kind: number, automatic: number, token: number, check: number): number;
  setupTransition(op: number, a: number, b: number, c: number, d: number): number;
};
let api: Rules | undefined;
export function onboardingRules() {
  if (api) return api;
  if (!verified) throw new Error('Setup rules are unavailable. Build or repair the Studio runtime before retrying.');
  const rules = newRulesInstance<Rules>(verified);
  for (const name of ['setupSelection', 'setupModel', 'setupEvidence', 'setupStage', 'setupState', 'setupAdmission', 'setupTransition',
    'setupRoute', 'setupGuard', 'setupPreparation', 'setupScriptResult',
    'setupLogId', 'setupLogStorage', 'setupLogState', 'setupLogTail',
    'setupAppEntry', 'setupAppGate', 'setupAppTool', 'setupAppJob', 'setupAppRepair', 'setupAppLaunch', 'setupAppModel'] as const) {
    if (typeof rules[name] !== 'function') throw new Error('Missing setup rules. Rebuild the Blood runtime before packaging.');
  }
  return api = rules;
}

type Profile = { requiresProfiles?: string[]; noDownload?: boolean };
// Bound the synchronous scratch space, including all edges, to 1 MiB.
// No profile IDs or URLs are passed to WASM. The same page is reused.
const capacity = 256 * 1024;
let pointer: number | undefined;
export function expandSetupProfiles(profiles: Record<string, Profile>, value: unknown) {
  const rules = onboardingRules();
  const ids = Object.keys(profiles);
  const index = new Map(ids.map((id, i) => [id, i]));
  const requested = Array.isArray(value) ? value : [];
  const offset = 2 + ids.length * 6;
  pointer ??= rules.blood_alloc(capacity * 4, 16);
  const words = new Uint32Array(rules.memory.buffer, pointer, capacity);
  words[0] = ids.length;
  words[1] = requested.length;
  let cursor = offset;
  const missing: string[] = [];
  if (requested.length && requested.length <= ids.length) {
    const tooLarge = () => new Error('Model family manifest exceeds Setup capacity.');
    if (offset + requested.length > capacity) throw tooLarge();
    for (const id of requested) words[cursor++] = index.get(id) ?? ids.length;
    for (const [i, id] of ids.entries()) {
      const row = 2 + i * 6;
      const profile = profiles[id];
      words[row + 3] = +!!profile.noDownload;
      words[row + 4] = cursor;
      for (const required of profile.requiresProfiles || []) {
        if (cursor >= capacity) throw tooLarge();
        words[cursor++] = index.get(required) ?? ids.length + missing.push(required) - 1;
      }
      words[row + 5] = cursor;
    }
  } else cursor = 2;
  switch (rules.setupSelection(pointer, cursor)) {
    case 1: return Array.from({ length: words[0] }, (_, i) => ids[words[2 + i * 6]]);
    case 2: throw new Error('Select at least one model family.');
    case 3: throw new Error('Unknown model family.');
    case 4: throw new Error('Unknown required model family: ' + missing[words[0] - ids.length]);
    default: throw new Error('Invalid model manifest.');
  }
}

export const enum ModelView { Catalog, SharedSupport, SharedVision, Evidence, Install }
type Model = { installPolicy: string; profiles: string[]; reference?: string; files: unknown[] };
export function classifyModel(view: ModelView, model: Model, selected?: readonly string[]) {
  return onboardingRules().setupModel(view, model.installPolicy === 'automatic' ? 1 : model.installPolicy === 'manual' ? 2 : 0,
    +!!model.reference, +!!selected?.some(id => model.profiles.includes(id)), +!!model.profiles?.includes('flux-3'), model.files.length);
}

export const enum Evidence { File = 1, Comfy, Toolkit, Training, ThreeChecks, Generation, Checkpoint, CoreBundle }
export function setupEvidence(kind: Evidence, a: number | boolean, b: number | boolean, c = false, d = false,
  e = false, f = false, g = false, h = false, i = false) {
  return onboardingRules().setupEvidence(kind, +a, +b, +c, +d, +e, +f, +g, +h, +i);
}

export const enum SetupField { Trainers, Profiles, Support, Stage, Verify, Receipt, Save }
export function validateSetup(field: SetupField, valid: boolean, count = 0, allowed = true, issues?: string[]) {
  switch (onboardingRules().setupState(field, +valid, count, +allowed)) {
    case 0: return false;
    case 1: throw new Error('Choose AI Toolkit, Fizgig, or both.');
    case 2: throw new Error('Choose whether to install training tools.');
    case 3: throw new Error('Choose a model family.');
    case 4: throw new Error('Choose one generation model family. Additional feature models are available in Models.');
    case 5: return true;
    case 6: throw new Error('Unknown setup stage.');
    case 7: throw new Error('Save your language and select a generation model family first.');
    case 8: throw new Error(issues!.join(' '));
    case 9: throw new Error('The generation checkpoint changed during verification. Refresh and retry.');
    case 10: throw new Error('Setup changed during inspection. Refresh and retry.');
    default: throw new Error('Unknown setup operation.');
  }
}

const packs = ['data-forge', 'data-forge-pixai', 'umbra-ui', 'requirements', 'support', 'python-helpers'];
export const setupPackId = (kind: string) => packs.indexOf(kind) + 1;
export function admitSetup(kind: string, automatic: boolean, token: unknown, check: unknown) {
  const valid = token === undefined || (typeof token === 'string' && token.length <= 512 && !/[\r\n]/.test(token));
  switch (onboardingRules().setupAdmission(setupPackId(kind), +automatic, +valid, +!!check)) {
    case 2: throw new Error('This family has no automatic model downloads. Open Model Manager to import its checkpoint.');
    case 3: throw new Error('Invalid Hugging Face token.');
    case 4: throw new Error('This installer verifies its dependencies during installation.');
    case 5: return false;
    case 6: return true;
    default: throw new Error('Choose a supported model pack.');
  }
}

export const enum InstallStep { Done, Helpers, Tagger, Captions, PixaiDependencies, PixaiTagger, Requirements, Support }
export function nextInstallStep(kind: string, prior: InstallStep, helper: boolean, profiles: number): InstallStep {
  return onboardingRules().setupTransition(0, setupPackId(kind), prior, +helper, profiles);
}
export function setupOutcome(success: boolean, cancelled?: boolean) {
  switch (onboardingRules().setupTransition(1, +success, +!!cancelled, 0, 0)) {
    case 1: return 'complete';
    case 3: return 'cancelled';
    default: return 'failed';
  }
}
export function cancelChannel(job: { phase: string; cancellable?: boolean; cancelInProcess?: boolean }, writable?: boolean) {
  return onboardingRules().setupTransition(2, +(job.phase === 'running'), +!!job.cancellable, +!!job.cancelInProcess, +!!writable);
}
export function setupBusy(preparing: boolean, running: boolean, logged: boolean, update: boolean) {
  return !!onboardingRules().setupTransition(3, +preparing, +running, +logged, +update);
}

const dependencyKinds = ['media', 'comfyui', 'node', 'package'];
export function dependencyArgs(kind: string, target: string, declared: boolean) {
  switch (onboardingRules().setupTransition(4, dependencyKinds.indexOf(kind) + 1,
    +(target === 'FFmpeg'), +(target === 'ComfyUI'), +declared)) {
    case 1: return ['media-tools'];
    case 2: return ['managed-comfyui'];
    case 3: return ['comfy-node', target];
    default: return null;
  }
}
const maintenance = ['install', 'install_core', 'set_comfyui_version', 'nodes_only', 'custom_nodes'];
export function maintenanceDecision(installed: boolean, tool: string, action: string) {
  return onboardingRules().setupTransition(5, +installed, maintenance.indexOf(action) + 1, +(tool === 'comfyui'), 0);
}
export function dependencyFailure(kind: string, requirements: number, failed: number, verified: boolean) {
  return onboardingRules().setupTransition(6, dependencyKinds.indexOf(kind) + 1, requirements, failed, +verified);
}

export const enum SetupRoute {
  Unknown, Updates, Health, Logs, Log, Models, Onboarding, SaveOnboarding, Verify, Dependencies,
  FrameForge, Tool, Dependency, Repair, Preflight, Cancel, Status, Language, Install, Launch, Close, Unsupported,
}
let pathPointer: number | undefined;
export function setupRoute(path: string, method: string): SetupRoute {
  const rules = onboardingRules();
  // All exact route literals are shorter than this prefix. Long log IDs
  // stay on the host and cannot alias an exact endpoint through truncation.
  pathPointer ??= rules.blood_alloc(128, 8);
  const units = new Uint16Array(rules.memory.buffer, pathPointer, Math.min(path.length, 64));
  for (let i = 0; i < units.length; i++) units[i] = path.charCodeAt(i);
  return rules.setupRoute(pathPointer, units.length, method === 'GET' ? 1 : method === 'HEAD' ? 2 : method === 'POST' ? 3 : 0);
}

const conflicts = [
  '', 'Close and reopen Setup after updating Umbra Studio.', 'Wait for the current operation to finish.',
  'Finish the current installation first.', 'Finish the current installation first.',
  'Finish the current installation before refreshing readiness.', 'A model installation is already running.',
  'Wait for the model installer to finish.',
];
export function setupConflict(route: SetupRoute, method: string, stale: boolean | (() => boolean), busy: () => boolean) {
  // Ask whether a stale installation would affect this route before
  // synchronously hashing the detached application snapshot.
  const rules = onboardingRules();
  const reading = +(method === 'GET' || method === 'HEAD');
  let code = rules.setupGuard(route, reading, 1);
  if (code === 1 && !(typeof stale === 'function' ? stale() : stale)) code = rules.setupGuard(route, reading, 0);
  if (code === 0 || (code > 1 && !busy())) return null;
  // The legacy FrameForge response lacks the success field.
  return code === 3 ? { error: conflicts[code] } : { success: false, error: conflicts[code] };
}

export const enum Preparation { Installation = 1, Tool, Repair, Verify }
export const enum SetupStep {
  Done, FizgigIdle, Shutdown, DependencyIdle, ToolkitIdle, Prepare,
  Helpers, Pixai, Forge, Support, Requirements, CheckSupport, CheckRequirements,
}
export function* setupSteps(operation: Preparation, target?: unknown): Generator<SetupStep> {
  const rules = onboardingRules();
  const selection = operation === Preparation.Repair ? +(target === 'all-managed-dependencies')
    : target === 'comfyui' ? 1 : target === 'fizgig' ? 2 : 0;
  let previous: SetupStep = SetupStep.Done;
  for (;;) {
    previous = rules.setupPreparation(operation, previous, selection);
    if (previous === SetupStep.Done) return;
    if (previous < SetupStep.FizgigIdle || previous > SetupStep.CheckRequirements) throw new Error('Invalid Setup preparation step.');
    yield previous;
  }
}

export const enum ScriptPolicy { Direct = 1, Inspect, Constrain }
export function scriptPolicy(action: string, selection: { tool: string; pythonMigration: boolean }): ScriptPolicy {
  return onboardingRules().setupScriptResult(1, +(action === 'fizgig' || action === 'update-fizgig'),
    +selection.pythonMigration, +(selection.tool === 'ComfyUI'), 0);
}

export function scriptEvidence(approval: boolean, valid: boolean, target = false, verified = true) {
  const code = onboardingRules().setupScriptResult(2, +approval, +valid, +target, +verified);
  if (code === 1) throw new Error('Managed requirements changed. Review and approve the new repair plan.');
  return code === 2;
}

export function assertScriptResult(cancelled: boolean, exitCode: number, failure: () => string) {
  const code = onboardingRules().setupScriptResult(0, +cancelled, +(exitCode === 0), 0, 0);
  if (code === 1) throw new Error('Installation cancelled.');
  if (code !== 0) throw new Error(failure());
}
