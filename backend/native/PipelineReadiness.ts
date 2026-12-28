import { generationRules } from './GenerationRules';
import { readComfyInputChoices } from '../../shared/umbra-ui/comfyInputChoices';
import { catalogChoice, normalizeUmbraUiDetailerStageName, normalizeUmbraUiResourceRelativePath } from './PipelineCatalog';
import type {
  UmbraUiPipelineCapabilities,
  UmbraUiPipelineDescriptor,
  UmbraUiPipelineReadiness,
  UmbraUiPipelineResolutionCapability,
  UmbraUiPipelineResourceReadinessItem,
  UmbraUiPipelineResourceKind,
} from '../../shared/umbra-ui/pipelineTypes';

export interface ReadinessRules {
  resourceReference(source: number, required: number, populated: number, fallback: number, duplicate: number, status: number): number;
  upscaleBinding(adjustable: number, enabled: number, selectable: number, fixedName: number): number;
  resourcePort(pointer: number, length: number, node: number, nodeLength: number): number;
  resourceIndex(pairs: number, length: number, table: number, words: number, names: number): number;
  resourceMatch(required: number, empty: number, catalog: number, exact: number, basenames: number): number;
  optionalStages(declared: number, hires: number, first: number, second: number, requested: number, enabled: number,
    upscale: number, useUpscale: number, select: number, max: number): number;
  optionalDetail(declared: number, adjustable: number, custom: number, matching: number): number;
  schemaLimits(pointer: number, length: number): number;
  pipelineSelection(pointer: number, length: number, restoring: number): number;
  pipelineEligible(held: number, graph: number, compatible: number): number;
}

function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export interface UmbraUiOptionalStagePolicy<T extends { label: string }> {
  hiresFix: {
    enabled: boolean;
    resizeMode: 'scale' | 'dimensions' | null;
  };
  detailerPipeline: T[];
  outputUpscale: {
    enabled: boolean;
    modelSelection: boolean;
    maxDimension: boolean;
  };
}

export function resolveUmbraUiOptionalStagePolicy<T extends { label: string }>(
  capabilities: UmbraUiPipelineCapabilities | undefined,
  hiresFix: { enabled?: unknown; resizeMode?: unknown },
  detailerPipeline: T[],
  outputUpscale: { enabled?: unknown },
): UmbraUiOptionalStagePolicy<T> {
  const api = generationRules();
  const declared = Number(!!capabilities);
  const hires = capabilities?.hiresFix;
  const upscale = capabilities?.finalModelUpscale;
  const detailer = capabilities?.detailerStages;
  const modes = [null, 'scale', 'dimensions'] as const;
  const mode = (value: unknown) => Math.max(0, modes.findIndex(entry => entry === value));
  const flags = api.optionalStages(declared, +(hires?.support === 'adjustable'), mode(hires?.resizeModes[0]),
    mode(hires?.resizeModes[1]), mode(hiresFix.resizeMode), +(hiresFix.enabled === true),
    +(upscale?.support === 'adjustable'), +(outputUpscale.enabled === true), +!!upscale?.modelSelection, +!!upscale?.maxDimension);
  const stages = new Set(detailer?.stages);
  const custom = +!!detailer?.customStages;
  const adjustable = +(detailer?.support === 'adjustable');
  return {
    hiresFix: { enabled: !!(flags & 4), resizeMode: modes[flags & 3] },
    detailerPipeline: detailerPipeline.filter(stage => {
      const name = normalizeUmbraUiDetailerStageName(stage?.label);
      return api.optionalDetail(declared, adjustable, custom, +(!!name && stages.has(name)));
    }),
    outputUpscale: {
      enabled: !!(flags & 8), modelSelection: !!(flags & 16), maxDimension: !!(flags & 32),
    },
  };
}

export interface UmbraUiQueueResourceSelector {
  id: string;
  label: string;
  kind: UmbraUiPipelineResourceKind;
  required: boolean;
  defaultValue: string;
}

export interface UmbraUiQueueResourceIssue {
  type: 'selection_required' | 'missing' | 'ambiguous' | 'unverified';
  id: string;
  label: string;
  kind: UmbraUiPipelineResourceKind;
  value: string;
  matches: string[];
}

type Catalog = ReadonlyMap<UmbraUiPipelineResourceKind, ReadonlySet<string>>;
type CatalogIndex = ReturnType<typeof indexValues>;

