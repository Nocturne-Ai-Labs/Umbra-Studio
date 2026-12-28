import { setupRules as api } from './DependencyPolicy';

// DependencyPolicy permits the small bootstrap paths only before the first
// source build. Bundled, installed and stale modules must carry the full ABI.
const invalid = () => new Error('Invalid Python runtime policy. Build or repair Studio before retrying.');

export enum RuntimeStep {
  Start, Legacy, Receipt, Version, Git, Host, Destination, UseLegacy, UseManaged, Skip, Install, Incomplete, Unsupported,
}
export function runtimeStep(kind: 'python' | 'git', done: RuntimeStep, yes: boolean): RuntimeStep {
  const python = kind === 'python';
  // Pairs are probe failure/success. The bootstrap follows the same
  // forward-only graph, with no fallback from a bad existing destination.
  const next = api ? api.pythonRuntimeStep(python ? 1 : 2, done, +yes)
    : (python ? [[12, 1], [6, 2], [6, 3], [6, 7], [], [], [10, 8]]
      : [[9, 4], [], [], [], [5, 8], [6, 9], [10, 11]])[done]?.[+yes];
  if (!Number.isInteger(next) || next <= done || next > RuntimeStep.Unsupported) throw invalid();
  return next;
}

export const environments = ['venv', 'env', '.venv'] as const;
export function runtimeStatus(found: number, verified = false, matches = false) {
  const status = api ? api.pythonRuntimeStatus(found, +verified, +matches)
    : (found & 1 ? 0 : found & 2 ? 1 : found & 4 ? 2 : 0) | (found & (found - 1) ? 4 : 0)
      | (verified ? 8 : 0) | (verified && matches ? 0 : 16);
  const environment = environments[status & 3];
  if (!environment || status < 0 || status > 31) throw invalid();
  return { environment, multipleEnvironments: !!(status & 4), healthy: !!(status & 8), upgradeAvailable: !!(status & 16) };
}

// Reuse one bounded scratch region for whole listings. tar's host command
// already caps stdout at 1 MiB. No operation crosses an await with a view.
let pointer = 0, capacity = 0;
export function runtimePaths(type: 'python' | 'git' | 'ComfyUI' | 'AI-Toolkit', paths: readonly string[]) {
  const mode = ['python', 'git', 'ComfyUI', 'AI-Toolkit'].indexOf(type) + 1;
  if (!mode || paths.some(p => typeof p !== 'string' || !p || p.includes('\0'))) return false;
  if (!paths.length) return mode > 2;
  const text = paths.join('\0');
  if (text.length > 1024 * 1024) return false;
  if (!api) return paths.every(path => mode < 3
    ? (mode === 1 ? path.startsWith('python/') : !path.startsWith('/'))
      && !/[\\:\x00-\x1f]/.test(path) && !path.split('/').includes('..')
    : path === '.torch_installed' || path === '.requirements_installed' ||
      mode === 3 && /^custom_nodes\/[^/\\:\x00-\x1f]*[^/\\:\x00-\x1f. ]\/\.umbra-requirements-installed$/.test(path));
  if (capacity < text.length) {
    const length = 2 ** Math.ceil(Math.log2(Math.max(text.length, 1024)));
    const address = api.blood_alloc(length * 2, 16);
    if (!address) throw invalid();
    pointer = address;
    capacity = length;
  }
  Buffer.from(api.memory.buffer, pointer, text.length * 2).write(text, 'utf16le');
  return api.pythonRuntimePaths(pointer, text.length, mode) === 1;
}

const phases = ['prepared', 'rebuilding', 'rolling-back', 'complete', 'rolled-back'] as const;
export type UpgradePhase = typeof phases[number];
export enum UpgradeStep {
  Start, Inspect, Recover, Prepare, Preserve, Reserve, Journal, Rebuild, Verify, Complete,
}
export function priorUpgrade(prior: { version: number; phase: UpgradePhase } | undefined) {
  const phase = prior === undefined ? 0 : prior?.version === 1 && phases.includes(prior.phase) ? phases.indexOf(prior.phase) + 1 : 99;
  const action = api ? api.pythonUpgradeStep(0, phase, 0, 0) : phase === 99 ? 10 : phase > 0 && phase < 4 ? 2 : 1;
  if (action !== UpgradeStep.Inspect && action !== UpgradeStep.Recover) throw new Error('Unverified Python upgrade receipt.');
  return action;
}

function upgradeStep(done: UpgradeStep, had: boolean, safe: boolean, tool: string): UpgradeStep {
  const next = api ? api.pythonUpgradeStep(done, 0, +had, +safe)
    : done === 1 ? safe ? 3 : 11 : !safe ? 12 : done === 3 && !had ? 5 : done + 1;
  if (next === 11) throw new Error('Multiple ' + tool + ' environments found. Choose one environment before upgrading.');
  if (next === 12) throw new Error('Python environment changed during upgrade. Retain backups and review Setup.');
  if (next <= done || next > UpgradeStep.Complete) throw invalid();
  return next;
}

export async function executeUpgrade(tool: string, had: boolean, multiple: boolean, io: {
  prepare(): void; preserve(): void; reserve(): void; journal(): void;
  rebuild(): Promise<void>; verify(): Promise<void>; complete(): void; stable(): boolean;
}) {
  let step = upgradeStep(UpgradeStep.Inspect, had, !multiple, tool);
  for (;;) {
    switch (step) {
      case UpgradeStep.Prepare: io.prepare(); break;
      case UpgradeStep.Preserve: io.preserve(); break;
      case UpgradeStep.Reserve: io.reserve(); break;
      case UpgradeStep.Journal: io.journal(); break;
      case UpgradeStep.Rebuild: await io.rebuild(); break;
      case UpgradeStep.Verify: await io.verify(); break;
      case UpgradeStep.Complete: io.complete(); return;
      default: throw invalid();
    }
    step = upgradeStep(step, had, io.stable(), tool);
  }
}

export type RecoveryEvidence = {
  phase: UpgradePhase; hadEnvironment: boolean; previousIdentity?: string; candidateIdentity?: string | null;
};
export function recoveryPlan(receipt: RecoveryEvidence, previous?: string, active?: string) {
  const phase = phases.indexOf(receipt.phase) + 1;
  const { hadEnvironment: had, previousIdentity: original, candidateIdentity: candidate } = receipt;
  const old = !previous ? 0 : !original ? 1 : original === previous ? 2 : 3;
  // Omitted only in legacy receipts. Explicit null means this transaction
  // never reserved a replacement, so a new occupant cannot belong to it.
  const current = !active ? 0 : active === original ? 2 : candidate === undefined ? 1 : active === candidate ? 3 : 4;
  function bootstrapRecovery() {
    if (!phase || phase > 3) return 0;
    if (old === 3) return 5;
    if (!had && old) return 0;
    if (had && !old) {
      if (phase !== 2 && current === 2) return 1;
      return !current ? 6 : 0;
    }
    if (!current) return had ? 2 : 1;
    if (phase === 1 || current === 2 || current === 4) return 0;
    return had ? 4 : 3;
  }
  const action = api ? api.pythonUpgradeRecovery(phase, +had, old, current) : bootstrapRecovery();
  if (action === 5) throw new Error('Previous environment identity changed; recovery is held.');
  if (action === 6) throw new Error('Previous Python environment is missing; recovery is held.');
  if (action < 1 || action > 4) throw new Error('Python environment does not match its upgrade receipt; recovery is held.');
  return { quarantine: action === 3 || action === 4, restore: action === 2 || action === 4 };
}
