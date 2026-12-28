import { closeBloodLane, runBlood } from './BloodSession';
import { trustedSetupCore } from './SetupPlan';

// A new source checkout can bootstrap before the first core build. Do not
// mask a symlink, a damaged executable, an incompatible reply or a timeout.
export async function planSetupPolicy<T>(runtimeRoot: string, evidence: object, bootstrap: () => T): Promise<T> {
  let sourceRoot: string;
  try { sourceRoot = trustedSetupCore(runtimeRoot); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return bootstrap();
    throw error;
  }
  const lane = 'maintenance';
  try { return await runBlood<T>('setup-policy', evidence, { sourceRoot, lane }); }
  finally { await closeBloodLane('setup-policy', lane, sourceRoot); }
}

type NodeEvidence = {
  targeted: boolean; gpu: boolean; enabled: string[]; profiles: string[];
  families: {
    id: string; nodes: string[]; profiles: string[]; workflows: boolean; optional: boolean;
    optIn: boolean; installed: boolean; activated: boolean;
  }[];
  installers: { name: string; required: boolean; nvidiaOnly: boolean }[];
};
type NodePlan = {
  nodes: { index: number; skipGpu: boolean; selected: boolean; required: boolean }[];
  undeclared: string[]; iris: boolean;
};

function bootstrapNodes(input: NodeEvidence): NodePlan {
  const enabled = new Set(input.enabled);
  const required = new Set(input.families.filter(f => f.workflows && !f.optional).flatMap(f => f.nodes));
  if (!input.targeted) for (const family of input.families) {
    const iris = family.id.startsWith('iris-3b') && (family.activated || family.profiles.some(p => input.profiles.includes(p)));
    if (iris || family.workflows && !family.optional || family.optIn && family.installed) {
      for (const name of family.nodes) {
        enabled.add(name);
        if (iris) required.add(name);
      }
    }
  }
  return {
    iris: enabled.has('ComfyUI-Iris'),
    undeclared: [...required].filter(name => !input.installers.some(node => node.name === name)),
    nodes: input.installers.flatMap((node, index) => input.targeted && !enabled.has(node.name) ? [] : [{
      index, skipGpu: node.nvidiaOnly && !input.gpu, selected: node.required || enabled.has(node.name),
      required: input.targeted || node.required || required.has(node.name),
    }]),
  };
}

export async function planSetupNodes(runtimeRoot: string, evidence: NodeEvidence) {
  return planSetupPolicy(runtimeRoot, { operation: 'nodes', ...evidence }, () => bootstrapNodes(evidence));
}
