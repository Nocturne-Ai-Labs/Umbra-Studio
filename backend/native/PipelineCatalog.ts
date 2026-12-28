import type {
  UmbraUiDetailerStageName, UmbraUiPipelineCapabilityKey, UmbraUiPipelineCapabilitySupportSummary,
  UmbraUiPipelineFeature, UmbraUiPipelineModelSource, UmbraUiPipelineSelection,
} from '../../shared/umbra-ui/pipelineTypes';
import { generationRules } from './GenerationRules';

export const UMBRA_UI_AUTO_PIPELINE_ID = '__umbra_ui_auto__';
const prefix = 'pipeline:';
const features = ['txt2img', 'img2img', 'ref2img', 'inpainting', 'txt2vid', 'img2vid', 'ref2vid', 'vid2vid', 'upscale'] as const satisfies readonly UmbraUiPipelineFeature[];
const sources = ['checkpoint', 'diffusers', 'diffusion_model', 'unet', 'gguf'] as const satisfies readonly UmbraUiPipelineModelSource[];
const stages = ['person', 'face', 'eyes', 'hands'] as const satisfies readonly UmbraUiDetailerStageName[];
const families = [
  'anima29b', 'chroma1', 'ernieimage', 'iris3b', 'iris3bturbo', 'mossimage', 'flux1',
  'flux2', 'flux3', 'hidreamo1', 'ideogram4', 'illustriousxl', 'noobaixlvpred', 'krea2',
  'wulverturbo', 'wulvernonturbo', 'omnigen2', 'ovisimage', 'qwenimage',
  'stablediffusion', 'stablediffusion3', 'zimagebase',
] as const;
const keys = [
  'modelSources', 'negativePrompt', 'loras', 'seed', 'steps', 'guidance', 'clipSkip', 'sampler',
  'scheduler', 'denoise', 'resolution', 'hiresFix', 'flowShift', 'mossPromptEnhancer',
  'mossSampling', 'imageOutput', 'detailerStages', 'finalModelUpscale',
] as const satisfies readonly UmbraUiPipelineCapabilityKey[];

// Fixed scratch windows are never retained over an await. Rebind views on
// memory growth. Only ASCII identifiers can alias an existing token.
let tokenBytes: Uint8Array | undefined;
let tokenPointer: number | undefined;
function token(mode: number, value: string) {
  if (!value || value.length > 32) return 0;
  const api = generationRules();
  tokenPointer ??= api.blood_alloc(32, 16);
  if (tokenBytes?.buffer !== api.memory.buffer) tokenBytes = new Uint8Array(api.memory.buffer, tokenPointer, 32);
  for (let i = 0; i < value.length; ++i) {
    const unit = value.charCodeAt(i);
    if (unit > 127) return 0;
    tokenBytes[i] = unit;
  }
  return api.pipelineToken(tokenPointer, value.length, mode);
}

const fold = (value: unknown) => String(value || '').trim().toLowerCase();
const label = (value: unknown) => fold(value).replace(/[\s-]+/g, '_');
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : {};

export function normalizeUmbraUiModelFamilyKey(value: unknown): string {
  const key = fold(value).replace(/[^a-z0-9]+/g, '').slice(0, 80);
  return families[token(0, key) - 1] ?? key;
}

export function normalizeUmbraUiPipelineFeature(value: unknown): UmbraUiPipelineFeature | null {
  return features[token(1, label(value)) - 1] ?? null;
}

export function normalizeUmbraUiPipelineModelSources(value: unknown): UmbraUiPipelineModelSource[] {
  const result: UmbraUiPipelineModelSource[] = [];
  for (const raw of Array.isArray(value) ? value : [value]) {
    const source = sources[token(2, label(raw)) - 1];
    if (source && !result.includes(source)) result.push(source);
  }
  return result;
}

export function normalizeUmbraUiDetailerStageName(value: unknown): UmbraUiDetailerStageName | null {
  return stages[token(3, fold(value).replace(/[^a-z]+/g, '')) - 1] ?? null;
}

export function normalizeUmbraUiPipelineSelection(
  input: unknown, fallback: Partial<UmbraUiPipelineSelection> = {},
): UmbraUiPipelineSelection {
  const value = record(input);
  const feature = token(1, label(value.feature ?? fallback.feature));
  const modelFamily = String(value.modelFamily ?? fallback.modelFamily ?? '').trim();
  const modelFamilyKey = normalizeUmbraUiModelFamilyKey(value.modelFamilyKey ?? modelFamily);
  const source = normalizeUmbraUiPipelineModelSources(value.modelSource ?? fallback.modelSource)[0];
  const plan = generationRules().pipelineTarget(0, feature, +!!modelFamilyKey, sources.indexOf(source) + 1);
  return { feature: features[(plan & 15) - 1], modelFamily, modelFamilyKey, modelSource: sources[(plan >> 4) - 1] };
}

export function createUmbraUiPipelineTargetId(value: unknown): string {
  const { feature, modelFamilyKey, modelSource } = normalizeUmbraUiPipelineSelection(value);
  return modelFamilyKey ? prefix + feature + ':' + modelFamilyKey + ':' + modelSource : '';
}

