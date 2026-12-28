import { readComfyInputChoices } from '../../shared/umbra-ui/comfyInputChoices';
import { runBlood } from './BloodSession';

type PromptNode = { class_type: string; inputs: Record<string, unknown>; _meta?: Record<string, unknown> };
type Graph = Record<string, unknown>;
type Family = 'anima' | 'wulver';
type Stack = {
  nodeType: string;
  role: string;
  nodes: { id: string, tag: number, title: string }[];
  invalid: number;
};

function isNode(value: unknown): value is PromptNode {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && typeof (value as PromptNode).class_type === 'string'
    && !!(value as PromptNode).inputs && typeof (value as PromptNode).inputs === 'object';
}

const families = {
  anima: {
    label: 'Anima 3.8B', role: 'lora_stack', loader: 'Anima38LoRALoaderModelOnly',
    missing: 'Anima 3.8B LoRA bridge is missing. Install ComfyUI-Anima-3.8B-LoRA-Bridge through Umbra Setup, then restart managed ComfyUI.',
  },
  wulver: {
    label: 'Wulver', role: 'wulver_lora_stack', loader: 'LoraLoaderModelOnly',
    missing: 'Native model-only LoRA loading is missing. Update managed ComfyUI through Umbra Setup, then restart it.',
  },
};
const tag = /<lora:([^:>]+)(?::([^:>]*))?(?::([^:>]*))?>/gi;
const normalize = (name: string) => name.trim().replace(/\\/g, '/');
function spelling(raw: string) {
  const name = normalize(raw);
  // In Greek the final sigma can change when the extension is removed.
  const foldedStem = name.includes('Σ') ? name.replace(/\.(?:safetensors|ckpt|pt|pth|bin)$/i, '').toLowerCase() : undefined;
  return { name, folded: name.toLowerCase(), foldedStem };
}

// Graphs are private to one compilation. Never send the workflow, prompt
// body, unrelated widgets or seeds across the process boundary.
export async function applyModelLoras(graph: Graph, prompt: string): Promise<string> {
  if (!/<lora:/i.test(prompt)) return prompt;
  const nodes = Object.entries(graph);
  const anima = nodes.find(([, node]) => isNode(node) && node.class_type === 'Anima38BV2Loader');
  const loader = anima ?? nodes.find(([, node]) => isNode(node) && node._meta?.umbra_lora_adapter === 'wulver_model_only');
  if (!loader) return prompt;
  const family: Family = anima ? 'anima' : 'wulver';
  const matches = Array.from(prompt.matchAll(tag));
  if (!matches.length) return prompt;
  const tags = matches.map(match => {
    const strength = match[2] === undefined || match[2] === '' ? 1 : Number(match[2]);
    // JSON cannot carry NaN or Infinity. Use an out-of-range value so
    // validation still reports the first invalid source tag in order.
    return { name: normalize(match[1]), strength: Number.isFinite(strength) ? strength : 11 };
  });
  const plan = await runBlood<Stack>('lora-graph', {
    action: 'assemble', family, occupied: Object.getOwnPropertyNames(graph), tags,
  });
  if (plan.invalid !== -1) throw new Error(`Invalid ${families[family].label} LoRA tag: ${matches[plan.invalid][0]}`);
  let model: [string, number] = [loader[0], 0];
  for (const row of plan.nodes) {
    const entry = tags[row.tag];
    if (!entry || Object.hasOwn(graph, row.id)) throw new Error('The LoRA graph changed during compilation.');
    graph[row.id] = {
      class_type: plan.nodeType,
      inputs: { model, lora_name: entry.name, strength_model: entry.strength },
      _meta: { title: row.title, umbra_role: plan.role },
    };
    model = [row.id, 0];
  }
  if (plan.nodes.length) {
    for (const [id, node] of nodes) {
      if (id === loader[0] || !isNode(node)) continue;
      for (const [input, value] of Object.entries(node.inputs)) {
        if (Array.isArray(value) && value[0] === loader[0] && value[1] === 0) node.inputs[input] = model;
      }
    }
  }
  return prompt.replace(tag, ' ').replace(/\s+,/g, ',').replace(/,\s+/g, ', ')
    .replace(/\s{2,}/g, ' ').replace(/^[\s,]+|[\s,]+$/g, '');
}

export async function resolveModelLoras(graph: Graph, info: Record<string, unknown> | null): Promise<void> {
  const values = Object.values(graph);
  for (const family of ['anima', 'wulver'] as const) {
    const spec = families[family];
    const nodes = values.filter((node): node is PromptNode => isNode(node) && node._meta?.umbra_role === spec.role);
    if (!nodes.length) continue;
    const loader = info?.[spec.loader] as { input?: { required?: { lora_name?: unknown } } } | undefined;
    const choices = readComfyInputChoices(loader?.input?.required?.lora_name)
      ?.filter((choice): choice is string => typeof choice === 'string');
    if (!choices) throw new Error(spec.missing);
    const selected = nodes.map(node => String(node.inputs.lora_name || ''));
    const { matches } = await runBlood<{ matches: number[] }>('lora-graph', {
      action: 'resolve', family, choices: choices.map(spelling), selected: selected.map(spelling),
    });
    if (matches.length !== nodes.length) throw new Error('Invalid LoRA assignment count.');
    for (let i = 0; i < nodes.length; ++i) {
      const index = matches[i];
      if (index === -2) throw new Error(`${spec.label} LoRA "${selected[i]}" is ambiguous in ComfyUI.`);
      if (index === -1) throw new Error(`${spec.label} LoRA "${selected[i]}" is not installed in ComfyUI. Refresh the model catalog or choose another LoRA.`);
      if (typeof choices[index] !== 'string') throw new Error('Invalid LoRA assignment.');
      nodes[i].inputs.lora_name = choices[index];
    }
  }
}
