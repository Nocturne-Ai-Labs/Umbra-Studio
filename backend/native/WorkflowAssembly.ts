import { generationRules } from './GenerationRules';

type Graph = Record<string, unknown>;
type Node = { class_type?: unknown; inputs: Record<string, unknown>; _meta?: Record<string, unknown> };
const page = 1024;
let pointer: number | undefined;

function workspace() {
  const api = generationRules();
  const address = pointer ??= api.blood_alloc(page * 4 + 64, 16);
  return { api, address, words: new Uint32Array(api.memory.buffer, address, page) };
}

// The longest exact label is under 64 characters. Preserve the prefix
// test even for VAE classes with long, non-ASCII names. Never truncate
// a Unicode character to its low byte and accidentally match ASCII.
const labels = Array.from({ length: 4 }, () => new Map<string, number>());
function classify(value: unknown, field: number) {
  if (typeof value !== 'string' || !value) return 0;
  const cache = labels[field];
  const found = value.length <= 64 ? cache.get(value) : undefined;
  if (found !== undefined) return found;
  const { api, address } = workspace();
  const at = address + page * 4;
  const bytes = new Uint8Array(api.memory.buffer, at, Math.min(64, value.length));
  for (let i = 0; i < bytes.length; i++) {
    const c = value.charCodeAt(i);
    bytes[i] = c < 128 ? c : 255;
  }
  const code = api.workflowNode(at, bytes.length, field);
  if (value.length <= 64) {
    if (cache.size >= 256) cache.clear();
    cache.set(value, code);
  }
  return code;
}

const record = (x: unknown) => !!x && typeof x === 'object' && !Array.isArray(x);
function project(rows: Uint32Array, stage: number, flags: number) {
  const { api, address, words } = workspace();
  for (let i = 0; i < rows.length; i += page) {
    const chunk = rows.subarray(i, i + page);
    words.set(chunk);
    flags = api.workflowProjection(address, chunk.length, stage, flags);
    if (stage === 2 && flags === 65536) break;
    if (stage !== 0) chunk.set(words.subarray(0, chunk.length));
  }
  return flags;
}

export function workflowNodes(graph: Graph, selection: 'sampling' | 'iris' | 'anima' | 'retention') {
  const nodes = Object.values(graph) as Node[];
  const rows = new Uint32Array(nodes.length);
  for (let i = 0; i < rows.length; i++) {
    const node = nodes[i];
    const type = node?.class_type;
    let word = classify(type, 0);
    if (selection === 'iris' || selection === 'sampling') {
      const meta = node?._meta;
      if (record(node) && typeof type === 'string' && record(node.inputs) && (meta === undefined || record(meta))) {
        word |= 256;
        if (meta?.umbra_model_family) word |= classify(meta.umbra_model_family, 1);
        if (selection === 'iris' && meta?.umbra_role) word |= classify(meta.umbra_role, 2);
      }
    } else if (selection === 'anima') word |= classify(node?._meta?.title, 3);
    rows[i] = word;
  }
  const flags = project(rows, 0, 0);
  return {
    nodes, rows, hasAnima: !!(flags & 16),
    sampling: () => generationRules().workflowProjection(0, 0, 3, flags),
    iris: () => project(rows, 1, flags),
    anima: (cpu: boolean, retain: boolean) => project(rows, 2, flags | +cpu << 8 | +retain << 9) !== 65536,
    missing: (installed: boolean) => !!generationRules().workflowProjection(0, 0, 5, flags | +installed << 8),
  };
}

function validPromptGraph(graph: unknown): graph is Graph {
  if (!record(graph)) return false;
  const nodes = Object.values(graph as Graph) as Node[];
  const { api, address, words } = workspace();
  let count = 0;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const item = record(node);
    const name = item && !!String(node.class_type || '').trim();
    words[count++] = +item | +name << 1;
    // Preserve short-circuiting on malformed, uncoercible documents.
    if (count === page || !name) {
      if (!api.workflowProjection(address, count, 4, 0)) return false;
      count = 0;
    }
  }
  return count === 0 && nodes.length > 0 || !!api.workflowProjection(address, count, 4, 0);
}

export function extractPPApiPromptGraph(document: unknown): Graph | null {
  if (validPromptGraph(document)) return document;
  if (!document || typeof document !== 'object') return null;
  const { prompt, output } = document as Graph;
  return validPromptGraph(prompt) ? prompt : validPromptGraph(output) ? output : null;
}

export function workflowMetadata(document: unknown, graph: Graph) {
  const raw = document as any;
  const candidates = [graph, raw?.workflow, raw?.extra_data?.extra_pnginfo?.workflow, raw?.extra_pnginfo?.workflow];
  const present = +(candidates[1] != null) | +(candidates[2] != null) << 1 | +(candidates[3] != null) << 2;
  const value = candidates[generationRules().workflowAssembly(0, 0, 0, present)];
  return value && typeof value === 'object' ? value : graph;
}

const edits = ['invalid', 'iris', 'upscale', 'sampling', 'enhancer', 'resetClip', 'clip', 'tile',
  'anima', 'accelerate', 'topology', 'inpaint', 'loras', 'unsupportedPin'] as const;
const checks = ['invalid', 'graph', 'acceleratedGraph', 'h3', 'loras', 'pin', 'resources',
  'model', 'upscale', 'omni', 'omniLoras'] as const;

// Copy steps before any await or nested adapter call can reuse the page.
function steps<T extends string>(names: readonly T[], method: 'workflowAssembly' | 'workflowValidation', flags: number) {
  const { api, address, words } = workspace();
  const count = api[method](address, 10, 1, flags);
  if (!count || count > 10) throw new Error('Invalid workflow plan.');
  return Array.from(words.subarray(0, count), code => {
    if (!code || !names[code]) throw new Error('Invalid workflow step.');
    return names[code];
  });
}

export function workflowAssembly(image: boolean, video: boolean, pinned: boolean, applied: boolean,
  route: { h3?: boolean; video?: boolean; clipSkip?: boolean; inpaint?: boolean }) {
  return steps(edits, 'workflowAssembly', +image | +video << 1 | +!!route.h3 << 2 | +!!route.video << 3
    | +!!route.clipSkip << 4 | +!!route.inpaint << 5 | +pinned << 6 | +applied << 7);
}

export function workflowCapture(requested: boolean, captured: boolean, selected: boolean) {
  return (['adapt', 'capture', 'reject'] as const)[generationRules().workflowValidation(
    0, 0, 0, +requested | +captured << 1 | +selected << 2,
  )];
}

export function workflowValidation(omni: boolean, checked: boolean, image: boolean, selected: boolean,
  generation: { mediaType?: string; video?: { family?: string } | null; outputFolder?: string }) {
  return steps(checks, 'workflowValidation', +omni | +(generation.mediaType === 'video') << 1
    | +!!generation.video << 2 | +(generation.video?.family === 'minimax_h3') << 3
    | +!!generation.outputFolder << 4 | +checked << 5 | +image << 6 | +selected << 7);
}