// A revision is the identity of one immutable object_info response. Cache
// only sets owned by this snapshot. Public callers may pass mutable sets.
const snapshots = new WeakMap<Record<string, unknown>, Catalog>();
const indexes = new WeakMap<ReadonlySet<string>, CatalogIndex | null>();
const portKinds: UmbraUiPipelineResourceKind[][] = [
  [], ['model'], ['checkpoint'], ['diffusers'], ['diffusion_model'], ['diffusion_model', 'unet'], ['gguf'],
  ['clip_vision'], ['text_encoder'], ['vae'], ['controlnet'], ['upscale_model'],
];
// No view survives a host callback. Only the copied index is cached.
let planAddress = 0, planCapacity = 0;
function reserve(bytes: number) {
  const api = generationRules();
  if (bytes > planCapacity) {
    const capacity = 2 ** Math.ceil(Math.log2(Math.max(256, bytes)));
    if (capacity > 0xffffffff) throw new RangeError('Pipeline projection is too large.');
    const address = api.blood_alloc(capacity, 16) >>> 0;
    if (!address || address + capacity > api.memory.buffer.byteLength) throw new RangeError('Pipeline allocation failed.');
    planAddress = address;
    planCapacity = capacity;
  }
  return api.memory.buffer;
}

function resourceKinds(node: string, field: string) {
  const api = generationRules();
  const buffer = reserve(field.length + node.length);
  const bytes = new Uint8Array(buffer, planAddress, field.length + node.length);
  // Non-ASCII units must never alias ASCII token bytes.
  for (let i = 0; i < field.length; ++i) bytes[i] = Math.min(field.charCodeAt(i), 255);
  for (let i = 0; i < node.length; ++i) bytes[field.length+i] = Math.min(node.charCodeAt(i), 255);
  return portKinds[api.resourcePort(planAddress, field.length, planAddress + field.length, node.length)];
}

function intern(map: Map<string, number>, key: string, offset: number) {
  const prior = map.get(key);
  if (prior !== undefined) return prior;
  map.set(key, offset);
  return offset;
}

function indexValues(values: ReadonlySet<string>) {
  const paths = new Map<string, number>();
  const names = new Map<string, number>();
  const display = [''];
  const pairs: number[] = [];
  for (const value of values) {
    const relative = normalizeUmbraUiResourceRelativePath(value);
    if (!relative) continue;
    const key = relative.toLowerCase();
    display.push(relative);
    pairs.push(intern(paths, key, 1 + 2 * paths.size), intern(names, key.slice(key.lastIndexOf('/') + 1), 3 * names.size));
  }
  const split = 1 + 2 * paths.size;
  const words = split + 3 * names.size;
  const api = generationRules();
  const buffer = reserve((pairs.length + words) * 4);
  const input = new Uint32Array(buffer, planAddress, pairs.length);
  input.set(pairs);
  for (let i = 1; i < input.length; i += 2) input[i] += split;
  const table = new Uint32Array(buffer, planAddress + input.byteLength, words);
  table.fill(0);
  if (!api.resourceIndex(planAddress, input.length, table.byteOffset, words, split)) throw new Error('Invalid pipeline catalog index.');
  return { paths, names, display, split, table: table.slice() };
}

export function pipelineResourceCatalog(objectInfo: Record<string, unknown> | null): Catalog {
  const cached = objectInfo && snapshots.get(objectInfo);
  if (cached) return cached;
  const catalog = new Map<UmbraUiPipelineResourceKind, Set<string>>();
  if (!objectInfo) return catalog;
  for (const [name, node] of Object.entries(objectInfo)) {
    const input = toRecord(toRecord(node).input);
    for (const section of [input.required, input.optional]) {
      for (const [field, spec] of Object.entries(toRecord(section))) {
        const choices = readComfyInputChoices(spec);
        if (!choices?.length) continue;
        const kinds = resourceKinds(name, field);
        if (!kinds.length) continue;
        const destinations = kinds.map(kind => {
          let values = catalog.get(kind);
          if (!values) {
            catalog.set(kind, values = new Set<string>());
            // Null reserves a snapshot-owned index. Only build one when
            // the kind is actually queried for the first time.
            indexes.set(values, null);
          }
          return values;
        });
        for (const raw of choices) {
          const value = catalogChoice(raw, true);
          if (value) for (const values of destinations) values.add(value);
        }
      }
    }
  }
  snapshots.set(objectInfo, catalog);
  return catalog;
}

