import { generationRules } from './GenerationRules';
import type { inpaintMetadataTemplate, bindInpaintSample } from './InpaintJob';
import { inpaintOutputRequest, planInpaintOutput } from './InpaintTools';
import type { UmbraUiInpaintSettings as Settings } from '../UmbraUiInpaintService';
import { runBlood } from './BloodSession';

type PlanInput = { action: string; [key: string]: unknown };
export type InpaintProjection = <T>(operation: 'inpaint-build' | 'inpaint-graph', request: PlanInput) => Promise<T>;

// Only the three small pure plan requests for this submission are reusable.
// A byte-for-byte match of the same serialized input that runBlood sends
// includes the ordered IDs, roles, edge slots, option values and settings.
// The host applies the current image names, seeds and opaque prompts after
// the plan is returned. A caller can freely mutate its own decoded copy.
export function batchInpaintPlans(owns: () => boolean, send: InpaintProjection = runBlood): InpaintProjection {
  const limit = 128 * 1024;
  const saved = new Map<string, { key: string; data: string }>();
  let retired = false;
  function current() {
    if (retired) return false;
    if (owns()) return true;
    retired = true;
    saved.clear();
    return false;
  }
  return async function plan<T>(operation: 'inpaint-build' | 'inpaint-graph', request: PlanInput) {
    if (!current()) return send<T>(operation, request);
    const slot = operation === 'inpaint-build' ? 'build' : request.action === 'finish' ? 'finish' : 'bind';
    const key = JSON.stringify(request);
    const previous = saved.get(slot);
    if (previous?.key === key) return JSON.parse(previous.data) as T;
    saved.delete(slot);
    const result = await send<T>(operation, request);
    if (current() && key.length < limit) {
      const data = JSON.stringify(result);
      if (key.length + data.length <= limit) saved.set(slot, { key, data });
    }
    return result;
  };
}

type Graph = Record<string, any>;
type Output = Awaited<ReturnType<typeof planInpaintOutput>>;
type Template = Awaited<ReturnType<typeof inpaintMetadataTemplate>>;
type Sample = ReturnType<typeof bindInpaintSample>;

// Source, reference architecture and output naming are fixed for the job.
// Preserve the original error order: check the base graph before resolving
// the output. A native edit that keeps its source needs no output request.
export function inpaintWorkflow(source: string, settings: Settings,
  references: Parameters<typeof planInpaintOutput>[2], run: InpaintProjection = runBlood) {
  const mode = generationRules().inpaintWorkflow(+!!settings.sourceFreeGeneration,
    +(settings.inpaintAdapter === 'native_edit'), +!!settings.mossLayout);
  const canvas = !!(mode & 4);
  // Samples run sequentially. Retain only successes so one failed call
  // cannot prevent a later sample from retrying its own output plan.
  let output: Output | undefined;
  let classic: ReturnType<typeof inpaintOutputRequest> | undefined;
  return {
    native: !!(mode & 2), canvas, run,
    classicOutput: () => classic ??= inpaintOutputRequest(source, settings, references),
    output: async () => output ??= await planInpaintOutput(source, settings, canvas ? [] : references),
  };
}

const pageSize = 1024;
const stride = 24;
let scratch: number | undefined;

// Only class names cross linear memory. Keep arbitrary extension data,
// graph edges, model paths and exact seed values in the original objects.
function destinations(graph: Graph, canvas: boolean, visit: (node: Graph) => void) {
  const nodes = Object.values(graph);
  const rules = generationRules();
  scratch ||= rules.blood_alloc(pageSize * stride * 2, 16);
  if (!scratch) throw new Error('Unable to allocate inpaint destination page.');
  const page = new Uint16Array(rules.memory.buffer, scratch, pageSize * stride);
  for (let offset = 0; offset < nodes.length; offset += pageSize) {
    const size = Math.min(pageSize, nodes.length - offset);
    for (let i = 0; i < size; i++) {
      const node = nodes[offset + i];
      const value = canvas ? String(node?.class_type || '') : node.class_type;
      const kind = typeof value === 'string' && value.length < stride ? value : '';
      const start = i * stride;
      page[start] = kind.length;
      for (let j = 0; j < kind.length; j++) page[start + 1 + j] = kind.charCodeAt(j);
    }
    const count = rules.inpaintDestinations(+!canvas, page.byteOffset, size * stride);
    for (let i = 0; i < count; i++) visit(nodes[offset + page[i]]);
  }
}

export function labelCanvasOutputs(graph: Graph, output: Output) {
  destinations(graph, true, node => {
    const prior = node.inputs && typeof node.inputs === 'object' ? node.inputs : {};
    node.inputs = { ...prior, filename_prefix: output.prefix, output_folder: output.folder };
    node._meta = { ...node._meta, title: output.title };
  });
}

export function directInpaintOutputs(graph: Graph, folder: string | undefined) {
  if (!folder) return;
  destinations(graph, false, node => {
    node.inputs.output_folder = folder;
    node.inputs.save_to_yyyy_mm_dd_folder = true;
  });
}

// No substitutions inside serialized strings. A user prompt can contain
// any metadata key, braces, JSON escapes or text resembling a placeholder.
export function inpaintRequest(template: Template, index: number, graph: Graph, sample: Sample) {
  const clientId = template.clients[index];
  if (!clientId || template.wire.length !== 6) throw new Error('Invalid inpaint submission template.');
  const [start, prompt, workflow, power, inpaint, end] = template.wire;
  const serialized = JSON.stringify(graph);
  const body = start + JSON.stringify(clientId) + prompt + serialized + workflow + serialized
    + power + JSON.stringify(sample.power) + inpaint + JSON.stringify(sample.inpaint) + end;
  return { clientId, body };
}
