import type {
  UmbraUiPipelineDescriptor, UmbraUiPipelineReadiness, UmbraUiResolvedPipelineDescriptor,
} from '../../shared/umbra-ui/pipelineTypes';
import {
  normalizeUmbraUiModelFamilyKey, normalizeUmbraUiPipelineFeature, normalizeUmbraUiPipelineModelSources,
  summarizeUmbraUiPipelineCapabilitySupport,
} from './PipelineCatalog';
import {
  describePipelineResources, resolveUmbraUiResolutionNodeLimits, selectPipeline, type UmbraUiQueueResourceSelector,
} from './PipelineReadiness';
import { generationRules } from './GenerationRules';
import type { readWorkflowFile } from '../BundledWorkflowService';

type WorkflowFile = NonNullable<Awaited<ReturnType<typeof readWorkflowFile>>>;
type Check = { ok: boolean; missing: string[] };
type Status = { compatible: boolean; missing: string[]; policyHold?: string | null };
type Graph = { status: string; issues: string[] };
type Kind = 'file' | 'bridge' | 'pipeline';
type Row = { updatedAt: number; compatible: boolean; priority?: number; feature?: string };

let pointer = 0;
let capacity = 0;
function scratch(length: number) {
  const api = generationRules();
  if (capacity < length) {
    const next = 2 ** Math.ceil(Math.log2(Math.max(64, length)));
    const bytes = next * Float64Array.BYTES_PER_ELEMENT;
    if (bytes > 0xffffffff) throw new RangeError('Workflow catalog buffer is too large.');
    const ptr = api.blood_alloc(bytes, 16) >>> 0;
    if (!ptr || ptr % 16 || ptr + bytes > api.memory.buffer.byteLength) {
      throw new RangeError('Failed to allocate workflow catalog buffer.');
    }
    pointer = ptr;
    capacity = next;
  }
  return new Float64Array(api.memory.buffer, pointer, length);
}

export function workflowFileName(id: string): string | null {
  // Bound scratch allocation even if an incoming ID has excessive padding.
  if (id.length > 32768) {
    let start = 0, end = id.length;
    while (start < end && (id[start] === '/' || id[start] === '\\')) start++;
    while (end > start && (id[end - 1] === '/' || id[end - 1] === '\\')) end--;
    if (end - start > 32768) return null;
    id = id.slice(start, end);
  }
  const memory = scratch(1 + Math.ceil(id.length / 4));
  const text = new Uint16Array(memory.buffer, memory.byteOffset + 8, id.length);
  for (let i = 0; i < id.length; ++i) text[i] = id.charCodeAt(i);
  const mode = generationRules().workflowFileName(text.byteOffset, text.length, memory.byteOffset, 2);
  if (!mode) return null;
  const bounds = new Uint32Array(memory.buffer, memory.byteOffset, 2);
  const name = id.slice(bounds[0], bounds[1]);
  return mode === 1 ? name : name + '.json';
}

export function workflowBridgeStatus(data: any, prior?: { compatible?: boolean; updatedAt?: number }) {
  const supplied = data?.compatible != null;
  const compatible = supplied && (data.compatible === true || String(data.compatible).trim().toLowerCase() === 'true');
  const raw = Number(data?.updatedAt);
  const fallback = Number.isFinite(raw) ? 0 : Number(prior?.updatedAt || Date.now());
  const priorCompatible = prior?.compatible === true;
  const times = scratch(2);
  times[0] = raw;
  times[1] = fallback;
  const valid = generationRules().workflowCatalogBridge(times.byteOffset, 2, +supplied, +compatible, +priorCompatible);
  return { compatible: !!valid, updatedAt: times[0] };
}

export function workflowCatalogFile(fileName: string, check: Check, policyHold: string | null, sanitize: (id: string) => string) {
  const id = fileName.replace(/\.json$/i, '');
  const flags = generationRules().workflowCatalogEntry(0, +check.ok, +!!policyHold, 0, 0);
  return {
    id, fileName, name: sanitize(id), compatible: !!(flags & 1), policyHold,
    missing: flags & 2 ? [...check.missing, policyHold!] : check.missing,
  };
}

export function workflowPipelineStatus(item: Status, graph?: Graph) {
  const flags = generationRules().workflowCatalogEntry(1, +item.compatible, +!!item.policyHold,
    graph?.status == null ? 0 : graph.status === 'valid' ? 1 : 2, +!!graph?.issues);
  return { compatible: !!(flags & 1), missing: [...(flags & 4 ? graph!.issues : item.missing)] };
}

