import { hasOnboardingRules, onboardingRules, setupPackId, SetupRoute } from './OnboardingPolicy';

const invalid = () => new Error('Invalid Setup policy. Rebuild or repair Umbra Studio.');
let pointer: number | undefined;
function entry(op: number, text = '', a = 0, b = 0, c = 0) {
  const rules = onboardingRules();
  // Exact labels only. Never truncate unknown input into an allowed name.
  if (text.length > 32) return 0;
  pointer ??= rules.blood_alloc(64, 8);
  if (!pointer) throw invalid();
  const units = new Uint16Array(rules.memory.buffer, pointer, text.length);
  for (let i = 0; i < units.length; i++) units[i] = text.charCodeAt(i);
  return rules.setupAppEntry(op, pointer, units.length, a, b, c);
}

// Before a first source build only inspection and delegation to the
// existing bootstrap are possible. Mutating routes require embedded rules.
export const enum Inspection { Unknown, Onboarding, Managed, Fizgig, Toolkit, Tools, Media, Dependencies }
export function inspectionKind(name: string): Inspection {
  if (hasOnboardingRules()) return entry(0, name);
  return ['onboarding', 'managed', 'fizgig-idle', 'aitoolkit-idle', 'tools', 'media', 'dependencies'].indexOf(name) + 1;
}
export const validLanguage = (name: string) => entry(1, name) === 1;
export const initialTab = (name: string) => entry(2, name) === 1 ? name : 'general';
export const setupDocument = (path: string) => entry(3, path) === 1;
export function useBootstrap(session: boolean, bootstrap: () => boolean, bundle: () => boolean) {
  const exists = !session && bootstrap();
  const available = exists && bundle();
  return hasOnboardingRules() ? entry(4, '', +session, +exists, +available) === 1 : available;
}
export function assertSession(root: boolean, source: boolean, token: boolean) {
  if (entry(5, '', +root, +source, +token) !== 1) throw new Error('Setup and update session ownership does not match this installation.');
}
export function setupPort(port: number, fallback?: number) {
  const valid = Number.isSafeInteger(port) && port >= 0 && port <= 0xffffffff;
  if (entry(6, '', +valid, valid ? port : 0, +(fallback !== undefined)) === 1) return port;
  if (fallback !== undefined) return fallback;
  throw new Error('The Umbra Studio listener port is invalid.');
}

const conflicts = ['', 'Close and reopen Setup after updating Umbra Studio.',
  'Wait for the current operation to finish.', 'Finish the current installation first.',
  'Setup changed during inspection. Refresh and retry.', 'A model installation is already running.'];
export const enum Boundary { Body = 1, Prepare, Tools }
export function recheckSetup(route: SetupRoute, point: Boundary, stale: boolean, busy: () => boolean,
  changed: boolean, launching: boolean) {
  const code = onboardingRules().setupAppGate(route, point, +stale, +(!stale && busy()), +changed, +launching);
  if (!code) return null;
  if (!conflicts[code]) throw invalid();
  return route === SetupRoute.FrameForge ? { error: conflicts[code] } : { success: false, error: conflicts[code] };
}

export function detectToolOwner(health: 'absent' | 'owned' | 'foreign') {
  const result = onboardingRules().setupAppTool(0, health === 'absent' ? 0 : health === 'owned' ? 2 : 1, 0, 0);
  if (result === 1) throw new Error('The Umbra endpoint belongs to another installation or could not be verified.');
  return result === 2;
}
export function assertToolOwner(active: boolean, sameOwner: boolean) {
  if (onboardingRules().setupAppTool(1, +active, +sameOwner, 0) !== 0) throw new Error('Finish the active Umbra tool operation before maintenance.');
}
export async function verifyMaintenance(name: string, mode: number, receipt: boolean, installed: () => Promise<boolean>) {
  switch (onboardingRules().setupAppTool(2, +receipt, +(receipt && await installed()), mode)) {
    case 4: throw new Error('Tool installer verification did not complete. Review the log.');
    case 5: throw new Error(`${name} installation is missing after maintenance.`);
    case 6: return true;
    case 0: return false;
    default: throw invalid();
  }
}
export function verifyDependency(media: boolean, ready: boolean, receipt: boolean) {
  switch (onboardingRules().setupAppTool(3, +media, +ready, +receipt)) {
    case 7: return 'media';
    case 8: throw new Error('Media tools could not be verified. Review configured FFmpeg/ffprobe paths and retry.');
    case 9: return 'managed';
    case 10: throw new Error('Managed tool installation did not complete verification. Review the log.');
    default: throw invalid();
  }
}
export function pythonEvidenceTarget(args: string[]) {
  const result = onboardingRules().setupAppTool(4, +(args[0] === 'managed-comfyui'), +(args[0] === 'comfy-node'), +!!args[1]);
  return result === 1 ? 'ComfyUI' : result === 2 ? args[1] : null;
}

