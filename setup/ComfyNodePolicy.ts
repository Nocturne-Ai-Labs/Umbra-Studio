import { nodeDependency, setupRules as api } from './DependencyPolicy';
import { nodeResult, planCheckout } from './SetupFlow';

const invalid = () => new Error('Invalid ComfyUI setup decision. Rebuild or repair Studio before retrying.');
type Plan = { index: number; skipGpu: boolean; selected: boolean; required: boolean };
type Named = { name: string };
type Family<T> = { customNodes: readonly T[] };
type Patch = ReturnType<typeof planCheckout>['patch'];

let pointer = 0, capacity = 0;
// Link declarations by reviewed installer ordinal, once per setup pass.
// Preserve duplicate family requirements and their exact readiness order.
// Never send a command, checkout path or arbitrary manifest string to WASM.
export function bindComfyNodes<N extends Named, T extends Named>(
  installers: readonly N[], plans: readonly Plan[], families: readonly Family<T>[],
) {
  const declarations = families.flatMap(feature => feature.customNodes);
  if (plans.length > installers.length || declarations.length > 64 * 64) throw invalid();
  if (plans.some(({ index }, i) => !Number.isInteger(index) || index < 0 || index >= installers.length
      || (i > 0 && index <= plans[i - 1].index))) throw invalid();
  if (!api) {
    // First source checkout, before building the embedded rules.
    return plans.map(plan => {
      const node = installers[plan.index];
      return { ...plan, node, requirements: declarations.filter(item => item.name === node.name), failedCheckout: false };
    });
  }
  const start = plans.length + installers.length;
  const length = start + declarations.length;
  if (capacity < length) {
    capacity = 2 ** Math.ceil(Math.log2(Math.max(64, length)));
    pointer = api.blood_alloc(4 * capacity, 16);
    if (!pointer) throw invalid();
  }
  const fields = new Uint32Array(api.memory.buffer, pointer, length);
  fields.fill(0);
  const installed = new Map(installers.map((node, i) => [node.name, i + 1]));
  plans.forEach(({ index }, i) => {
    fields[i] = index + 1;
  });
  declarations.forEach((item, i) => { fields[start + i] = installed.get(item.name) ?? 0; });
  if (api.comfySetupBatch(pointer, length, plans.length, installers.length) !== 1) throw invalid();
  return plans.map((plan, i) => {
    const node = installers[plan.index];
    const requirements: T[] = [];
    for (let next = fields[i]; next;) {
      const declaration = declarations[next - 1];
      if (!declaration || declaration.name !== node.name) throw invalid();
      requirements.push(declaration);
      const link = fields[start + next - 1];
      if (link && link <= next) throw invalid();
      next = link;
    }
    return { ...plan, node, requirements, failedCheckout: false };
  });
}

type CheckoutIO = {
  exists(): boolean; independent(): boolean;
  skipped(gpu: boolean): void; managed(patch: Patch): void; clone(): void; foreign(): void;
  configure(): void; installed(): void; fetch(): void; update(patch: Patch): void; updated(): void;
  error(ordinary: boolean, error: unknown): void;
};
const checkouts = ['gpu', 'skip', 'managed', 'clone', 'foreign', 'update'] as const;
enum Checkout { Start, Gpu, Skip, Managed, Clone, Foreign, Configure, Installed, Fetch, Update, Updated, Done }

function nextCheckout(action: number, step: Checkout): Checkout {
  if (api) return api.comfySetupCheckout(action, step);
  switch (step) {
    case Checkout.Start: return action;
    case Checkout.Managed:
    case Checkout.Clone: return Checkout.Configure;
    case Checkout.Configure: return action === 4 ? Checkout.Installed : action === 6 ? Checkout.Fetch : Checkout.Done;
    case Checkout.Fetch: return Checkout.Update;
    case Checkout.Update: return Checkout.Updated;
    default: return Checkout.Done;
  }
}