// The document lane is serial, while graph validation uses independent
// lanes. Overlap one small document with its successor. Preserve directory
// order and observe speculative read errors even if the bridge scan stops.
export async function scanWorkflowCatalog<T>(
  kind: 'file' | 'bridge', files: string[], read: (file: string) => Promise<WorkflowFile | null>,
  project: (file: string, stat: WorkflowFile) => Promise<T>, capture?: (document: unknown) => unknown,
) {
  const bridge = +(kind === 'bridge');
  const rules = generationRules();
  const items: T[] = [];
  let next: Promise<WorkflowFile | null> | undefined;
  const load = async (file: string) => {
    try { return await read(file); } catch { return null; }
  };
  for (let i = 0; i < files.length; i++) {
    const stat = await (next ?? load(files[i]));
    next = undefined;
    try {
      const official = !!stat && !!capture?.(stat.document);
      const step = rules.workflowCatalogRead(bridge, +!!stat, +official, 0, stat?.size ?? 0);
      if (!step) continue;
      if (step === 3 && i + 1 < files.length) next = load(files[i + 1]);
      items.push(await project(files[i], stat!));
    } catch {
      if (rules.workflowCatalogRead(bridge, +!!stat, 0, 1, 0) === 2) break;
    }
  }
  return items;
}

// Numeric keys, stable ordinals and tie extents come from Blood. Preserve
// host ICU collation, including accent/case-equivalent labels. Copy the
// plan before invoking a comparator that could reuse WASM scratch space.
export function orderWorkflowCatalog<T extends Row>(kind: Kind, rows: T[], label: (item: T) => string): T[] {
  const n = rows.length;
  if (n < 2) return rows;
  const fields = scratch(n * 6);
  for (let i = 0; i < n; i++) {
    fields[i] = rows[i].updatedAt;
    fields[3 * n + i] = kind === 'pipeline' ? rows[i].priority! : +rows[i].compatible;
  }
  const count = generationRules().workflowCatalogOrder(fields.byteOffset, fields.length,
    kind === 'file' ? 0 : kind === 'bridge' ? 1 : 2);
  if (count !== n) throw new Error('Invalid workflow catalog order.');
  const ordered = rows.map((_, i) => rows[fields[4 * n + i]]);
  const ends = fields.slice(5 * n);
  let names: Intl.Collator | undefined;
  const compare = (a: T, b: T) =>
    (kind === 'pipeline' && a.feature!.localeCompare(b.feature!))
      || (names ??= new Intl.Collator(undefined, { sensitivity: 'base' })).compare(label(a), label(b));
  for (let start = 0; start < n;) {
    const end = ends[start];
    if (!(end > start && end <= n)) throw new Error('Invalid workflow catalog tie range.');
    if (end === n && !start) return ordered.sort(compare);
    if (end > start + 1) {
      const group = ordered.slice(start, end).sort(compare);
      for (let i = start; i < end; i++) ordered[i] = group[i - start];
    }
    start = end;
  }
  return ordered;
}

export function getUmbraUiPipelineValidationKey(pipeline: UmbraUiPipelineDescriptor): string {
  return [
    pipeline.feature,
    pipeline.modelFamilyKey,
    pipeline.modelSources.join(','),
    pipeline.inpaintAdapter || '',
    pipeline.priority,
  ].join(':');
}


type CatalogProfile = {
  umbraUiPipelines?: UmbraUiPipelineDescriptor[];
  resources: UmbraUiQueueResourceSelector[];
};
type CatalogValidation = {
  graph: UmbraUiPipelineReadiness['graph'];
  runtimeNodes: UmbraUiPipelineReadiness['runtime']['nodes'];
  pipelineGraphIssues: Record<string, string[]>;
};
type CatalogItem = Status & { id: string; name: string; updatedAt: number; umbraUiPipelines?: UmbraUiPipelineDescriptor[] };

const verdicts = ['unknown', 'valid', 'invalid'] as const;
export function workflowReadiness(graph: CatalogValidation['graph'], local: string[][], online: boolean) {
  const dictionary = new Map<string, number>();
  const labels: string[] = [];
  const fields: number[] = [];
  function append(issues: string[]) {
    const start = fields.length;
    fields.push(issues.length, 0);
    for (const label of issues) {
      let id = dictionary.get(label);
      if (id === undefined) {
        id = labels.length;
        labels.push(label);
        dictionary.set(label, id);
      }
      fields.push(id);
    }
    return start;
  }
  append(graph.issues);
  const starts = local.map(append);
  const words = fields.length + labels.length;
  const memory = scratch(Math.ceil(words / 2));
  const rows = new Uint32Array(memory.buffer, memory.byteOffset, words);
  rows.set(fields);
  const count = generationRules().workflowReadiness(rows.byteOffset, words, labels.length, verdicts.indexOf(graph.status), +online);
  if (count !== starts.length + 1) throw new Error('Invalid workflow graph projection.');
  const common: string[] = [];
  for (let i = 0; i < rows[0]; i++) common.push(labels[rows[i + 2]]);
  return starts.map(start => {
    const flags = rows[start + 1];
    const issues = common.slice();
    for (let i = 0; i < rows[start]; i++) issues.push(labels[rows[start + 2 + i]]);
    return {
      graph: { status: verdicts[flags & 3], issues },
      comfyUi: flags & 4 ? 'online' as const : 'offline' as const,
    };
  });
}

