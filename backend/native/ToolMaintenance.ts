import { closeBloodLane, runBlood } from './BloodSession';
import { trustedSetupCore } from './SetupPlan';

// Source archives intentionally omit native/bin. Only the absence of the
// trusted core can select the bootstrap planner. A failed/invalid command
// must never be retried as a different installation decision.
async function decide<T>(root: string, evidence: object, bootstrap: () => T): Promise<T> {
  let sourceRoot: string;
  try { sourceRoot = trustedSetupCore(root); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return bootstrap();
    throw error;
  }
  const lane = 'installer';
  try { return await runBlood<T>('tool-maintenance', evidence, { sourceRoot, lane }); }
  finally { await closeBloodLane('tool-maintenance', lane, sourceRoot); }
}

const actions = [
  'fizgig', 'all', 'python-helpers', 'shortcuts', 'umbra-nodes', 'comfy-nodes', 'comfy-node', 'umbra-ui-models',
  'update-python-comfyui', 'update-comfyui', 'background-compatibility', 'managed-comfyui', 'update-python-aitoolkit',
  'update-aitoolkit', 'set-comfyui-version', 'update-pytorch-comfyui', 'update-pytorch-aitoolkit',
  'install-sageattention-comfyui', 'comfyui', 'aitoolkit', 'interactive',
] as const;
type Invocation = {
  action: typeof actions[number];
  admission: 'comfyui' | 'aitoolkit' | 'fizgig' | 'none';
  comfyPython: boolean; toolkitPython: boolean; helpers: boolean; gpu: boolean; background: boolean;
  models: boolean; h3: boolean;
};
const badPlan = () => new Error('Invalid tool maintenance decision. Repair the Studio installation before continuing.');

function bootstrapCommand(name: string): Invocation {
  const aliases = new Map<string, Invocation['action']>([
    ['update-fizgig', 'fizgig'], ['waifu-tagger', 'python-helpers'], ['comfy-nodes-only', 'comfy-nodes'],
    ['comfy-h3-nodes', 'comfy-node'], ['downgrade-comfyui', 'set-comfyui-version'],
    ['install-sage-attention-comfyui', 'install-sageattention-comfyui'],
  ]);
  const action = aliases.get(name) ?? actions.find(value => value === name) ?? 'interactive';
  const independent = ['python-helpers', 'shortcuts', 'umbra-ui-models'].includes(action);
  const comfy = !name || name.includes('comfy');
  return {
    action, admission: action === 'fizgig' ? 'fizgig' : independent ? 'none' : action.endsWith('aitoolkit') ? 'aitoolkit' : 'comfyui',
    comfyPython: comfy || name === 'all', toolkitPython: name.includes('aitoolkit'),
    helpers: name === 'all' || action === 'python-helpers',
    gpu: !['fizgig', 'umbra-ui-models', 'umbra-nodes'].includes(action),
    background: (comfy || name === 'umbra-nodes') && !name.startsWith('update-pytorch-')
      && !name.startsWith('install-sage') && name !== 'update-python-comfyui',
    models: name === 'comfy-nodes', h3: name === 'comfy-h3-nodes',
  };
}

export async function planToolCommand(root: string, argument?: string) {
  const name = argument?.toLowerCase() || '';
  const result = await decide(root, { operation: 'command', name }, () => bootstrapCommand(name));
  if (!actions.includes(result.action) || !['comfyui', 'aitoolkit', 'fizgig', 'none'].includes(result.admission)
      || [result.comfyPython, result.toolkitPython, result.helpers, result.gpu, result.background,
        result.models, result.h3].some(v => typeof v !== 'boolean')) throw badPlan();
  return result;
}

type InstallFacts = {
  name: string; repository: boolean; present: boolean; checkout: boolean;
  automatic: boolean; nonInteractive: boolean; update: boolean; coreOnly: boolean;
};
type InstallDecision = {
  prompt: boolean; clone: boolean; sync: 'pull' | 'check' | 'verify' | 'none';
  finish: 'core' | 'comfy' | 'toolkit'; updating: boolean;
};
export async function planToolInstall(root: string, facts: InstallFacts) {
  if (!['comfyui', 'aitoolkit'].includes(facts.name) || (facts.checkout && (!facts.present || !facts.repository))) throw badPlan();
  const plan = await decide<InstallDecision>(root, { operation: 'install', ...facts }, () => {
    const updating = facts.update && facts.present;
    return {
      updating, prompt: !facts.present && !facts.automatic && !facts.update, clone: facts.repository && !facts.checkout,
      sync: updating && facts.repository ? 'pull' : facts.checkout ? facts.nonInteractive ? 'verify' : 'check' : 'none',
      finish: facts.name === 'aitoolkit' ? 'toolkit' : facts.coreOnly ? 'core' : 'comfy',
    };
  });
  if (![plan.updating, plan.prompt, plan.clone].every(v => typeof v === 'boolean')
      || !['none', 'check', 'verify', 'pull'].includes(plan.sync) || !['core', 'comfy', 'toolkit'].includes(plan.finish)
      || (plan.clone && facts.checkout) || (plan.sync === 'pull' && !facts.update)) throw badPlan();
  return plan;
}