export function checkoutComfyNode(row: Plan & { node: Named; requirements: unknown[] }, targeted: boolean, io: CheckoutIO) {
  let kind: 'git' | 'managed' | 'ordinary' = 'git';
  try {
    const plan = planCheckout(row.node.name, row.skipGpu, row.selected, !!row.requirements.length,
      io.exists, io.independent);
    const action = checkouts.indexOf(plan.action) + 1;
    let step = Checkout.Start;
    for (;;) {
      const next = nextCheckout(action, step);
      if (next <= step || next > Checkout.Done) throw invalid();
      step = next;
      switch (step) {
        case Checkout.Gpu:
        case Checkout.Skip: io.skipped(step === Checkout.Gpu); break;
        case Checkout.Managed: kind = 'managed'; io.managed(plan.patch); break;
        case Checkout.Clone: kind = 'ordinary'; io.clone(); break;
        case Checkout.Foreign:
          kind = 'ordinary';
          io.foreign();
          return nodeResult(kind, row.required, targeted);
        case Checkout.Configure: io.configure(); break;
        case Checkout.Installed: io.installed(); break;
        case Checkout.Fetch: io.fetch(); break;
        case Checkout.Update: io.update(plan.patch); break;
        case Checkout.Updated: io.updated(); break;
        case Checkout.Done: return { skip: false, failed: false };
        default: throw invalid();
      }
    }
  } catch (error) {
    io.error(kind === 'ordinary', error);
    return nodeResult(kind, row.required, targeted);
  }
}

type DependencyIO<T> = {
  exists(): boolean; complete(): boolean;
  missing(required: boolean): void; incomplete(): void;
  patch(variant: 'dasiwa' | 'umbra'): void; patchError(error: unknown): void;
  install(force: boolean): boolean; warn(): void;
  build(): boolean; buildError(): void;
  inspect(requirement: T): Promise<boolean>;
};
const dependencies = ['skip', 'hold', 'missing', 'warn', 'incomplete', 'requirements', 'dasiwa', 'umbra', 'worldmirror'] as const;
enum Step { Missing = 2, Warn, Incomplete, DaSiWa, Umbra, Install, Build, Inspect, Optional, BuildFailed, Done }
const failed = 16;

function nextDependency(gate: number, state: number, required: boolean, targeted: boolean, success: boolean, remaining: number) {
  if (api) return api.comfySetupNode(gate, state, +required, +targeted, +success, remaining);
  // Before the first native build keep the same preflight, diagnostics
  // and optional failure policy. A patch error can never hide diagnostics.
  const step = state & 15;
  let held = state & failed;
  if (!step) return [Step.Done, failed | Step.Done, failed | Step.Missing, Step.Warn,
    failed | Step.Incomplete, Step.Install, Step.DaSiWa, Step.Umbra, Step.Install][gate];
  if (step === Step.DaSiWa || step === Step.Umbra) {
    return Step.Install | (nodeResult('patch', required, targeted, success).failed ? failed : held);
  }
  if (step === Step.Install) {
    const result = nodeResult('dependencies', required, targeted, success);
    if (result.skip) return result.failed ? failed | Step.Done : held | Step.Optional;
    if (gate === 8) return held | Step.Build;
  }
  if (step === Step.Build && !success) return failed | Step.BuildFailed;
  if (step === Step.Inspect && !success) held = failed;
  return held | (step >= Step.Install && step <= Step.Inspect && remaining ? Step.Inspect : Step.Done);
}

export async function checkComfyNode<T>(
  row: Plan & { node: Named; requirements: T[]; failedCheckout: boolean }, targeted: boolean, io: DependencyIO<T>,
) {
  const dependency = nodeDependency(row.node.name, row.skipGpu, row.selected, row.required,
    row.failedCheckout, targeted, io.exists, io.complete);
  const gate = dependencies.indexOf(dependency);
  let state = 0, success = true, index = 0;
  for (;;) {
    const next = nextDependency(gate, state, row.required, targeted, success, row.requirements.length - index);
    const step = next & 15;
    if (step <= (state & 15) && step !== Step.Inspect) throw invalid();
    state = next;
    switch (step) {
      case Step.Missing:
      case Step.Warn: io.missing(step === Step.Missing); break;
      case Step.Incomplete: io.incomplete(); break;
      case Step.DaSiWa:
      case Step.Umbra:
        try { io.patch(step === Step.Umbra ? 'umbra' : 'dasiwa'); }
        catch (error) { success = false; io.patchError(error); }
        break;
      case Step.Install: success = io.install(targeted); break;
      case Step.Build: success = io.build(); break;
      case Step.Inspect:
        if (index >= row.requirements.length) throw invalid();
        success = await io.inspect(row.requirements[index++]);
        break;
      case Step.Optional: io.warn(); break;
      case Step.BuildFailed: io.buildError(); break;
      case Step.Done: return !!(state & failed);
      default: throw invalid();
    }
  }
}