export function attachUmbraUiPipelineReadiness<T extends CatalogProfile>(
  descriptor: T, validation: CatalogValidation, objectInfo: Record<string, unknown> | null,
): T {
  const pipelines = descriptor.umbraUiPipelines;
  if (!pipelines) return descriptor;
  const plans = workflowReadiness(validation.graph, pipelines.map(pipeline =>
    pipeline.capabilities ? validation.pipelineGraphIssues[getUmbraUiPipelineValidationKey(pipeline)] || [] : []), !!objectInfo);
  return {
    ...descriptor,
    umbraUiPipelines: pipelines.map((pipeline, i) => {
      if (!pipeline.capabilities) return pipeline;
      const capabilities = {
        ...pipeline.capabilities,
        resolution: resolveUmbraUiResolutionNodeLimits(pipeline.capabilities.resolution, objectInfo),
      };
      return {
        ...pipeline,
        capabilities,
        readiness: {
          graph: plans[i].graph,
          capabilitySupport: summarizeUmbraUiPipelineCapabilitySupport(capabilities, pipeline.modelSources),
          runtime: {
            comfyUi: plans[i].comfyUi,
            nodes: validation.runtimeNodes,
            resources: describePipelineResources({ ...pipeline, capabilities }, descriptor.resources, objectInfo),
          },
        },
      } satisfies UmbraUiResolvedPipelineDescriptor;
    }),
  };
}

export interface UmbraUiPipelineRegistryEntry extends UmbraUiPipelineDescriptor {
  policyHold?: string | null;
  workflowId: string;
  workflowName: string;
  compatible: boolean;
  missing: string[];
  updatedAt: number;
}

export function buildUmbraUiPipelineRegistry(items: CatalogItem[]): UmbraUiPipelineRegistryEntry[] {
  const rows = items.flatMap(item => (item.umbraUiPipelines || []).map(pipeline => ({
    ...pipeline,
    workflowId: item.id,
    workflowName: item.name,
    policyHold: item.policyHold,
    ...workflowPipelineStatus(item, pipeline.readiness?.graph),
    updatedAt: item.updatedAt,
  })));
  return orderWorkflowCatalog('pipeline', rows, row => row.modelFamily);
}

export async function resolveWorkflowPipeline<T extends object>(
  featureInput: unknown, modelFamilyInput: unknown, modelSourceInput: unknown, restorePolicyHeld: boolean,
  listUmbraUiPipelines: () => Promise<UmbraUiPipelineRegistryEntry[]>,
  loadBundledUmbraUiWorkflowById: (id: string) => Promise<T | null>,
) {
  const feature = normalizeUmbraUiPipelineFeature(featureInput);
  const rules = generationRules();
  const modelFamily = feature ? String(modelFamilyInput || '').trim() : '';
  const modelFamilyKey = normalizeUmbraUiModelFamilyKey(modelFamily);
  const modelSource = modelFamilyKey ? normalizeUmbraUiPipelineModelSources(modelSourceInput)[0] : null;
  const request = rules.workflowResolution(0, +!!feature | (+!!modelFamilyKey << 1) | (+!!modelSource << 2), 0);
  if (request === 1) throw new Error('Umbra UI pipeline feature is missing or invalid.');
  if (request === 2) {
    throw new Error('Model family is missing. Tag the PPCard file with Anima, SDXL, Flux, ERNIE, HiDream, Krea 2, or another installed Umbra UI family.');
  }
  if (request === 3) throw new Error('Primary model source is missing or invalid.');

  const registry = await listUmbraUiPipelines();
  const choice = selectPipeline(registry, feature!, modelFamilyKey, modelSource!, restorePolicyHeld);
  const { available, accepted, missing, winner: pipeline } = choice;
  const verdict = rules.workflowResolution(1, +!!pipeline | (+choice.tied << 1), choice.match);
  if (verdict === 4) {
    available.sort((left, right) => left.localeCompare(right, undefined, { sensitivity: 'base' }));
    throw new Error(`No locked Umbra UI ${feature} pipeline is installed for ${modelFamily}.${available.length > 0 ? ` Available families: ${available.join(', ')}.` : ''}`);
  }
  if (verdict === 5) {
    throw new Error(`The ${choice.modelFamily} ${feature} pipeline does not accept ${modelSource} models. Accepted sources: ${accepted.join(', ')}.`);
  }
  if (verdict === 6) {
    throw new Error(`The locked ${choice.modelFamily} ${feature} pipeline is unavailable.${missing.length > 0 ? ` Missing: ${missing.join(', ')}.` : ''}`);
  }
  if (verdict === 7) {
    throw new Error(`Multiple locked ${choice.modelFamily} ${feature} pipelines have priority ${pipeline!.priority}. Assign one pipeline a higher priority.`);
  }
  const loaded = await loadBundledUmbraUiWorkflowById(pipeline!.workflowId);
  if (rules.workflowResolution(2, +!!loaded, 0)) throw new Error(`Locked Umbra UI pipeline file was not found (${pipeline!.workflowId}).`);
  return {
    pipeline: pipeline!,
    loaded: {
      ...loaded!,
      selectedPipeline: pipeline!,
      selectedModelSource: modelSource!,
    },
  };
}
