import type { ManagedFeatureRequirement, ManagedRuntimePackage } from '../setup/ManagedToolRequirements';
import type { ManagedModuleProbeStatus, ManagedFeatureStatus } from './ManagedDependencyStatus';
import { inspectionRules } from './ManagedPolicy';
import { Evidence, evidence } from './ManagedRepairPolicy';

// Bounded by the validated manifest: 64 features, each with at most
// 64 node declarations and 16 packages. Nothing references WASM memory
// while probes or file observations are pending.
const capacity = 64 * (3 + 64 + 16);
let address: number | undefined;
function plan(mode: 0 | 1 | 2, facts: number[], slots = 0) {
  const api = inspectionRules();
  if (!api) return;
  const length = slots + facts.length;
  if (length > capacity) throw new Error('Invalid managed dependency probe schedule.');
  address ??= api.blood_alloc(capacity * 4, 8);
  const page = new Uint32Array(api.memory.buffer, address, length);
  page.set(facts, slots);
  const count = api.managedObservationPlan(address, length, mode, slots);
  if (!count) throw new Error('Invalid managed dependency probe schedule.');
  return { words: page.slice(slots), count: count - 1 };
}

export function conditionalObservations(requirements: ManagedFeatureRequirement[], workflowId: string,
  apiClasses: ReadonlySet<string>) {
  const slots = new Map<string, number>();
  const entries: ManagedRuntimePackage[] = [], facts: number[] = [];
  for (const feature of requirements) {
    const selected = !!feature.workflowIds?.includes(workflowId);
    for (const dependency of feature.runtimePackages || []) {
      const branch = dependency.requiredWhen, matches = !!branch && branch.workflowId === workflowId;
      const registered = !!branch && apiClasses.has(branch.className);
      if (!slots.has(dependency.module)) slots.set(dependency.module, slots.size);
      entries.push(dependency);
      facts.push(+selected | (+matches << 1) | (+registered << 2), slots.get(dependency.module)!);
    }
  }
  const schedule = plan(0, facts, slots.size);
  const modules: string[] = schedule ? new Array(schedule.count) : [];
  if (!schedule) slots.clear();
  const selected: { entry: ManagedRuntimePackage; slot: number }[] = [];
  for (const [i, entry] of entries.entries()) {
    const flags = facts[2 * i];
    let slot = schedule?.words[2 * i];
    if (!schedule) {
      // Bootstrap only, before the first source build.
      if (!evidence(Evidence.Branch, flags & 1, !!(flags & 2), !!(flags & 4))) continue;
      if (!slots.has(entry.module)) slots.set(entry.module, slots.size + 1);
      slot = slots.get(entry.module);
    }
    if (!slot) continue;
    modules[slot - 1] = entry.module;
    selected.push({ entry, slot: slot - 1 });
  }
  return { modules, selected };
}

export function featureObservations(requirements: ManagedFeatureRequirement[], installedCommit: string) {
  const offsets: number[] = [], facts: number[] = [];
  for (const feature of requirements) {
    const nodes = feature.customNodes.length, packages = feature.runtimePackages?.length || 0;
    offsets.push(facts.length);
    facts.push(+!!feature.workflowIds?.length | (+!!feature.activationFile << 1) |
      (+!!feature.minimumComfyCommit << 2) | (+!!installedCommit << 3), nodes, packages);
    for (let i = 0; i < nodes + packages; i++) facts.push(0);
  }
  const schedule = plan(1, facts);
  return requirements.map((feature, i) => {
    const start = offsets[i], end = offsets[i + 1] ?? facts.length;
    const nodes = facts[start + 1];
    const checks = schedule?.words[start] ?? evidence(Evidence.Feature, +!!feature.workflowIds?.length,
      !!feature.activationFile, !!feature.minimumComfyCommit, !!installedCommit);
    const tasks = schedule?.words.subarray(start + 3, end)
      ?? Uint32Array.from({ length: end - start - 3 }, (_, index) => index < nodes ? 1 : 2);
    return { feature, checks, tasks };
  });
}

export type PackageObservation = {
  entry: ManagedRuntimePackage;
  probe: { status: ManagedModuleProbeStatus; detail: string };
};

export function projectPackages(observed: PackageObservation[]): ManagedFeatureStatus['runtimePackages'] {
  if (!observed.length) return [];
  const facts = observed.map(({ entry, probe }) => (probe.status === 'present' ? 1 : probe.status === 'missing' ? 2 : 0)
    | (+!!entry.requiredWhen << 2));
  const schedule = plan(2, facts);
  return observed.map(({ entry, probe: { status, detail } }, i) => {
    const branch = entry.requiredWhen;
    const flags = schedule?.words[i] ?? evidence(Evidence.Package, facts[i] & 3, !!branch);
    return { ...entry, status: flags & 1 ? 'missing' : 'unverified', moduleStatus: status,
      detail: detail + (branch && (flags & 2)
        ? ` The ${branch.workflowId} ${branch.className} branch requires it while enabled (default ${branch.defaultEnabled ? 'on' : 'off'}).` : '') };
  });
}
