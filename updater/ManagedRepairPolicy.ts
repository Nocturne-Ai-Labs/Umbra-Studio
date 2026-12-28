import { inspectionRules } from './ManagedPolicy';

// A fresh source CLI may still query idle state and configure tools before
// its first build. The bootstrap branches are unavailable to a detached
// bundle. Managed installation itself always calls repairRules().
export const enum Idle {
  CheckStudio = 1, Refresh, Running, CheckQueue, MissingQueue, Busy, CheckRoot,
  UnknownStudio, UnknownRoot, UnprovenStop, CheckMarker, Ready, UnknownMarker,
}
export function idleDecision(stage: number, a: boolean, b: boolean, c: boolean, d = false, e = false, f = false): number {
  const api = inspectionRules();
  if (api) return api.managedRepairIdle(stage, +a, +b, +c, +d, +e, +f);
  switch (stage) {
    case 0: return !a ? Idle.CheckStudio : !b || c || d ? Idle.Refresh : e || !f ? Idle.Running : Idle.CheckQueue;
    case 1: return !a || !b || !c || !d ? Idle.MissingQueue : e || f ? Idle.Busy : Idle.CheckRoot;
    case 2: return +(a && b && c);
    case 3: return +(a || (b && (c || d || e || f)));
    case 4: return !a ? Idle.UnknownStudio : !b ? c ? Idle.UnknownRoot : Idle.UnprovenStop
      : !c && d ? Idle.CheckMarker : Idle.Ready;
    case 5: return a && !b && !c ? Idle.Ready : Idle.UnknownMarker;
    default: throw new Error('Unrecognized managed idle check.');
  }
}

export const enum Plan {
  BackgroundRecipe = 2, BackgroundOnly = 4, Classes = 8, Pipelines = 16,
  Official = 32, Frontend = 64, All = 128,
}
export function planChecks(id: string, count: number, apiWorkflows: boolean, official: boolean) {
  const group = ['background-removal-compatibility', 'all-managed-dependencies', 'official-video-workflows'].indexOf(id) + 1;
  const api = inspectionRules();
  if (api) return api.managedRepairPlan(group, count, +apiWorkflows, +official);
  if (!count || (group === 3 && count !== 2)) return 0;
  if (group === 1) return 1 | Plan.BackgroundRecipe | Plan.BackgroundOnly | Plan.Classes;
  return 1 | (group === 2 ? Plan.BackgroundRecipe | Plan.Classes | Plan.All | Plan.Frontend : 0)
    | (apiWorkflows ? Plan.Pipelines : 0) | (official ? Plan.Official | Plan.Frontend : 0);
}

export const enum Evidence { Branch, Package, Feature, Receipt, Module }
export function evidence(stage: Evidence, a: number, b: boolean, c = false, d = false) {
  const api = inspectionRules();
  if (api) return api.managedEvidence(stage, a, +b, +c, +d);
  switch (stage) {
    case Evidence.Branch: return +(!!a && b && c);
    case Evidence.Package: return +(a === 2) | (b && a !== 1 ? 2 : 0);
    case Evidence.Feature: return (a ? 1 : b ? 2 : 0) | (!c ? 4 : d ? 8 : 0);
    case Evidence.Receipt: return !a ? 0 : b ? 2 : 1;
    case Evidence.Module: return +(!!a && b);
  }
}

type MenuNode = { name: string; required?: boolean };
export const enum NodeChoice { Back, All, Required, Install, Invalid, Locked, Disable, Enable }
export function managerChoice(choice: string, nodes: readonly MenuNode[], enabled: ReadonlySet<string>) {
  const api = inspectionRules();
  const key = choice === '' ? 0 : ['0', 'a', 'n', 'i'].indexOf(choice.toLowerCase());
  const index = parseInt(choice) - 1;
  const node = nodes[index];
  const active = !!node && enabled.has(node.name);
  const action: NodeChoice = api ? api.managerNode(0, key < 0 ? 4 : key, +!!node, +!!node?.required, +active)
    : key >= 0 ? key : !node ? NodeChoice.Invalid : node.required ? NodeChoice.Locked : active ? NodeChoice.Disable : NodeChoice.Enable;
  return { action, node };
}

export function managerSelection(nodes: readonly MenuNode[], action: NodeChoice, stored: readonly string[] = []) {
  const api = inspectionRules();
  const enabled = new Set(stored);
  for (const node of nodes) {
    const include = api ? api.managerNode(1, action, 0, +!!node.required, +enabled.has(node.name))
      : node.required || action === NodeChoice.All || (action !== NodeChoice.Required && enabled.has(node.name));
    if (include) enabled.add(node.name);
  }
  return [...enabled];
}

export const enum Pull { Current, Normal, DaSiWa, Umbra }
export function managerPull(name: string, behind: boolean): Pull {
  const recipe = ['ComfyUI-DaSiWa-Nodes', 'Umbra-Nodes'].indexOf(name) + 1;
  const api = inspectionRules();
  return api ? api.managerNode(2, recipe, +behind, 0, 0) : behind ? recipe + 1 : Pull.Current;
}

export function managerNodeResult(present: boolean, required: boolean, installed: boolean, confirmed = true) {
  const api = inspectionRules();
  const code = api ? api.managerNode(3, +confirmed, +present, +required, +installed)
    : !present ? required ? 1 : 0 : !installed ? required ? 2 : 3 : !confirmed && required ? 1 : 0;
  return { failure: code === 1 || code === 2, incomplete: code === 2 || code === 3 };
}

export const enum MenuAction { Exit, Install, Remove, Check, Update, Torch, Nodes, Launch, Cuda, Ignore, Invalid }
export function managerMenu(input: string, linux: boolean): MenuAction {
  const key = /^[0-8]$/.test(input) ? Number(input) : MenuAction.Invalid;
  return inspectionRules()?.managerAction(0, key, +linux, 0, 0) ?? (key === MenuAction.Cuda && !linux ? MenuAction.Ignore : key);
}

export const enum Inventory { Missing, Present, Checkout, Update }
export function managerTarget(filter: Inventory, path: string, checkout = false, update = false) {
  const api = inspectionRules();
  if (api) return !!api.managerAction(1, filter, +!!path, +checkout, +update);
  return filter === Inventory.Missing ? !path : !!path && (filter !== Inventory.Checkout || checkout)
    && (filter !== Inventory.Update || update);
}

export function cudaManager(linux: boolean, exists: (path: string) => boolean) {
  const names = ['', 'pacman', 'dnf', 'apt'] as const;
  const api = inspectionRules();
  if (!api) return linux ? names.find(name => !!name && exists('/usr/bin/' + name)) || '' : '';
  const seen = [0, 0, 0];
  for (let turn = 0; turn < 4; turn++) {
    const step = api.managerAction(2, +linux, seen[0], seen[1], seen[2]);
    if (step < 4) return names[step];
    if (step > 6 || seen[step - 4]) break;
    seen[step - 4] = exists('/usr/bin/' + names[step - 3]) ? 1 : 2;
  }
  throw new Error('Invalid CUDA package manager selection.');
}
