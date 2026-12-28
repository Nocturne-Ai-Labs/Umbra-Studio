import { resolve } from 'node:path';
import { generationRules } from './GenerationRules';
import { runBlood } from './BloodSession';
import type { OfficialApiGraph } from '../OfficialVideoWorkflowService';
import type { OfficialVideoBinding, OfficialVideoWorkflowId } from '../../shared/umbra-ui/officialVideoWorkflow';
import { readComfyInputChoices } from '../../shared/umbra-ui/comfyInputChoices';
import { expandComfyRuntimeInputs } from '../ComfyDynamicInputs';

const string = (value: unknown) => typeof value === 'string' ? value : '';
const message = (issue: unknown) => issue instanceof Error ? issue.message : String(issue);
async function validate(request: object): Promise<void> {
  const issue = await runBlood<string>('official-graph', request);
  if (issue) throw new Error(issue);
}

export async function applyOfficialVideoBindings(original: OfficialApiGraph, bindings: OfficialVideoBinding[]): Promise<OfficialApiGraph> {
  const graph = structuredClone(original);
  const entries = bindings.map(({ nodeId: id, inputName: name, value }) => {
    const node = graph[id];
    return { id, name, value: string(value), kind: node?.class_type ?? '', literal: typeof node?.inputs?.[name] === 'string' };
  });
  if (entries.length) await validate({ action: 'bindings', bindings: entries });
  for (const { id, name, value } of entries) graph[id].inputs[name] = value;
  return graph;
}

// Project the schema-checked UI once. A definition referenced by multiple
// instances shares one part. The native walk resolves instance paths.
function uiParts(document: unknown) {
  const api = generationRules();
  const parts: { definition: string; allowed: boolean; nodes: unknown[] }[] = [];
  function add(graph: any, depth: number, allowed: boolean, definition = ''): number {
    if (api.officialTopology(0, depth, 1, 1, 0, 0)) throw new Error('Official subgraph nesting is unsupported.');
    const index = parts.length;
    const part = { definition, allowed, nodes: [] as unknown[] };
    parts.push(part);
    for (const child of graph.definitions?.subgraphs || []) add(child, depth + 1, allowed, String(child.id));
    const links = new Map<string, any>();
    for (const entry of graph.links || []) {
      const id = String(Array.isArray(entry) ? entry[0] : entry.id);
      if (!links.has(id)) links.set(id, entry);
    }
    for (const node of graph.nodes || []) {
      const sockets = [];
      for (const port of node.inputs || []) {
        if (port.link == null) continue;
        const entry = links.get(String(port.link));
        sockets.push(!entry ? { name: port.name, missing: true } : {
          name: port.name, origin: String(Array.isArray(entry) ? entry[1] : entry.origin_id),
          slot: String(Array.isArray(entry) ? entry[2] : entry.origin_slot),
        });
      }
      part.nodes.push({ id: String(node.id), kind: node.type, inactive: node.mode === 2 || node.mode === 4,
        nested: node.subgraph ? add(node.subgraph, depth + 1, false) : 0, sockets });
    }
    return index;
  }
  add(document, 0, true);
  return parts;
}

function connection(value: unknown): value is [string, number] {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'number';
}

export async function assertOfficialApiGraph(graph: OfficialApiGraph, workflow: OfficialVideoWorkflowId, sourceUi: unknown): Promise<void> {
  const parts = uiParts(sourceUi);
  const entries = Object.entries(graph);
  const nodes = generationRules().officialTopology(9, 0, entries.length, 0, 0, 0) ? [] : entries.map(([id, node]) => {
    const kind = string(node?.class_type);
    const data = node?.inputs;
    const valid = !!data && typeof data === 'object' && !Array.isArray(data);
    if (!valid) return { id, kind, valid };
    const inputs = Object.entries(data).map(([name, value]) => connection(value)
      ? { name, edge: true, link: value[0], slot: String(value[1]), missing: Number.isInteger(value[1]) && !graph[value[0]] }
      : { name, unsafe: typeof value === 'number' && !Number.isSafeInteger(value) });
    return { id, kind, valid, inputs,
      ...(kind === 'Ref2VAVSAGatePatch' && { gate: string(data.gate_file), gated: Array.isArray(data.model),
        model: Array.isArray(data.model) ? String(data.model[0]) : '' }),
      ...(kind === 'LoraLoaderModelOnly' && { lora: string(data.lora_name), unit: data.strength_model === 1 }),
      ...(kind === 'MiniMaxH3Director' && { directorMode: string(data.mode) }),
    };
  });
  await validate({ action: 'graph', workflow, parts, nodes });
}

// Preserve JS option identity and dynamic template semantics without sending
// runtime catalogs or unrelated prompt data to the worker. Record delayed
// errors in place so earlier nodes and required ports retain precedence.
function runtimeField(graph: OfficialApiGraph, info: Record<string, any>, name: string, value: unknown, definition: any) {
  const descriptor = !!definition;
  if (connection(value) && Number.isInteger(value[1])) {
    const linked = graph[value[0]];
    const outputs = info[linked?.class_type]?.output;
    return { name, descriptor, edge: true, context: outputs?.[value[1]] === 'RGTHREE_CONTEXT',
      slot: !!linked && value[1] >= 0 && Array.isArray(outputs) && value[1] < outputs.length };
  }
  if (!descriptor) return { name, descriptor, empty: value === '' };
  try {
    const [type, bounds] = [definition[0], definition[1]];
    const options = Array.isArray(type) ? type : type === 'COMBO' && Array.isArray(bounds?.options) ? bounds.options : null;
    if (options && !options.includes(value)) return { name, descriptor, unavailable: true, text: String(value) };
    if (type !== 'INT' && type !== 'FLOAT') return { name, descriptor };
    return { name, descriptor, kind: type, stringValue: typeof value === 'string', text: string(value),
      integer: Number.isSafeInteger(value), outside: typeof value === 'number' &&
        !generationRules().officialInputRange(value, Number(bounds?.min ?? NaN), Number(bounds?.max ?? NaN)) };
  } catch (error) { return { name, descriptor, issue: message(error) }; }
}