const statuses = ['available', 'unverified', 'missing', 'ambiguous', 'selection_required'] as const;
function evidence(value: string, kind: UmbraUiPipelineResourceKind, catalog: Catalog) {
  const values = catalog.get(kind);
  if (!values?.size) return { known: 0, exact: 0, count: 0, matches: () => [] };
  let index = indexes.get(values);
  if (!index) {
    const owned = index === null;
    index = indexValues(values);
    if (owned) indexes.set(values, index);
  }
  const key = normalizeUmbraUiResourceRelativePath(value).toLowerCase();
  const { paths, names, display, split, table } = index;
  const exact = +paths.has(key);
  const name = names.get(key.slice(key.lastIndexOf('/') + 1));
  const start = name === undefined ? 0 : split + name;
  return {
    known: 1, exact, count: start ? table[start + 2] : 0,
    matches() {
      const result: string[] = [];
      for (let slot = table[start]; slot; slot = table[slot + 1]) result.push(display[table[slot]]);
      return result;
    },
  };
}

export function getUmbraUiResourceSelectionIssue(
  id: string, label: string, kind: UmbraUiPipelineResourceKind, valueInput: unknown, catalog: Catalog,
): UmbraUiQueueResourceIssue | null {
  const value = catalogChoice(valueInput, false);
  const { known, exact, count, matches: materialize } = evidence(value, kind, catalog);
  const status = statuses[generationRules().resourceMatch(1, +!value, known, exact, count)];
  const matches = status === 'ambiguous' ? materialize() : [];
  return status === 'available' ? null : { type: status, id, label, kind, value, matches };
}

export function listUmbraUiRequiredResourceIssues(
  selectors: UmbraUiQueueResourceSelector[],
  rawValues: unknown,
  catalog: ReadonlyMap<UmbraUiPipelineResourceKind, ReadonlySet<string>>,
): UmbraUiQueueResourceIssue[] {
  const values = toRecord(rawValues);
  return selectors
    .filter((selector) => selector.required)
    .map((selector) => getUmbraUiResourceSelectionIssue(
      selector.id,
      selector.label,
      selector.kind,
      values[selector.id] ?? selector.defaultValue,
      catalog,
    ))
    .filter((issue): issue is UmbraUiQueueResourceIssue => !!issue);
}

function pipelineRows(input: number[]) {
  const view = new Float64Array(reserve(input.length * 8), planAddress, input.length);
  view.set(input);
  return view;
}

export function resolveUmbraUiResolutionNodeLimits(
  resolution: UmbraUiPipelineResolutionCapability,
  objectInfo: Record<string, unknown> | null,
): UmbraUiPipelineResolutionCapability {
  if (!objectInfo || resolution.support !== 'adjustable') return resolution;
  const result = { ...resolution };
  const numeric = (value: unknown) => typeof value === 'number' ? value : 0;
  const api = generationRules();
  for (const axis of ['width', 'height'] as const) {
    const classes = axis === 'width' ? resolution.widthNodeClassTypes : resolution.heightNodeClassTypes;
    const min = axis === 'width' ? 'minimumWidth' : 'minimumHeight';
    const max = axis === 'width' ? 'maximumWidth' : 'maximumHeight';
    const fields = [result[min] || 1, result[max] ?? Infinity, result.step || 1];
    for (const name of classes ?? resolution.nodeClassTypes) {
      const input = toRecord(toRecord(objectInfo[name]).input);
      const schema = toRecord(input.required)[axis] ?? toRecord(input.optional)[axis];
      if (!Array.isArray(schema) || schema[0] !== 'INT') continue;
      const options = toRecord(schema[1]);
      fields.push(numeric(options.min), numeric(options.max), numeric(options.step));
    }
    if (fields.length === 3) continue;
    const rows = pipelineRows(fields);
    const mask = api.schemaLimits(planAddress, rows.length);
    if (mask < 0) throw new Error('Resolution node alignment exceeds integer representation.');
    if (mask & 1) result[min] = rows[0];
    if (mask & 2) result[max] = rows[1];
    if (mask & 4) result.step = rows[2];
  }
  return result;
}