export const enum Task { Verify = 1, FrameForge, Tool, Managed, Media, Repair, Install }
const messages = ['', 'Installation verified', 'Verification held', 'Verification cancelled',
  'Frame Forge installation verified', 'Frame Forge installation failed', 'maintenance complete', 'maintenance failed', '',
  'Managed tool files verified', 'Managed tool repair failed', 'FFmpeg and ffprobe verified', 'Restart required; runtime preflight pending',
  'Managed repair held', 'Installation complete', 'Installation failed', 'Installation cancelled'];
export function jobTerminal(task: Task, success: boolean, cancelled = false, tool = '') {
  const code = onboardingRules().setupAppJob(task, +success, +cancelled);
  const phase = ([null, 'complete', 'failed', 'cancelled'] as const)[Math.floor(code / 100)];
  const label = messages[code % 100];
  if (!phase || !label) throw invalid();
  return { phase, step: task === Task.Tool ? tool + ' ' + label : label };
}

type Repair = { id: string; featureId: string };
type Prior = { planId: string; featureId: string } | null | undefined;
export function repairDecision(plan: Repair, prior: Prior, approved: unknown) {
  return onboardingRules().setupAppRepair(0, +(approved === plan.id), +(plan.id === prior?.planId), +(plan.featureId === prior?.featureId), 0);
}
export function preflightPhase(plan: Repair, prior: Prior, issues: number) {
  const code = onboardingRules().setupAppRepair(1, 0, +(plan.id === prior?.planId), +(plan.featureId === prior?.featureId), issues);
  return code === 3 ? 'preflight-passed' : code === 4 ? 'preflight-held' : null;
}

export const enum Launch { Invalid = 1, Wait, Begin, Join, Models, Close }
export function launchStep(destination: unknown, busy: () => boolean, pending: boolean, complete = false, current = true): Launch {
  const target = destination === undefined ? 0 : destination === 'models' ? 1 : 2;
  const step = onboardingRules().setupAppLaunch(+complete, target, +(target !== 2 && busy()), +pending, +current);
  if (step < Launch.Invalid || step > Launch.Close) throw invalid();
  return step;
}
export function setupCloser(close: () => void, busy: () => boolean, launching: () => boolean,
  schedule: (callback: () => void, delay: number) => void = setTimeout) {
  let generation = 0;
  return {
    invalidate() { generation++; },
    defer(delay: number) {
      const stamp = ++generation;
      schedule(() => {
        // A superseded close must not inspect or terminate a newer job.
        if (stamp !== generation) return;
        try {
          if (onboardingRules().setupAppLaunch(2, 0, +busy(), +launching(), +(stamp === generation)) !== 7) return;
        } catch { return; } // Leave Setup open if ownership cannot be verified.
        close();
      }, delay);
    },
  };
}

export function modelSelection(body: unknown, kind: string) {
  const result = onboardingRules().setupAppModel(0, setupPackId(kind), 0, +(!!body && typeof body === 'object' && !Array.isArray(body)));
  if (!result) throw new Error('Model installation requires a settings object.');
  return result === 2 ? 'requirements' : result === 3 ? 'support' : null;
}
export const modelCheck = (value: unknown) => onboardingRules().setupAppModel(1, 0, +(value === true), 1) === 1;
export const needsModelHelper = (kind: string) => onboardingRules().setupAppModel(2, setupPackId(kind), 0, 1) === 1;
