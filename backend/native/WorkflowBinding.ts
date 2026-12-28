import { runBlood } from './BloodSession';

type Selector = {
  id: string; kind: string; label: string; defaultValue: string;
  nodeId: string; inputName: string; required: boolean;
};
type Input = { field: string; value: string };
type Plan = {
  values: Input[];
  model: Record<string, string>;
  writes: (Input & { id: string })[];
  loaders: { id: string; kind: string; dropDevice: boolean }[];
};

// Descriptors can also contain thousands of catalog options. A binding only
// needs the selected value and the loader's existing CLIP input filenames.
export async function bindWorkflow(
  descriptors: Selector[], resources: Record<string, string>, model: string, name: string,
  graph?: Record<string, any>, check = false,
) {
  const selectors = descriptors.map(({ id, kind, label, defaultValue, nodeId, inputName, required }) =>
    ({ id, kind, label, defaultValue, nodeId, inputName, required }));
  const clipIds = new Set(selectors.filter(sel => sel.kind === 'text_encoder').map(sel => sel.nodeId));
  const clips = graph ? Array.from(clipIds, id => {
    const node = graph[id];
    const inputs = Object.entries(node?.inputs || {}).filter(([key]) => key.startsWith('clip_name'))
      .map(([field, value]) => ({ field, value: String(value || '') }));
    return { id, kind: String(node?.class_type || ''), inputs };
  }) : [];
  const plan = await runBlood<Plan>('workflow-bind', {
    model, name, selectors, apply: !!graph, check, clips,
    values: Object.entries(resources).map(([field, value]) => ({ field, value })),
  });
  if (graph) {
    for (const { id, field, value } of plan.writes) {
      const node = graph[id];
      if (!Object.hasOwn(graph, id) || !node || typeof node !== 'object') continue;
      if (!node.inputs || typeof node.inputs !== 'object' || Array.isArray(node.inputs)) node.inputs = {};
      node.inputs[field] = value.trim().slice(0, 4096);
    }
    for (const { id, kind, dropDevice } of plan.loaders) {
      if (!Object.hasOwn(graph, id)) continue;
      const node = graph[id];
      node.class_type = kind;
      if (dropDevice && node.inputs && typeof node.inputs === 'object') delete node.inputs.device;
    }
  }
  return { model: plan.model, values: Object.fromEntries(plan.values.map(({ field, value }) => [field, value])) };
}