function loraStack(data: unknown, info: Record<string, any>) {
  try {
    const stack = JSON.parse(String(data || '[]'));
    if (!Array.isArray(stack)) return { malformed: true };
    const choices = readComfyInputChoices(info.LoraLoaderModelOnly?.input?.required?.lora_name);
    return { stack: stack.map(entry => {
      try {
        if (!entry.on || entry.lora === 'None') return {};
        return { active: true, installed: !!choices?.includes(entry.lora), name: String(entry.lora) };
      } catch (error) { return { issue: message(error) }; }
    }) };
  } catch (error) { return { stackIssue: message(error) }; }
}

export async function assertOfficialApiRuntime(graph: OfficialApiGraph, info: Record<string, any> | null): Promise<void> {
  const schemas = !info ? [] : Object.entries(graph).map(([id, { class_type: kind, inputs }]) => {
    const schema = info[kind];
    if (!schema) return { id, kind, absent: true };
    try {
      const expanded = expandComfyRuntimeInputs(schema.input || {}, inputs);
      const descriptors = { ...expanded.required, ...expanded.optional };
      return { id, kind, required: Object.keys(expanded.required || {}),
        fields: Object.entries(inputs).map(([name, value]) => runtimeField(graph, info, name, value, descriptors[name])),
        ...(kind === 'DaSiWa_LTX2LoraLoader' && loraStack(inputs.stack_data, info)) };
    } catch (error) { return { id, kind, issue: message(error) }; }
  });
  await validate({ action: 'runtime', unavailable: !info, schemas });
}

function officialMedia(graph: OfficialApiGraph) {
  const media = [];
  for (const { class_type: kind, inputs } of Object.values(graph)) {
    const name = kind === 'LoadImage' ? inputs.image : kind === 'LoadAudio' ? inputs.audio
      : kind === 'DaSiWa_Watermark' ? inputs.watermark_path : undefined;
    if (typeof name === 'string') media.push({ kind, name });
    if ((kind !== 'MiniMaxH3Director' && kind !== 'LTXDirector') || typeof inputs.timeline_data !== 'string') continue;
    const timeline = JSON.parse(inputs.timeline_data);
    if (!timeline || typeof timeline !== 'object' || Array.isArray(timeline)) throw new Error('The native Director timeline is invalid. Configure it in the upstream workflow.');
    if (kind === 'MiniMaxH3Director') {
      const c = timeline.continuity;
      media.push({ kind, mode: String(inputs.mode), v3: c?.version >= 3, video: c?.source_kind === 'video',
        sourceId: !!c?.source_id, videoId: !!c?.source_video_id, continuing: c?.operation === 'continue',
        references: c?.use_references === true,
        items: (timeline.items || []).map((item: any, index: number) => {
          const slot = item.slot ?? index;
          return { kind: string(item.type), slot: slot === 0 || slot === 1 ? slot : 2, disabled: item.enabled === false,
            literal: typeof item.value === 'string', name: string(item.value) };
        }) });
      continue;
    }
    const start = Number(inputs.start_frame || 0);
    const end = start + Number(inputs.duration_frames || Number.MAX_SAFE_INTEGER);
    const overlaps = (item: any) => Number(item.start || 0) < end && Number(item.start || 0) + Number(item.length ?? 1) > start;
    const retake = timeline.retakeMode === true && timeline.retakeVideo;
    const items = [];
    for (const item of timeline.segments || []) {
      if (['image', 'video'].includes(item.type || 'image')) items.push({ kind: 'main', name: string(item.imageFile), overlaps: overlaps(item) });
    }
    // Ignore malformed inactive tracks exactly as the serializer does.
    if (!retake && inputs.override_audio !== true) {
      for (const item of timeline.audioSegments || []) items.push({ kind: 'audio', name: string(item.audioFile) });
    }
    const motion = inputs.use_custom_motion !== false;
    if (motion || (!retake && inputs.override_audio === true)) {
      for (const item of timeline.motionSegments || []) items.push({ kind: 'motion', name: string(item.videoFile), overlaps: motion && overlaps(item) });
    }
    media.push({ kind, items, retake: !!retake, name: string(retake?.imageFile || retake?.fileName),
      audioOverride: inputs.override_audio === true, motion });
  }
  return media;
}

// The worker has its own cwd. Keep an empty input root unavailable.
function stagedRoot(inputRoot: string): string {
  if (!inputRoot || inputRoot.includes('\0')) return '';
  if (process.platform === 'win32') return resolve(inputRoot);
  // POSIX realpath expands symlinks before interpreting subsequent "..".
  return inputRoot.startsWith('/') ? inputRoot : `${process.cwd()}/${inputRoot}`;
}

export async function assertOfficialStagedMedia(graph: OfficialApiGraph, inputRoot: string): Promise<void> {
  const media = officialMedia(graph);
  if (media.length) await validate({ action: 'staged', root: stagedRoot(inputRoot), media });
}

type OmniMediaReference = { kind: string; name: string };
export async function assertOmniStagedFiles(manifest: {
  segments: OmniMediaReference[];
  audio: string[];
  motion: string[];
  retake: string | null;
  nodes: OmniMediaReference[];
}, inputRoot: string): Promise<void> {
  await validate({ action: 'omni-manifest', root: stagedRoot(inputRoot), manifest });
}
