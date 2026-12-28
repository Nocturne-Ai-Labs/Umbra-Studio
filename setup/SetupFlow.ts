import type { planToolCommand } from '../backend/native/ToolMaintenance';
import { setupRules as api } from './DependencyPolicy';

type Plan = Awaited<ReturnType<typeof planToolCommand>>;
const invalid = () => new Error('Invalid setup decision. Rebuild or repair Studio before retrying.');
const commands: Record<Plan['action'], number> = {
  fizgig: 1, all: 2, 'python-helpers': 3, shortcuts: 4, 'umbra-nodes': 5, 'comfy-nodes': 6,
  'comfy-node': 7, 'umbra-ui-models': 8, 'update-python-comfyui': 9, 'update-comfyui': 10,
  'background-compatibility': 11, 'managed-comfyui': 12, 'update-python-aitoolkit': 13,
  'update-aitoolkit': 14, 'set-comfyui-version': 15, 'update-pytorch-comfyui': 16,
  'update-pytorch-aitoolkit': 17, 'install-sageattention-comfyui': 18, comfyui: 19, aitoolkit: 20, interactive: 21,
};
const admission = { none: 0, comfyui: 1, aitoolkit: 2, fizgig: 3 };
export enum SetupStep {
  Fizgig = 1, ComfyIdle, ToolkitIdle, Git, Preflight, ComfyPython, ToolkitPython, HelperPython, GPU,
  Tools, Helpers, Comfy, Toolkit, Prompt, Shortcuts, Umbra, Nodes, Node, H3, Models, MigrateComfy,
  UpdateComfy, BackgroundOnly, ManagedComfy, MigrateToolkit, UpdateToolkit, Version, TorchComfy,
  TorchToolkit, Sage, Background, Finish,
}

// Only a pristine source checkout can lack the compiled rules. Packaged
// and detached entry points require the exact embedded ABI before any I/O.
function bootstrap(p: Plan, action: number, guard: number) {
  if (action === 1) return guard === 3 ? [1] : [99];
  const expected = [13, 14, 17, 20].includes(action) ? 2 : [3, 4, 8].includes(action) ? 0 : 1;
  if (expected !== guard) return [99];
  const primary = [0, 1, 12, 0, 15, 16, 17, p.h3 ? 19 : 18, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 12, 13, 14];
  return [guard ? guard + 1 : 0, 4, 5, +p.comfyPython * 6, +p.toolkitPython * 7, +p.helpers * 8, +p.gpu * 9,
    10, +p.helpers * 11, primary[action], action === 6 && p.models ? 20 : 0, +p.background * 31, 32];
}
export function setupSequence(plan: Plan): SetupStep[] {
  const command = commands[plan.action], guard = admission[plan.admission];
  if (!Number.isInteger(command) || !Number.isInteger(guard)) throw invalid();
  const steps: SetupStep[] = [];
  if (api) {
    // The final step uses the sign bit of the WebAssembly i32 result.
    let mask = api.setupFlowMask(command, guard, +plan.comfyPython, +plan.toolkitPython, +plan.helpers,
      +plan.gpu, +plan.models, +plan.h3, +plan.background) >>> 0;
    for (let step = 1; mask; step++, mask >>>= 1) if (mask & 1) steps.push(step);
  } else {
    for (const step of bootstrap(plan, command, guard)) if (step !== 0) steps.push(step);
  }
  if (!steps.length || steps.some((x, i) => !Number.isInteger(x) || x < 1 || x > SetupStep.Finish || (i && x <= steps[i - 1]))
      || (command === 1 ? steps.length !== 1 || steps[0] !== 1
        : steps.at(-1) !== SetupStep.Finish || steps[0] !== (guard ? guard + 1 : SetupStep.Git))) throw invalid();
  return steps;
}

export enum PythonStep { Portable = 1, System, Bootstrap, UsePortable, UseSystem, Unavailable }
export function pythonStep(stage: PythonStep, match: boolean, more: boolean, supported: boolean): PythonStep {
  const step = api ? api.setupPython(stage, +match, +more, +supported)
    : stage === 3 ? match ? 4 : 6 : match ? stage === 1 ? 4 : 5 : more ? 2 : supported ? 3 : 6;
  if (step < 2 || step > 6 || (stage === 3 && step !== 4 && step !== 6)) throw invalid();
  return step;
}

export enum ArchiveStep { Hold, Publish, Preserve, Quarantine, Restore, Commit }
export function archiveStep(stage: 'home' | 'stage' | 'verify' | 'recover',
  a: boolean, b: boolean, c: boolean, d = false): ArchiveStep {
  if (api) return api.setupArchive(['home', 'stage', 'verify', 'recover'].indexOf(stage), +a, +b, +c, +d);
  switch (stage) {
    case 'home': return !a ? 1 : b || c ? 2 : 0;
    case 'stage': return !a || !b || !c ? 0 : d ? 2 : 1;
    case 'verify': return !a || !b ? 0 : c ? 5 : 3;
    case 'recover': return a && b && c && d ? 4 : 0;
  }
}

