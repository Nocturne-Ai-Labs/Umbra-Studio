import type { UmbraVideoLoraEntry, UmbraVideoLoraFamily } from '../shared/umbra-ui/videoLoraStack';
import { runBlood } from './native/BloodSession';
import { resolveVideoChoices, videoLoraChoices } from './native/VideoChoices';

type PromptNode = { class_type: string; inputs?: Record<string, unknown>; _meta?: Record<string, unknown> };
type PromptGraph = Record<string, unknown>;

function isPromptNode(value: unknown): value is PromptNode {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const node = value as Record<string, unknown>;
  return typeof node.class_type === 'string'
    && (!node.inputs || (typeof node.inputs === 'object' && !Array.isArray(node.inputs)));
}

export async function assertUmbraUiVideoLoraStackInstalled(
  family: UmbraVideoLoraFamily,
  stack: UmbraVideoLoraEntry[],
  objectInfo: Record<string, unknown> | null,
): Promise<void> {
  if (!stack.some(item => item.family === family && item.enabled)) return;
  const choices = videoLoraChoices(objectInfo);
  const wanted = new Set(stack.map(item => item.name));
  const installed = new Set<string>();
  for (const value of choices || []) {
    const key = String(value).replace(/\\/g, '/');
    if (wanted.has(key)) installed.add(key);
  }
  const issue = await runBlood<string>('video-workflow', {
    action: 'installed', family, catalog: !!choices,
    stack: stack.map(item => ({ family: item.family, active: item.enabled, name: item.name, installed: installed.has(item.name) })),
  });
  if (issue) throw new Error(issue);
}

export async function resolveUmbraUiVideoLoraNames(
  graph: PromptGraph,
  objectInfo: Record<string, unknown> | null,
): Promise<void> {
  const nodes = Object.values(graph).filter((node): node is PromptNode =>
    isPromptNode(node) && node.class_type === 'LoraLoaderModelOnly' && typeof node.inputs?.lora_name === 'string');
  if (!nodes.length) return;
  const choices = videoLoraChoices(objectInfo) || [];
  const plan = await resolveVideoChoices(nodes.map(node => String(node.inputs!.lora_name)), choices, false);
  plan.indices.forEach((index, i) => { nodes[i].inputs!.lora_name = choices[index]; });
  if (plan.issue) throw new Error(plan.issue);
}

type VideoLoraPlan = {
  issue: string;
  insert: { id: string; source: string; title: string; index: number }[];
  rewire: { id: string; field: string; source: string }[];
};

export async function applyUmbraUiVideoLoraStack(graph: PromptGraph, family: UmbraVideoLoraFamily, stack: UmbraVideoLoraEntry[]): Promise<void> {
  if (!stack.length) return;
  const nodes = Object.entries(graph).map(([id, node]) => {
    if (!isPromptNode(node)) return { id };
    const role = node._meta?.umbra_role;
    const links = [];
    for (const [field, value] of Object.entries(node.inputs || {})) {
      if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && value[1] === 0) {
        links.push({ field, source: value[0] });
      }
    }
    return { id, role: typeof role === 'string' ? role : '', links };
  });
  const plan = await runBlood<VideoLoraPlan>('video-workflow', {
    action: 'apply', nodes, family,
    stack: stack.map(item => ({ family: item.family, active: item.enabled, name: item.name,
      stage: item.wanStage, zero: item.strength === 0 })),
  });
  for (const { id, source, title, index } of plan.insert) {
    graph[id] = {
      class_type: 'LoraLoaderModelOnly',
      inputs: { model: [source, 0], lora_name: stack[index].name, strength_model: stack[index].strength },
      _meta: { umbra_role: 'video_lora_stack', title },
    };
  }
  for (const { id, field, source } of plan.rewire) (graph[id] as PromptNode).inputs![field] = [source, 0];
  if (plan.issue) throw new Error(plan.issue);
}