export function describePipelineResources(
  pipeline: UmbraUiPipelineDescriptor,
  resources: UmbraUiQueueResourceSelector[],
  objectInfo: Record<string, unknown> | null,
): UmbraUiPipelineReadiness['runtime']['resources'] {
  type Item = UmbraUiPipelineResourceReadinessItem;
  const items: Item[] = [];
  const missing: string[] = [], requiredMissing: string[] = [], selectionRequired: string[] = [], ambiguous: string[] = [];
  const catalog = pipelineResourceCatalog(objectInfo);
  const seen = new Set<string>();
  let severity = objectInfo ? 0 : 1;
  const api = generationRules();
  function append(source: number, id: string, label: string, kind: UmbraUiPipelineResourceKind, raw: string, required = false, fallback = '') {
    const flags = api.resourceReference(source, +required, +!!raw, +!!fallback, 0, 0);
    if (!flags) return;
    const value = source ? String(flags & 2 ? fallback : raw).trim().replace(/\\/g, '/') : raw;
    const key = kind + ':' + (value.toLowerCase() || id);
    if (seen.has(key)) return;
    const { known, exact, count } = evidence(value, kind, catalog);
    const buckets = api.pipelineResource(source, +required, +!value, known, exact, count, severity);
    if (!buckets) return;
    const status = statuses[(buckets >> 6) & 7];
    severity = buckets >> 9;
    seen.add(key);
    items.push({ id, label, kind, value, required, source: source === 1 ? 'descriptor_default' : 'graph', status });
    if (buckets & 4) missing.push(value);
    if (buckets & 8) requiredMissing.push(value);
    if (buckets & 16) selectionRequired.push(label);
    if (buckets & 32) ambiguous.push(value);
  }
  for (const item of resources) append(0, item.id, item.label, item.kind, item.defaultValue, item.required);
  for (const source of pipeline.modelSources) {
    append(1, 'default-model.' + source, 'Default ' + source.replace(/_/g, ' ') + ' model', source,
      pipeline.defaults?.modelNamesBySource?.[source] || '', false,
      source === pipeline.modelSources[0] ? pipeline.defaults?.modelName : '');
  }
  const upscale = pipeline.capabilities?.finalModelUpscale.value;
  append(2, 'final-upscale.default-model', 'Default final upscale model', 'upscale_model', typeof upscale === 'string' ? upscale : '');
  return {
    status: (['ready', 'unverified', 'missing', 'ambiguous', 'selection_required'] as const)[severity],
    missing, requiredMissing, selectionRequired, ambiguous, items,
  };
}

export function outputUpscaleIssue(
  stage: UmbraUiPipelineCapabilities['finalModelUpscale'] | undefined,
  setting: { enabled?: unknown; modelName?: unknown } | undefined,
  catalog: Catalog,
) {
  const fixed = stage?.value;
  const binding = generationRules().upscaleBinding(+(stage?.support === 'adjustable'), +(setting?.enabled === true),
    +!!stage?.modelSelection, +(typeof fixed === 'string' && !!fixed.trim()));
  if (!binding) return null;
  return getUmbraUiResourceSelectionIssue('final-upscale-model', 'Output upscale model', 'upscale_model',
    binding === 1 ? setting?.modelName : fixed, catalog);
}

export function pipelineEligible(held: string | null | undefined, status: string | undefined, compatible: boolean) {
  return !!generationRules().pipelineEligible(+!!held, status == null ? 0 : status === 'valid' ? 1 : 2, +compatible);
}

// Keep registry order for displayed families, sources and diagnostics. Fold
// each candidate once, tracking ties only at the current highest priority.
export function selectPipeline<T extends UmbraUiPipelineDescriptor & { compatible: boolean; policyHold?: string | null; missing: string[] }>(
  registry: T[], feature: T['feature'], family: string, source: T['modelSources'][number], restorePolicyHeld: boolean,
) {
  const api = generationRules();
  const available = new Set<string>();
  const accepted = new Set<string>();
  const missing = new Set<string>();
  let modelFamily = '';
  const fields = [-Infinity, 0];
  for (const entry of registry) {
    fields.push(+(entry.feature === feature), +(entry.modelFamilyKey === family), +entry.modelSources.includes(source),
      +entry.compatible, +!!entry.policyHold, +entry.priority);
  }
  const rows = pipelineRows(fields);
  const state = api.pipelineSelection(planAddress, rows.length, +restorePolicyHeld);
  // Copy before reading host properties again. A getter may perform a
  // nested selection and reuse or grow the same WASM memory.
  const selected = rows[1];
  const count = (fields.length - 2) / 6;
  for (let i = 0; i < count; i++) fields[i] = rows[2 + 6 * i];
  const winner = selected ? registry[selected - 1] : undefined;
  for (let i = 0; i < count; i++) {
    const entry = registry[i], collect = fields[i];
    if (collect & 32) available.add(entry.modelFamily);
    if (collect & 64) {
      modelFamily ||= entry.modelFamily;
      for (const model of entry.modelSources) accepted.add(model);
    }
    if (collect & 128) for (const issue of entry.missing) missing.add(issue);
  }
  return { match: state & 7, winner, tied: !!(state & 8), modelFamily, available: [...available], accepted: [...accepted], missing: [...missing] };
}