// Each pin is an index into the reviewed manifest. Only ancestry facts
// enter the rule. Sorting by commit date cannot establish ancestry.
export function managedPin(commits: readonly string[], contains: (ancestor: string, descendant: string) => boolean) {
  if (!commits.length || commits.length > 64 * 64) return;
  if (!api) {
    // A cold source setup must also avoid quadratic Git process launches.
    let winner = 0;
    for (let i = 1; i < commits.length; i++) if (!contains(commits[i], commits[winner])) winner = i;
    for (let i = 0; i < winner; i++) if (!contains(commits[i], commits[winner])) return;
    return commits[winner];
  }
  const probe = 1 << 25;
  let state = api.comfySetupPins(commits.length, 0, 0);
  for (let remaining = 2 * commits.length; state & probe; --remaining) {
    const ancestor = state & 4095, candidate = (state >>> 12) & 4095;
    if (remaining <= 0 || ancestor >= commits.length || candidate >= commits.length || candidate === ancestor) throw invalid();
    state = api.comfySetupPins(commits.length, state, +contains(commits[ancestor], commits[candidate]));
  }
  if (state < 0 || state > commits.length) throw invalid();
  return commits[state - 1];
}

export enum ManagedAction { Reuse = 1, Fetch, Incompatible, Diverged, Prepare, Verify, Dirty, Changed, Checkout }
export function managedStep(stage: 'existing' | 'target' | 'local' | 'revision',
  cloned: boolean, a: boolean, b = false): ManagedAction {
  const op = ['existing', 'target', 'local', 'revision'].indexOf(stage);
  if (api) {
    const result = api.comfySetupManaged(op, +cloned, +a, +b);
    if (result < [1, 3, 6, 8][op] || result > [2, 6, 7, 9][op]) throw invalid();
    return result;
  }
  switch (stage) {
    case 'existing': return a && b ? ManagedAction.Reuse : ManagedAction.Fetch;
    case 'target': return !a ? ManagedAction.Incompatible : cloned ? ManagedAction.Verify
      : b ? ManagedAction.Prepare : ManagedAction.Diverged;
    case 'local': return a ? ManagedAction.Verify : ManagedAction.Dirty;
    case 'revision': return a ? ManagedAction.Checkout : ManagedAction.Changed;
  }
}

export function umbraNodeSource(managed: boolean, payload: () => boolean, git: () => boolean, exists: () => boolean) {
  const files = !managed && payload();
  const repo = files && git();
  const present = !managed && !repo && exists();
  const step = api ? api.comfySetupSource(0, +managed, +files, +repo, +present)
    : managed ? 1 : repo ? 2 : present ? 3 : 4;
  if (step < 1 || step > 4) throw invalid();
  return (['managed', 'update', 'preserve', 'clone'] as const)[step - 1];
}

export function comfyRequirement(name: string, present: boolean, python: boolean, pip: boolean) {
  const dasiwa = name === 'ComfyUI-DaSiWa-Nodes';
  const step = api ? api.comfySetupSource(1, +present, +python, +pip, +dasiwa)
    : !present ? 1 : !python ? 2 : !pip ? 3 : dasiwa ? 4 : 5;
  if (step < 1 || step > 5) throw invalid();
  return (['skip', 'python', 'pip', 'dasiwa', 'ordinary'] as const)[step - 1];
}
