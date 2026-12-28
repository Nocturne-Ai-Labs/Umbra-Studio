import { generationRules } from './GenerationRules';
import { readComfyInputChoices } from '../../shared/umbra-ui/comfyInputChoices';
import { isOfficialVideoWorkflowId, type OfficialVideoWorkflowId } from '../../shared/umbra-ui/officialVideoWorkflow';

const pageSize = 65536;
let pagePointer: number | undefined;
let optionPointer: number | undefined;
let optionBytes: Uint8Array | undefined;
const fields = { node: 0, descriptor: 1, mode: 2, route: 3 };
export function officialToken(value: unknown, field: keyof typeof fields) {
  if (typeof value !== 'string' || !value.length || value.length > 64) return 0;
  const api = generationRules();
  optionPointer ??= api.blood_alloc(64, 16);
  if (optionBytes?.buffer !== api.memory.buffer) optionBytes = new Uint8Array(api.memory.buffer, optionPointer, 64);
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code > 127) return 0;
    optionBytes[i] = code;
  }
  return api.officialSocket(optionPointer, value.length, fields[field]);
}

const exportIssues = [
  '', 'Non-finite numeric token.',
  'Numeric precision was lost before import. No fraction will be rounded into an integer.',
  'Unsafe numeric precision. Preserve decimal seed strings or use a fixed safe native seed.',
];

// Keep only one 64 KiB page in WASM. An import may yield after a page,
// so carry the nine scanner words privately across asynchronous turns.
export async function parseOfficialImport(text: unknown, label: string): Promise<unknown> {
  if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > 16 * 1024 * 1024) {
    throw new Error(label + ' must be a native JSON export of at most 16 MiB.');
  }
  try {
    const raw = Buffer.from(text);
    const api = generationRules();
    const state = new Uint32Array(9);
    const header = pagePointer ??= api.blood_alloc(pageSize + 48, 16);
    for (let offset = 0; offset < raw.length; offset += pageSize) {
      const size = Math.min(pageSize, raw.length - offset);
      const words = new Uint32Array(api.memory.buffer, header, state.length);
      const page = new Uint8Array(api.memory.buffer, header + 48, size);
      const last = offset + size === raw.length;
      try {
        words.set(state);
        page.set(raw.subarray(offset, offset + size));
        let from = 0;
        while (true) {
          const candidate = api.officialLex(header, state.length, header + 48, size, offset, from, +last);
          if (!candidate) break;
          if (candidate > 2) throw new Error('Invalid native export scanner state.');
          const value = Number(raw.toString('ascii', words[1], words[2]));
          const error = api.officialDigits(candidate, value);
          if (error) throw new Error(exportIssues[error]);
          from = words[2] - offset;
        }
        state.set(words);
      } finally {
        words.fill(0);
        page.fill(0);
      }
      if (!last && (offset + size) % (8 * pageSize) === 0) await new Promise<void>(resolve => setImmediate(resolve));
    }
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (error) {
    throw new Error(label + ': ' + (error instanceof Error ? error.message : String(error)));
  }
}

const topologyErrors = [
  '', 'Official workflow contains invalid nested graph data.',
  'Official workflow contains an invalid node or link ID.',
  'Official workflow contains invalid or duplicate nodes.',
  'Official workflow contains invalid connection slots.',
  'Official workflow contains invalid connections.',
  'Official workflow topology targets a missing native input slot.',
  'Official workflow contains duplicate subgraph definitions.',
];
const topologyStages = { graph: 0, id: 1, node: 2, port: 3, link: 4, slot: 5, definition: 6 };
function topology(stage: keyof typeof topologyStages, kind: number, a: number, b = 0, c = 0) {
  const issue = generationRules().officialTopology(topologyStages[stage], kind, a, b, c, 0);
  if (issue) throw new Error(topologyErrors[issue]);
}

function nativeInputs(values: any[] = [], type = '') {
  const kind = officialToken(type, 'node');
  const api = generationRules();
  const ports = (values || []).filter(input => api.officialTopology(7, kind, +!!input.widget,
    input.link === null ? 1 : input.link === undefined ? 2 : 0,
    +!!input.label, +(input.name === 'audio_vae' && input.type === 'VAE')));
  // Native UI may reorder a small set of sockets. Use the host's locale
  // order only when Blood confirms their names identify slots uniquely.
  if (kind === 2 && api.officialTopology(8, kind, ports.length, new Set(ports.map(p => p.name)).size, 0, 0)) {
    ports.sort((a, b) => a.name.localeCompare(b.name));
  }
  return ports;
}