export async function planCoreRepair(root: string, reviewed: boolean, present: boolean, scaffold: boolean, alternate: boolean) {
  const step = await decide<'unreviewed' | 'alternate' | 'install' | 'preserve'>(root,
    { operation: 'repair', reviewed, present, scaffold, alternate },
    () => !reviewed ? 'unreviewed' : !present && alternate ? 'alternate' : !present || scaffold ? 'install' : 'preserve');
  if (!['unreviewed', 'alternate', 'install', 'preserve'].includes(step)) throw badPlan();
  return step;
}

// Pins refer to the exact reviewed checkout, never to an argument string
// supplied by a planner. Preserve duplicates, ordering and case.
export async function planComfyPins(root: string, text: string) {
  const entries = text.split(/\r?\n/).map(line => line.trim());
  const pins = await decide(root, { operation: 'pins', entries }, () => entries.flatMap((line, index) => {
    const match = line.match(/^(comfy-aimdo|comfyui-(?:frontend-package|workflow-templates|embedded-docs))\b[^\s#;]*/i);
    return match ? [{ index, length: match[0].length, frontend: match[1].toLowerCase() !== 'comfy-aimdo' }] : [];
  }));
  const runtime: string[] = [], frontend: string[] = [];
  let last = -1;
  for (const pin of pins) {
    const { index, length } = pin;
    if (!Number.isInteger(index) || index <= last || index >= entries.length || !Number.isInteger(length)
        || length < 1 || length > entries[index].length || typeof pin.frontend !== 'boolean') throw badPlan();
    (pin.frontend ? frontend : runtime).push(entries[index].slice(0, length));
    last = index;
  }
  return { runtime, frontend };
}

export async function planManagerInventory(root: string, names: string[], searches: string[][]) {
  const entries = names.map(s => s.toLowerCase());
  const patterns = searches.map(list => list.map(s => s.toLowerCase()));
  const positions = await decide(root, { operation: 'inventory', entries, patterns }, () => patterns.map(list => {
    for (const pattern of list) {
      const found = entries.findIndex(name => name.includes(pattern));
      if (found >= 0) return found;
    }
    return -1;
  }));
  if (!Array.isArray(positions) || positions.length !== patterns.length ||
      positions.some(i => !Number.isInteger(i) || i < -1 || i >= entries.length)) throw badPlan();
  return positions.map(i => i < 0 ? null : names[i]);
}

export async function planCudaWheel(root: string, html: string) {
  const version = await decide(root, { operation: 'cuda', name: html }, () => {
    const matches = html.match(/cu\d{3}/g);
    return matches ? matches.reduce((n, item) => Math.max(n, Number(item.slice(2))), 0) : 121;
  });
  if (!Number.isInteger(version) || version < 0 || version > 999) throw badPlan();
  return 'cu' + version;
}

type UpdateStatus = 'error checking' | 'update available' | 'up to date';
export async function planManagerUpdates(root: string, statuses: (string | null)[]) {
  // Empty means the command failed. Even empty successful stdout gets a prefix.
  const entries = statuses.map(status => status === null ? '' : ' ' + status);
  const results = await decide<UpdateStatus[]>(root, { operation: 'updates', entries },
    () => entries.map(value => !value ? 'error checking' : value.includes('behind') ? 'update available' : 'up to date'));
  if (!Array.isArray(results) || results.length !== entries.length ||
      results.some(value => !['error checking', 'update available', 'up to date'].includes(value))) throw badPlan();
  return results;
}

export function toolRevisionIsCommit(ref: string, probe: (args: string[]) => { status: number | null; stdout: string | null }): boolean {
  // Never use the ignore-errors shell helper to authorize checkout removal.
  const result = probe(['rev-parse', '--verify', '--quiet', '--end-of-options', ref + '^{commit}']);
  return result.status === 0 && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(result.stdout?.trim() || '');
}