export function parseUmbraUiPipelineTargetId(value: unknown): UmbraUiPipelineSelection | null {
  const text = fold(value);
  if (!text.startsWith(prefix)) return null;
  const [feature, family, source] = text.slice(prefix.length).split(':', 3);
  const modelFamilyKey = normalizeUmbraUiModelFamilyKey(family);
  const plan = generationRules().pipelineTarget(1, token(1, label(feature)), +!!modelFamilyKey, token(2, label(source)));
  return plan ? {
    feature: features[(plan & 15) - 1], modelFamily: modelFamilyKey, modelFamilyKey, modelSource: sources[(plan >> 4) - 1],
  } : null;
}

export function pipelineContract(feature: UmbraUiPipelineFeature, adapter?: string) {
  return generationRules().pipelineContract(features.indexOf(feature) + 1,
    adapter === 'native_edit' ? 1 : adapter === 'qwen_image_controlnet' ? 2 : 0);
}

const windowUnits = 4096;
let pathPointer: number | undefined;
let pathUnits: Uint16Array | undefined;

// Preserve UTF-16 including lone surrogates, split separators and paths
// longer than one window. Canonical catalog strings need no copying.
function separators(value: string, catalog: boolean) {
  if (!value.includes('\\') && (!catalog || (!value.startsWith('/') && !value.includes('//')))) return value;
  const api = generationRules();
  pathPointer ??= api.blood_alloc(windowUnits * 2, 16);
  if (pathUnits?.buffer !== api.memory.buffer) pathUnits = new Uint16Array(api.memory.buffer, pathPointer, windowUnits);
  let result = '', prior = +catalog;
  for (let start = 0; start < value.length; start += windowUnits) {
    const n = Math.min(windowUnits, value.length - start);
    for (let i = 0; i < n; ++i) pathUnits[i] = value.charCodeAt(start + i);
    const flags = api.pipelinePath(pathPointer, n, +catalog, prior);
    prior = (flags >> 16) & 1;
    result += flags & 131072 ? String.fromCharCode(...pathUnits.subarray(0, flags & 65535)) : value.slice(start, start + n);
  }
  return result;
}

export function catalogChoice(value: unknown, catalog: boolean) {
  const raw = separators(String(value || '').trim(), catalog);
  return raw.length <= 6 && token(4, raw.toLowerCase()) === 2 ? '' : raw;
}

export function normalizeUmbraUiResourceRelativePath(value: unknown): string {
  const normalized = separators(String(value || '').trim(), true);
  const path = normalized.endsWith('/') ? normalized.slice(0, -1) : normalized;
  const slash = path.indexOf('/');
  return slash > 0 && token(4, path.slice(0, slash).toLowerCase()) === 1 ? path.slice(slash + 1) : path;
}

let supportPointer: number | undefined;
export function summarizeUmbraUiPipelineCapabilitySupport(
  input: unknown, modelSources: unknown = [],
): UmbraUiPipelineCapabilitySupportSummary {
  const raw = record(input);
  const count = normalizeUmbraUiPipelineModelSources(modelSources).length;
  const api = generationRules();
  supportPointer ??= api.blood_alloc(keys.length, 16);
  const codes = new Uint8Array(api.memory.buffer, supportPointer, keys.length);
  for (let i = 0; i < keys.length; ++i) {
    const support = record(raw[keys[i]]).support;
    // String-like non-strings accepted by the old parser never counted
    // as fixed or adjustable when the summary compared the original value.
    codes[i] = support === 'adjustable' ? 1 : support === 'fixed' ? 2 : support === 'unsupported' ? 3
      : support && typeof support === 'object' && ['adjustable', 'fixed', 'unsupported'].includes(String(support)) ? 3 : 0;
  }
  const status = (['none', 'partial', 'full'] as const)[api.pipelineSummary(supportPointer, keys.length, count)];
  const groups: UmbraUiPipelineCapabilityKey[][] = [[], [], []];
  for (let i = 0; i < keys.length; ++i) groups[codes[i] - 1].push(keys[i]);
  return { status, adjustable: groups[0], fixed: groups[1], unsupported: groups[2] };
}

// Keep ECMAScript whitespace and word boundary semantics at the input.
// Blood decides which evidence applies to the requested model type.
function architecture(adapter: boolean, family: unknown, filename: unknown) {
  const name = fold(filename);
  const raw = fold(family);
  const xl = !adapter && (token(5, normalizeUmbraUiModelFamilyKey(family)) === 1 || /\bsdxl\b|stable\s+diffusion\s+xl|\bpony\b/.test(raw));
  const sd = !adapter && /\bsd\s*1[._-]?5\b|stable\s+diffusion\s+1[._-]?5/.test(raw);
  const code = generationRules().pipelineArchitecture(+adapter, +xl, +sd,
    +/(?:^|[\s_./\\-])sdxl(?:[\s_./\\-]|$)/.test(name),
    +/(?:^|[\s_./\\-])sd[_-]?1[._-]?5(?:[\s_./\\-]|$)/.test(name),
    +(!adapter && /(?:^|[\s_./\\-])(?:pony|illustrious|noobai|nubeai|xl)(?:[\s_./\\-]|$)/.test(name)),
    +(!adapter && /(?:^|[\s_./\\-])v1[._-]?5(?:[\s_./\\-]|$)/.test(name)));
  return (['unknown', 'sdxl', 'sd15'] as const)[code];
}

export const inferUmbraUiClassicModelArchitecture = (family: unknown, checkpoint: unknown) => architecture(false, family, checkpoint);
export const inferUmbraUiIpAdapterArchitecture = (model: unknown) => architecture(true, '', model);