function id(value: unknown) {
  topology('id', typeof value === 'string' ? 1 : typeof value === 'number' ? 2 : 0,
    typeof value === 'string' ? value.length : 0, +Number.isSafeInteger(value));
  return String(value);
}
const ids = (values?: unknown[] | null) => [...new Set((values || []).map(id))].sort();
function ports(values: any[] = [], boundary = false) {
  return (values || []).map(port => {
    topology('port', 0, +(typeof port?.name === 'string'));
    return boundary ? { id: port.id, name: port.name, type: port.type, links: ids(port.linkIds) }
      : { name: port.name, type: port.type, link: port.link == null ? null : id(port.link), links: ids(port.links) };
  });
}

export function officialUiTopology(document: any): string {
  if (!Array.isArray(document?.nodes) || !Array.isArray(document?.links)) throw new Error('The native serializer did not return an editable ComfyUI workflow.');
  const graphs: any[] = [], definitionIds = new Set<string>();
  let count = 0;
  const walk = (value: any, scope: string, depth: number) => {
    topology('graph', depth, +Array.isArray(value?.nodes), +Array.isArray(value?.links));
    const targets = new Map<string, { inputs: any[]; normalized: Map<any, number> }>();
    const nodes = value.nodes.map((node: any) => {
      const key = id(node?.id);
      topology('node', 0, +(typeof node.type === 'string' && !!node.type), +targets.has(key), ++count);
      if (node.subgraph) walk(node.subgraph, scope + '/node:' + key, depth + 1);
      const visible = nativeInputs(node.inputs, node.type);
      const normalized = new Map<any, number>();
      visible.forEach((input, index) => { if (!normalized.has(input)) normalized.set(input, index); });
      targets.set(key, { inputs: node.inputs, normalized });
      return { id: key, type: node.type, inputs: ports(visible), outputs: ports(node.outputs) };
    }).sort((a: any, b: any) => a.id.localeCompare(b.id));
    const links = value.links.map((link: any) => {
      const parts = Array.isArray(link) ? link : [link.id, link.origin_id, link.origin_slot, link.target_id, link.target_slot, link.type];
      topology('link', 0, parts.length, +Number.isSafeInteger(parts[2]), +Number.isSafeInteger(parts[4]));
      const target = targets.get(String(parts[3]));
      let slot = parts[4];
      if (target) {
        const input = target.inputs?.[slot];
        slot = input ? target.normalized.get(input) ?? -1 : -1;
        topology('slot', 0, +(slot >= 0));
      }
      return [id(parts[0]), id(parts[1]), parts[2], id(parts[3]), slot, parts[5]];
    }).sort((a: any[], b: any[]) => a[0].localeCompare(b[0]));
    graphs.push({ scope, nodes, links, inputs: ports(value.inputs, true), outputs: ports(value.outputs, true),
      inputNode: value.inputNode?.id == null ? null : id(value.inputNode.id), outputNode: value.outputNode?.id == null ? null : id(value.outputNode.id) });
    for (const definition of value.definitions?.subgraphs || []) {
      const key = id(definition?.id);
      topology('definition', 0, +definitionIds.has(key));
      definitionIds.add(key);
      walk(definition, 'definition:' + key, depth + 1);
    }
  };
  walk(document, 'root', 0);
  return JSON.stringify(graphs.sort((a, b) => a.scope.localeCompare(b.scope)));
}