export function planCheckout(name: string, gpuSkip: boolean, selected: boolean, declared: boolean,
  exists: () => boolean, independent: () => boolean) {
  const patch = name === 'ComfyUI-DaSiWa-Nodes' ? 1 : name === 'Umbra-Nodes' ? 2 : 0;
  function choose(path = 0, owner = 0) {
    return api ? api.setupCheckout(+gpuSkip, +selected, +declared, path, owner, patch)
      : gpuSkip ? 1 : !selected ? 2 : declared ? 3 + patch : !path ? 6 : path === 1 ? 7
        : !owner ? 8 : owner === 1 ? 9 : 10 + patch;
  }
  let op = choose();
  if (op === 6) op = choose(exists() ? 2 : 1);
  if (op === 8) op = choose(2, independent() ? 2 : 1);
  const action = ([null, 'gpu', 'skip', 'managed', 'managed', 'managed', null, 'clone', null, 'foreign',
    'update', 'update', 'update'] as const)[op];
  if (!action) throw invalid();
  return { action, patch: (op === 4 || op === 11) ? 'dasiwa' : (op === 5 || op === 12) ? 'umbra' : 'none' } as const;
}

const outcomes = ['managed', 'ordinary', 'git', 'patch', 'dependencies', 'builder', 'readiness'] as const;
export function nodeResult(kind: typeof outcomes[number], required: boolean, targeted: boolean, success = false) {
  const result = api ? api.setupNodeResult(outcomes.indexOf(kind), +required, +targeted, +success)
    : success ? 0 : kind === 'ordinary' && !targeted && !required ? 1 : kind === 'patch' ? required ? 3 : 0
      : kind === 'dependencies' && !required ? 1 : 2;
  if (result < 0 || result > 3) throw invalid();
  return { failed: result >= 2, skip: result === 1 || result === 2 };
}
export function syncBundled(targeted: boolean) {
  return api ? api.setupNodeGate(0, +targeted, 0, 0, 0) === 1 : !targeted;
}
export function nodeConflict(iris: boolean, conflicting: boolean, missing: boolean) {
  const result = api ? api.setupNodeGate(1, 0, +iris, +conflicting, +missing)
    : iris && conflicting ? 1 : missing ? 2 : 0;
  return (['ok', 'iris', 'undeclared'] as const)[result];
}
export function nodesFailed(targeted: boolean, bundle: boolean, helper: boolean, failed: boolean) {
  return api ? api.setupNodeGate(2, +targeted, +bundle, +helper, +failed) !== 0
    : !helper || failed || (!targeted && !bundle);
}

const helperActions = ['discover', 'create', 'locate', 'pip', 'reuse', 'path', 'install', 'verify'] as const;
type HelperAction = typeof helperActions[number];

export function prepareHelpers(actions: Record<HelperAction, () => boolean>) {
  let step = 1;
  while (step <= helperActions.length) {
    const action = helperActions[step - 1];
    const ok = actions[action]();
    const next: number = api ? api.setupHelpers(step, +ok)
      : step === 1 ? ok ? 3 : 2 : step === 5 ? ok ? 9 : 6 : !ok ? 0 : step === 8 ? 10 : step + 1;
    if (next === 0 && !ok) return false;
    if (next === 9 && action === 'reuse' && ok) return 'reused';
    if (next === 10 && action === 'verify' && ok) return 'publish';
    if (next <= step || next > helperActions.length) throw invalid();
    step = next;
  }
  throw invalid();
}

const commandsRequired = ['git', 'curl', 'tar'] as const;
export function missingCommand(has: (command: string) => boolean) {
  let step = 1;
  while (step <= commandsRequired.length) {
    const command = commandsRequired[step - 1];
    const present = has(command);
    const next = api ? api.setupMaintenance(0, step, +present, 0) : present ? step + 1 : 0;
    if (next === 0) return command;
    if (next !== step + 1 || !present) throw invalid();
    step = next;
  }
}

export function maintenanceRuntime(directory: string | null, python: (path: string) => string | null, toolkit: boolean) {
  const py = directory && python(directory);
  const code = api ? api.setupMaintenance(1, +!!directory, +!!py, +toolkit)
    : !directory ? 1 : !py ? 2 : toolkit ? 3 : 4;
  if (code === 1 || code === 2) return { failure: code === 1 ? 'tool' : 'venv' } as const;
  if (!directory || !py || code !== (toolkit ? 3 : 4)) throw invalid();
  return { toolDir: directory, py, toolkit: code === 3 } as const;
}

export function selectedTool<T>(rows: readonly T[], input: string): T | undefined {
  const number = /^[1-9][0-9]{0,8}$/.test(input) ? Number(input) : 0;
  const index = api ? api.setupMaintenance(2, number, rows.length, 0) : number <= rows.length ? number : 0;
  if (index && index !== number) throw invalid();
  return index ? rows[index - 1] : undefined;
}

export function installSage(wheel: boolean, run: (recipe: 'wheel' | 'source' | 'package') => boolean) {
  const recipes = ['wheel', 'source', 'package'] as const;
  let last = 0;
  for (;;) {
    const next = api ? api.setupMaintenance(3, +wheel, last, 0)
      : wheel ? last ? 0 : 1 : !last ? 2 : last === 2 ? 3 : 0;
    if (!next) return false;
    if (next <= last || next > recipes.length || wheel !== (next === 1)) throw invalid();
    if (run(recipes[next - 1])) return true;
    last = next;
  }
}

export function verifiedSage(status: number | null, output: string) {
  const ready = output.split(/\r?\n/).includes('SAGEATTENTION_LTX2_OK');
  return api ? api.setupMaintenance(4, +(status === 0), +ready, 0) === 1 : status === 0 && ready;
}