const gate = 'fasth3_vsa_gate.safetensors';
const turbo = 'minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors';
export function officialReadiness(id: OfficialVideoWorkflowId, nodeTypes: string[], info: Record<string, any> | null,
  managed: boolean, issues: string[] = []) {
  const api = generationRules();
  const installed = (type: string, field: string, file: string) =>
    !!readComfyInputChoices(info?.[type]?.input?.required?.[field])?.includes(file);
  const vsa = id === 'h3-vsa';
  const flags = api.officialReadiness(0, vsa ? 2 : 1, +managed, +!!info,
    +(vsa && installed('Ref2VAVSAGatePatch', 'gate_file', gate)),
    +(vsa && installed('LoraLoaderModelOnly', 'lora_name', turbo)));
  if (flags & 1) issues.push('Official workflows require an owned ComfyUI process or an explicit verified local test session. Unbound runtimes are held.');
  if (flags & 2) issues.push('Managed ComfyUI catalogs are unavailable. Open its workspace, then refresh readiness.');
  const requiredRuntimeNodes: string[] = [];
  for (const type of nodeTypes) {
    const action = api.officialReadiness(1, officialToken(type, 'node'), +managed, +!!info,
      +(!!info && Object.hasOwn(info, type) && !!info[type]), 0);
    if (action) requiredRuntimeNodes.push(type);
    if (action === 2) issues.push('Missing installed node: ' + type + '. This workflow is held; no adapted fallback.');
  }
  const missing = (file: string) => issues.push('Required experimental weight missing: ' + file + '. Install H3 REF2VA Turbo + Sparse Attention in Setup.');
  if (flags & 4) missing(gate);
  if (flags & 8) missing(turbo);
  return { requiredRuntimeNodes, readiness: { ready: !issues.length, issues } };
}

export function describeOfficialDirector(director: any) {
  const inputs = director?.inputs;
  const mode = officialToken(String(director?.inputs.mode || ''), 'mode');
  const videoMode = (['text_to_video', 'reference_to_video', 'image_to_video'] as const)[mode];
  const initial = typeof inputs?.prompt === 'string' ? inputs.prompt : typeof inputs?.global_prompt === 'string' ? inputs.global_prompt : '';
  const timeline = typeof inputs?.timeline_data === 'string' ? JSON.parse(inputs.timeline_data) : {};
  const h3 = director?.class_type === 'MiniMaxH3Director';
  const c = h3 ? timeline.continuity : undefined;
  const choice = generationRules().officialDescription(+h3, +!!initial, +(c?.version >= 3), +(c?.source_kind === 'video'),
    +!!c?.source_id, +!!c?.source_video_id, +(c?.operation === 'continue'), +(!h3 && !initial && !!timeline.retakeMode));
  const prompt = choice === 1 ? (typeof c.continuation_prompt === 'string' ? c.continuation_prompt : '')
    : choice === 2 ? String(timeline.retake_global_prompt || '')
    : choice === 3 ? String(timeline.global_prompt || '') : initial;
  return { videoMode, prompt: prompt.trim() as string };
}

const captureErrors = [
  '', 'Capture requires the pinned source and the native ComfyUI serializer.',
  'The upstream workflow wiring changed. Reload its pinned original and configure native controls without editing the graph.',
  'The selected official capture belongs to a different workflow.',
  'The saved native API graph changed. Capture the upstream workflow again.',
  'The saved native UI snapshot changed. Capture the upstream workflow again.',
  'The queued official capture changed. Resume only after reviewing the capture.',
];
export function assertOfficialPin(matches: boolean, serializer: unknown, sameTopology: () => boolean) {
  const native = serializer === 'comfy-native-v1';
  const issue = generationRules().officialCapture(1, 1, +matches, +native, 1, +(!matches || !native || sameTopology()));
  if (issue) throw new Error(captureErrors[issue]);
}
export function assertOfficialReceipt(known: boolean, graph = true, workflow = true, queued = false) {
  const issue = generationRules().officialCapture(queued ? 3 : 2, +known, 1, 1, +graph, +workflow);
  if (issue) throw new Error(captureErrors[issue]);
}

const actions = ['pass', 'source', 'capture', 'import', 'load', 'unknown', 'unsupported', 'remote'] as const;
export function officialCatalogRoute(path: string, method: string, remote: () => boolean) {
  const prefix = '/api/video/official-workflows/';
  if (!path.startsWith(prefix)) return;
  const parts = path.slice(prefix.length).split('/', 4);
  if (!parts[0] || parts.length > 3 || (parts.length === 3 && !parts[2])) return;
  const [id, operation, captureId] = parts;
  const op = officialToken(operation, 'route');
  const verb = method === 'GET' ? 1 : method === 'POST' ? 2 : 0;
  const api = generationRules();
  const known = isOfficialVideoWorkflowId(id);
  let decision = api.officialRoute(op, +known, verb, 0, +!!captureId);
  if ((decision === 2 || decision === 3) && remote()) decision = api.officialRoute(op, +known, verb, 1, 0);
  if (!decision) return;
  const action = actions[decision];
  if (!known) return { action: 'unknown' as const };
  return { action, id, captureId };
}
