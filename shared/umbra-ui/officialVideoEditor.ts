import { isOfficialVideoWorkflowId, type OfficialVideoWorkflowId } from './officialVideoWorkflow';
import { readComfyInputChoices } from './comfyInputChoices';
import { configureOfficialH3DirectorSettings, hasOfficialH3Continuity, readOfficialH3DirectorSettings, type OfficialH3DirectorSettings } from './officialH3Director';
import { configureOfficialLtxDirectorSettings, readOfficialLtxDirectorSettings, type OfficialLtxDirectorSettings } from './officialLtxDirector';
import { readOfficialVideoLoraStack, serializeOfficialVideoLoraStack, type OfficialVideoLoraRow } from './officialVideoLora';

export interface OfficialVideoEditorDraft {
  prompt: string;
  mode: string;
  width: number;
  height: number;
  durationSeconds: number;
  frameRate: number;
  seed: string;
  saveLastFrame?: boolean;
  h3?: OfficialH3DirectorSettings;
  ltx?: OfficialLtxDirectorSettings;
  loraStack?: OfficialVideoLoraRow[];
  resolution?: {
    mode: 'workflow' | 'fixed';
    followSourceAspect?: boolean;
    h3?: OfficialH3ResolutionSettings;
  };
  values: Record<string, string | number | boolean>;
  references: Array<{
    id: string;
    kind: 'image' | 'video' | 'audio';
    filename: string;
    prompt: string;
    startSeconds: number;
    durationSeconds: number;
    enabled?: boolean;
    mediaMode?: 'video' | 'audio' | 'video_audio';
    guideStrength?: number;
    trimStartSeconds?: number;
    sourceWidth?: number;
    sourceHeight?: number;
  }>;
}

export interface OfficialH3ResolutionSettings {
  aspect: string;
  resolution: string;
  input_scaling: string;
  custom_mode: 'mp' | 'fixed';
  custom_aspect_w: number;
  custom_aspect_h: number;
  custom_mp: number;
}

export const OFFICIAL_H3_ASPECTS = ['auto', '1:1', '16:9', '9:16', '2:1', '1:2', '3:2', '2:3', '4:3', '3:4', '4:5', '5:4', 'custom'] as const;
export const OFFICIAL_H3_INPUT_SCALING = ['Off', 'Auto', 'Target', 'Fit', 'Fill and crop', 'Fit and pad', 'Long side with divisible crop'] as const;
export const DEFAULT_OFFICIAL_H3_RESOLUTION: OfficialH3ResolutionSettings = {
  aspect: 'auto', resolution: 'auto', input_scaling: 'Auto', custom_mode: 'mp', custom_aspect_w: 16, custom_aspect_h: 9, custom_mp: 1,
};

export interface OfficialVideoEditorField {
  key: string;
  label: string;
  group: 'director' | 'generation';
  category: OfficialVideoSettingsCategory;
  type: 'text' | 'number' | 'boolean' | 'select';
  value: string | number | boolean;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
}

export const OFFICIAL_VIDEO_SETTINGS_CATEGORIES = [
  { id: 'resolution', label: 'Resolution and aspect ratio' },
  { id: 'models', label: 'Models and encoders' },
  { id: 'sampling', label: 'Sampling and guidance' },
  { id: 'performance', label: 'Performance and memory' },
  { id: 'upscaling', label: 'Upscaling and interpolation' },
  { id: 'post-processing', label: 'Post-processing' },
  { id: 'preview', label: 'Live preview' },
  { id: 'video-output', label: 'Video output and encoding' },
  { id: 'audio-output', label: 'Audio output' },
  { id: 'other', label: 'Other settings' },
] as const;
export type OfficialVideoSettingsCategory = (typeof OFFICIAL_VIDEO_SETTINGS_CATEGORIES)[number]['id'];

// LTX has no mode widget: these are constraints on its normal, native timeline,
// not new graph routes. Advanced lanes stay in their native timeline fields.
export const OFFICIAL_VIDEO_EDITOR_MODES = {
  'h3-26': ['T2VA', 'I2VA', 'FL2VA', 'L2VA', 'REF2VA'],
  'h3-vsa': ['REF2VA'],
  'ltx23-50': ['T2V', 'I2V', 'FLF2V', 'V2V'],
} as const;

type Ui = Record<string, any>;
type Scalar = string | number | boolean;
type Binding = { node: Ui; name: string };
type Setting = Binding & { key: string; label: string; group: 'director' | 'generation'; targets: Binding[]; inputType: string };

// Promoted switch names are ambiguous; categorize exact pinned bindings rather
// than translated labels or display titles. Unknown future fields remain visible.
const PINNED_SETTING_CATEGORIES: Record<number, Record<string, OfficialVideoSettingsCategory>> = {
  1512: {
    sampler_name: 'sampling', scheduler: 'sampling', steps: 'sampling', shift_video: 'sampling', shift_audio: 'sampling',
    enabled: 'performance', enabled_1: 'performance', enabled_7: 'performance',
    enabled_2: 'upscaling', enabled_3: 'upscaling', enabled_4: 'upscaling', enabled_5: 'upscaling', enabled_8: 'upscaling', enabled_10: 'upscaling', lora_name: 'upscaling', model_name: 'upscaling', model_name_1: 'upscaling',
    enabled_6: 'post-processing', enabled_9: 'post-processing', watermark_path: 'post-processing',
    unet_name: 'models', unet_name_1: 'models', clip_name: 'models', vae_name: 'models', vae_name_1: 'models',
  },
  3319: {
    enabled: 'models', enabled_1: 'models', unet_name: 'models', unet_name_1: 'models', vae_name: 'models', vae_name_1: 'models', clip_name1: 'models', clip_name1_1: 'models',
    model_name: 'upscaling', enabled_2: 'performance', enabled_3: 'sampling', lora_name: 'sampling', strength_model: 'sampling', sampler_name: 'sampling',
    resolution_preset: 'resolution', swap_aspect_when_not_image: 'resolution',
  },
  3420: {
    enabled: 'post-processing', enabled_4: 'post-processing', enabled_5: 'post-processing', image: 'post-processing', watermark_path: 'post-processing', watermark_path_1: 'post-processing',
    enabled_1: 'upscaling', enabled_2: 'upscaling', enabled_3: 'upscaling',
    model_name: 'post-processing', enabled_6: 'post-processing', enabled_7: 'post-processing',
  },
  3577: { enabled: 'performance', chunks: 'performance', enabled_1: 'sampling' },
  3676: { enabled: 'performance', value: 'performance', value_1: 'sampling', value_2: 'sampling' },
};

function settingCategory(setting: Setting): OfficialVideoSettingsCategory {
  const pinned = PINNED_SETTING_CATEGORIES[setting.node.id]?.[setting.name];
  if (pinned) return pinned;
  if (setting.node.type === 'Ref2VAVSAGatePatch') return 'performance';
  if (setting.node.type === 'CLIPTextEncode') return 'sampling';
  if (setting.node.type === 'DaSiWa_ResolutionScaleCalculator') return 'resolution';
  if (setting.node.type === 'DaSiWa_LTX2LoraLoader') return 'performance';
  if (setting.node.type === 'ModelPreviewOverrideKJ') return 'preview';
  if (['DaSiWaH3TiledUpscale', 'DaSiWaH3HiResRegenerate', 'DaSiWa_RTX_UpscalerRefiner'].includes(setting.node.type)) return 'upscaling';
  if (setting.node.type === 'DaSiWa_RTX_FrameGeneration') return 'post-processing';
  if (setting.node.type === 'LTXDirectorGuide') return 'sampling';
  if (setting.node.type === 'DaSiWa_EnhancedVideoCombine') {
    return ['audio_codec', 'audio_bitrate', 'crop_to_audio'].includes(setting.name) ? 'audio-output' : 'video-output';
  }
  if (VAE_FIELDS[setting.node.type]) return setting.name === 'vae_name' ? 'models' : 'performance';
  return 'other';
}
export type OfficialVideoEditorWorkflow = Ui & { nodes: Ui[]; links: unknown[] };
const MAX_SEED = BigInt('18446744073709551615');
const TOP_FIELDS: Record<string, string[]> = {
  Ref2VAVSAGatePatch: ['sparsity'],
  MiniMaxH3Director: ['ref_image_size'],
  LTXDirector: ['epsilon', 'display_mode', 'resize_method', 'img_compression'],
  CLIPTextEncode: ['text'],
  DaSiWa_LTX2LoraLoader: ['use_cache'],
  ModelPreviewOverrideKJ: ['max_resolution', 'jpeg_quality', 'suppress_default_preview', 'preview_frames', 'preview_fps', 'tiny_vae'],
  DaSiWa_EnhancedVideoCombine: ['codec', 'container', 'bit_depth', 'quality', 'log_level', 'pingpong', 'save_metadata', 'pass_frames', 'crop_to_audio', 'audio_codec', 'audio_bitrate', 'save_first_frame', 'save_last_frame'],
};
const VAE_FIELDS: Record<string, string[]> = {
  VAELoader: ['vae_name'],
  VAELoaderKJ: ['vae_name', 'device', 'weight_dtype'],
};
const RESOLUTION_FIELDS = ['no_scale', 'aspect_preset_when_not_image', 'custom_aspect_width', 'custom_aspect_height', 'mode', 'custom_divisor'];
const H3_NESTED_SETTINGS: Record<number, string> = {
  2810: 'DaSiWaH3TiledUpscale',
  2814: 'DaSiWa_RTX_FrameGeneration',
  2819: 'DaSiWaH3HiResRegenerate',
  2528: 'DaSiWa_RTX_UpscalerRefiner',
};
const LTX_GUIDE_FIELDS = ['ic_lora_name', 'ic_lora_strength'];
const record = (value: unknown): value is Ui => !!value && typeof value === 'object' && !Array.isArray(value);
const scalar = (value: unknown): value is Scalar => typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
const fail = (message: string): never => { throw new Error(`Official video editor: ${message}`); };

function workflow(source: unknown, id: OfficialVideoWorkflowId): OfficialVideoEditorWorkflow {
  if (!isOfficialVideoWorkflowId(id)) fail('unknown pinned workflow.');
  const value = typeof source === 'string' ? JSON.parse(source.replace(/^\uFEFF/, '')) : source;
  if (!record(value) || !Array.isArray(value.nodes) || !Array.isArray(value.links)
    || !Array.isArray(value.definitions?.subgraphs)) fail('expected the pinned native UI JSON with subgraph definitions.');
  const directorId = (id === 'h3-26' || id === 'h3-vsa') ? 2730 : 3678;
  const directorType = (id === 'h3-26' || id === 'h3-vsa') ? 'MiniMaxH3Director' : 'LTXDirector';
  if (value.nodes.find((node: Ui) => node.id === directorId)?.type !== directorType) fail('the source does not match this pinned workflow.');
  const result = structuredClone(value) as OfficialVideoEditorWorkflow;
  // Older H3 exports predate these append-only Enhanced Upscale widgets.
  // Match the native widget order on the editable copy.
  for (const node of allNodes(result)) {
    if (node.id === 2819 && node.type === 'DaSiWaH3HiResRegenerate' && !Object.hasOwn(node.widgets_values_named, 'temporal_chunking')) {
      // 0.5.65 inserted temporal_chunking before denoise. Keep the native
      // widget order so reopening the shot cannot shift the sharpness or strength.
      const { spatial_tiling, denoise, upscale_sharpness, ...other } = node.widgets_values_named;
      const named = { ...other, spatial_tiling, temporal_chunking: true, denoise, upscale_sharpness,
        temporal_join: 'crossfade', tile_references: 'full', tile_memory_estimate: true,
        weight_residency: 'auto', max_resident_gb: 0, refine_start: 0.6 };
      node.widgets_values_named = named;
      node.widgets_values = Object.values(named);
    }
    if (node.id !== 2810 || node.type !== 'DaSiWaH3TiledUpscale') continue;
    for (const [name, fallback] of Object.entries({ enforce_memory_budget: true, memory_reserve_pct: 5, upscale_sharpness: 1 })) {
      if (!Object.hasOwn(node.widgets_values_named || {}, name)) {
        node.widgets_values_named[name] = fallback;
        node.widgets_values.push(fallback);
      }
    }
  }
  return result;
}

function allNodes(graph: Ui): Ui[] {
  return [...graph.nodes, ...(graph.definitions?.subgraphs || []).flatMap(allNodes)];
}

function nodeById(graph: Ui, id: number, type?: string): Ui {
  const matches = allNodes(graph).filter(node => node.id === id);
  if (matches.length !== 1 || (type && matches[0].type !== type)) fail(`pinned node ${id} is missing or incompatible.`);
  return matches[0];
}

function widgetIndex(node: Ui, name: string): number {
  if (!record(node.widgets_values_named) || !Array.isArray(node.widgets_values)) fail(`node ${node.id} has no pinned named widget schema.`);
  // These pinned exports include the native widget order, including DOM widgets
  // and linked widgets. Input-slot order alone is NOT the serialization order.
  const names = Object.keys(node.widgets_values_named);
  const index = names.indexOf(name);
  if (index < 0 || names.length !== node.widgets_values.length) fail(`unknown native widget ${node.id}.${name}.`);
  return index;
}

function readWidget(node: Ui, name: string): Scalar {
  const index = widgetIndex(node, name);
  const value = node.type === 'LTXDirector' && node.properties?.has_serialized_properties
    && Object.hasOwn(node.properties, name) ? node.properties[name] : node.widgets_values_named[name];
  if (!scalar(value) || (typeof value === 'number' && !Number.isSafeInteger(value) && Number.isInteger(value))) fail(`unsafe native value ${node.id}.${name}.`);
  if (node.widgets_values[index] === undefined) fail(`missing native widget ${node.id}.${name}.`);
  return value;
}

function writeWidget(node: Ui, name: string, value: Scalar): void {
  node.widgets_values[widgetIndex(node, name)] = value;
  node.widgets_values_named[name] = value;
  if (Object.hasOwn(node.properties || {}, name) || ['LTXDirector', 'DaSiWa_SeedControl', 'DaSiWa_LTX2LoraLoader'].includes(node.type)) {
    node.properties = { ...node.properties, [name]: value };
  }
}

function jsonWidget(node: Ui, name: string): Ui {
  const raw = readWidget(node, name);
  let value;
  try { value = typeof raw === 'string' ? JSON.parse(raw) : null; } catch { fail(`invalid native ${name}.`); }
  if (!record(value)) fail(`invalid native ${name}.`);
  return structuredClone(value);
}

function settings(graph: Ui): Setting[] {
  const definitions = new Map<string, Ui>((graph.definitions?.subgraphs || []).map((item: Ui) => [item.id, item]));
  const rootNodes = new Set<Ui>(graph.nodes);
  const result: Setting[] = [];
  for (const node of allNodes(graph)) {
    const isRoot = rootNodes.has(node);
    const definition = isRoot ? definitions.get(node.type) : undefined;
    // Only VAE resources and the pinned resolution calculator expose direct
    // nested controls. Linked widgets stay owned by their promoted boundary.
    const names = (H3_NESTED_SETTINGS[node.id] === node.type
      ? Object.keys(node.widgets_values_named || {}).filter(name => !['seed', 'control_after_generate', 'memory_budget_mb'].includes(name)) : null)
      || VAE_FIELDS[node.type] || (node.id === 3600 && node.type === 'DaSiWa_ResolutionScaleCalculator' ? RESOLUTION_FIELDS
      : [3652, 3651, 3663].includes(node.id) && node.type === 'LTXDirectorGuide' ? LTX_GUIDE_FIELDS : isRoot ? TOP_FIELDS[node.type] || [] : []);
    for (const name of definition ? Object.keys(node.widgets_values_named || {}) : names) {
      const input = node.inputs?.find((port: Ui) => port.widget?.name === name);
      const boundary = definition?.inputs?.find((port: Ui) => port.name === name);
      // New native exports omit ordinary unconnected widget input slots.
      // Their live object_info schema still decides which controls are exposed.
      const type = input?.type || boundary?.type
        || (node.type === 'DaSiWaH3TiledUpscale' && ['sampler_name', 'scheduler'].includes(name) ? 'COMBO'
          : Object.hasOwn(node.widgets_values_named || {}, name) ? 'AUTO' : undefined);
      if (!type || (input && input.link != null) || !['STRING', 'INT', 'FLOAT', 'BOOLEAN', 'COMBO', 'AUTO'].includes(type)) continue;
      let targets: Binding[] = [];
      if (definition) {
        if (!boundary || !Array.isArray(boundary.linkIds) || !boundary.linkIds.length) fail(`promoted widget ${node.id}.${name} has no native destination.`);
        targets = boundary.linkIds.map((id: unknown) => {
          const link = definition.links.find((entry: Ui) => entry.id === id);
          const target = definition.nodes.find((entry: Ui) => entry.id === link?.target_id);
          const port = target?.inputs?.[link?.target_slot];
          if (!target || !port?.widget || port.widget.name !== port.name || port.link !== id) fail(`promoted widget ${node.id}.${name} has an unsupported destination.`);
          widgetIndex(target, port.name);
          return { node: target, name: port.name };
        });
      } else targets = [{ node, name }];
      const value = readWidget(node, name);
      if (!scalar(value)) continue;
      result.push({ node, name, targets, inputType: type, key: `${node.id}.${name}`,
        label: node.id === 3420 && name === 'model_name' ? 'RIFE interpolation model'
          : node.type === 'DaSiWaH3TiledUpscale' && name === 'upscale_sharpness' ? '2D latent upscale sharpness'
          : `${node.type === 'LTXDirectorGuide' ? `${node.type} ${node.id}` : node.title || definition?.name || node.type}: ${input?.label || boundary?.label || name}`,
        group: ['MiniMaxH3Director', 'LTXDirector'].includes(node.type) ? 'director' : 'generation' });
    }
  }
  return result;
}

/** Fields require an installed object_info schema; absent/incompatible fields
 * are omitted, never guessed. Keys are exact pinned node/widget names; nested
 * controls are limited to reviewed unlinked native resource and H3 post-processing inputs. */
export function getOfficialVideoEditorFields(source: unknown, id: OfficialVideoWorkflowId, objectInfo: unknown): OfficialVideoEditorField[] {
  const graph = workflow(source, id);
  if (!record(objectInfo)) return [];
  return settings(graph).filter(setting => id !== 'h3-vsa' || !['1512.enabled', '1512.enabled_1'].includes(setting.key)).flatMap(setting => {
    const descriptors = setting.targets.map(target => {
      const input = objectInfo[target.node.type]?.input;
      return input?.required?.[target.name] || input?.optional?.[target.name];
    });
    if (descriptors.some(entry => !Array.isArray(entry) || entry[1]?.hidden || entry[1]?.forceInput)) return [];
    const choices = descriptors.map(readComfyInputChoices);
    const first = descriptors[0];
    const type = choices.every(Boolean) ? 'select' : first[0] === 'STRING' ? 'text'
      : first[0] === 'BOOLEAN' ? 'boolean' : ['INT', 'FLOAT'].includes(first[0]) ? 'number' : null;
    if (!type || (type !== 'select' && descriptors.some(entry => entry[0] !== first[0]))
      || (type === 'select' && !['COMBO', 'AUTO'].includes(setting.inputType))
      || (type !== 'select' && setting.inputType !== 'AUTO' && first[0] !== setting.inputType)) return [];
    const field: OfficialVideoEditorField = { key: setting.key, label: setting.label, group: setting.group, category: settingCategory(setting), type, value: readWidget(setting.node, setting.name) };
    if (type === 'select') {
      const options = choices[0]!.filter((value): value is string => typeof value === 'string' && choices.every(list => list!.includes(value)));
      if (!options.length) return [];
      field.options = options;
    }
    if (type === 'number') {
      const mins = descriptors.map(entry => entry[1]?.min).filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
      const maxs = descriptors.map(entry => entry[1]?.max).filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
      const steps = descriptors.map(entry => entry[1]?.step).filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
      if (mins.length) field.min = Math.max(...mins);
      if (maxs.length) field.max = Math.min(...maxs);
      if (steps.length && steps.every(value => value === steps[0])) field.step = steps[0];
      else if (first[0] === 'INT') field.step = 1;
    }
    return [field];
  });
}

const LTX_MP: Record<string, number> = {
  '144p': 0.0352, '240p': 0.0977, '360p': 0.22, '480p': 0.391, '540p': 0.494, '576p': 0.396, '720p': 0.879, '900p': 1.373, '1024p': 1, '1080p': 1.978, '1152p': 2.25, '1440p': 3.516, '2160p': 7.91, '2K': 3.906, '4K': 7.91,
  '0.26 MP - Preview': 0.26, '0.36 MP - Small': 0.36, '0.52 MP - SD': 0.52, '0.65 MP - Balanced': 0.65, '0.83 MP - HD': 0.83, '1.00 MP - 1024p': 1, '1.05 MP - HD+': 1.05, '1.20 MP - HD++': 1.2, '1.35 MP - 2K lite': 1.35, '1.55 MP - 2K': 1.55, '1.65 MP - 2K+': 1.65, '1.75 MP - QHD': 1.75, '2.10 MP - FHD': 2.1, '3.30 MP - QHD+': 3.3, '4.75 MP - 2K Pro': 4.75, '6.50 MP - Production': 6.5, '8.30 MP - UHD': 8.3,
};
export const OFFICIAL_H3_RESOLUTIONS = ['auto', ...Object.keys(LTX_MP), 'custom'];

function ltxDimensions(graph: Ui): [number, number] {
  const calculator = nodeById(graph, 3600, 'DaSiWa_ResolutionScaleCalculator');
  const loader = nodeById(graph, 3319, '1680c02f-86b1-4db6-8d55-35f78dce9a59');
  if (readWidget(calculator, 'scale_from_image')) fail('source-image-derived LTX dimensions cannot be read without media inspection.');
  const aspect = String(readWidget(calculator, 'aspect_preset_when_not_image'));
  let [w, h] = aspect === 'CUSTOM'
    ? [Number(readWidget(calculator, 'custom_aspect_width')), Number(readWidget(calculator, 'custom_aspect_height'))]
    : aspect.split(' - ')[0].split(':').map(Number);
  if (readWidget(loader, 'swap_aspect_when_not_image')) [w, h] = [h, w];
  if (readWidget(calculator, 'no_scale')) return [w, h];
  const pixels = LTX_MP[String(readWidget(loader, 'resolution_preset'))] * 1024 * 1024;
  const mode = readWidget(calculator, 'mode');
  const divisor = mode === 'WAN/LTX (Div32)' ? 32 : mode === 'LTX 2-Stage (Div64)' ? 64 : mode === 'CUSTOM' ? Number(readWidget(calculator, 'custom_divisor')) : 1;
  if (![w, h, pixels, divisor].every(value => Number.isFinite(value) && value > 0)) fail('unrecognized pinned LTX resolution settings.');
  return [Math.max(divisor, Math.round(Math.sqrt(pixels * w / h) / divisor) * divisor), Math.max(divisor, Math.round(Math.sqrt(pixels * h / w) / divisor) * divisor)];
}

/** Read a fresh draft from the original JSON, never mutate it. -1 requests a
 * fresh safe uint32 at configuration time; decimal strings select Fixed mode. */
export function createOfficialVideoEditorDraft(id: OfficialVideoWorkflowId, source: unknown): OfficialVideoEditorDraft {
  const graph = workflow(source, id);
  const director = nodeById(graph, (id === 'h3-26' || id === 'h3-vsa') ? 2730 : 3678);
  const state = jsonWidget(director, 'timeline_data');
  const seed = jsonWidget(nodeById(graph, (id === 'h3-26' || id === 'h3-vsa') ? 2739 : 3720, 'DaSiWa_SeedControl'), 'seed_control_state');
  const isH3 = (id === 'h3-26' || id === 'h3-vsa');
  if (isH3 && !(OFFICIAL_VIDEO_EDITOR_MODES[id] as readonly string[]).includes(String(readWidget(director, 'mode')))) fail('Image Inpaint remains disabled; unsupported H3 mode.');
  const fps = Number(readWidget(director, 'frame_rate'));
  const references = isH3 ? (state.items || []).map((item: Ui) => {
    return { id: item.id, kind: item.type, filename: item.value, prompt: item.prompt || '', enabled: item.enabled !== false,
      ...(item.type === 'video' ? { mediaMode: item.media_mode || 'video' } : {}), startSeconds: item.type === 'image' ? 0 : item.trim_start || 0,
      durationSeconds: item.type === 'image' ? 1 : item.trim_end == null ? item.duration : item.trim_end - (item.trim_start || 0),
      ...(Number(item.source_width) > 0 && Number(item.source_height) > 0 ? { sourceWidth: Number(item.source_width), sourceHeight: Number(item.source_height) } : {}) };
  }) : (state.segments || []).map((item: Ui) => ({ id: item.id, kind: item.type, filename: item.imageFile, prompt: item.prompt || '', startSeconds: item.start / fps, durationSeconds: item.length / fps, guideStrength: item.guideStrength ?? 1, ...(item.type === 'video' ? { trimStartSeconds: (item.trimStart || 0) / fps } : {}) }));
  const [width, height] = isH3 ? [Number(readWidget(director, 'width')), Number(readWidget(director, 'height'))] : ltxDimensions(graph);
  return { prompt: isH3 ? String(readWidget(director, 'prompt')) : state.global_prompt || '',
    mode: isH3 ? String(readWidget(director, 'mode'))
      : references.some((item: Ui) => item.kind === 'video') ? 'V2V' : references.length ? references.some((item: Ui) => state.segments.find((seg: Ui) => seg.id === item.id)?.isEndFrame) ? 'FLF2V' : 'I2V' : 'T2V',
    width, height, durationSeconds: Number(readWidget(director, isH3 ? 'duration' : 'duration_seconds')), frameRate: fps,
    seed: seed.mode === 'fixed' ? checkedSeed(seed.last_seed) : '-1', saveLastFrame: true,
    resolution: { mode: 'workflow', ...(isH3 ? { h3: { ...DEFAULT_OFFICIAL_H3_RESOLUTION, ...(state.resolution || {}) } } : {}) },
    values: Object.fromEntries(settings(graph).map(setting => [setting.key, readWidget(setting.node, setting.name)])), references,
    loraStack: readOfficialVideoLoraStack(nodeById(graph, isH3 ? 2678 : 3589, 'DaSiWa_LTX2LoraLoader')),
    ...(isH3 ? { h3: readOfficialH3DirectorSettings(state) } : { ltx: readOfficialLtxDirectorSettings({ ...state, start_frame: Number(readWidget(director, 'start_frame')), duration_frames: Number(readWidget(director, 'duration_frames')) }) }) };
}

function checkedSeed(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{1,20}$/.test(value) || BigInt(value) > MAX_SEED) return fail('seed must be -1 (Random) or an unsigned decimal uint64 string.');
  return BigInt(value).toString();
}

function finite(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return fail(`${label} must be between ${min} and ${max}.`);
  return value;
}

function frames(seconds: number, fps: number, label: string): number {
  const value = seconds * fps;
  if (!Number.isSafeInteger(Math.round(value)) || Math.abs(value - Math.round(value)) > 1e-7) fail(`${label} must align to the ${fps} fps timeline grid.`);
  return Math.round(value);
}

function validateReferences(draft: OfficialVideoEditorDraft): void {
  if (!Array.isArray(draft.references)) fail('references must be an array.');
  const ids = new Set<string>();
  for (const ref of draft.references) {
    if (!record(ref) || typeof ref.id !== 'string' || !ref.id || ids.has(ref.id)) fail('reference IDs must be nonempty and unique.');
    ids.add(ref.id);
    if (!['image', 'video', 'audio'].includes(ref.kind)) fail('unsupported reference kind.');
    if (typeof ref.filename !== 'string' || !ref.filename || /[\x00-\x1f:]|^[\\/]|(^|[\\/])\.\.?([\\/]|$)/.test(ref.filename)) fail('references require staged relative ComfyUI input filenames, not paths or URLs.');
    if (typeof ref.prompt !== 'string') fail('reference prompts must be strings.');
    if (ref.enabled !== undefined && typeof ref.enabled !== 'boolean') fail('reference enabled must be true or false.');
    if (ref.mediaMode !== undefined && !['video', 'audio', 'video_audio'].includes(ref.mediaMode)) fail('unsupported video stream mode.');
    finite(ref.startSeconds, 0, 1000, 'reference startSeconds');
    finite(ref.durationSeconds, Number.EPSILON, 1000, 'reference durationSeconds');
    if (ref.guideStrength !== undefined) finite(ref.guideStrength, 0, 1, 'guide strength');
    if (ref.trimStartSeconds !== undefined) finite(ref.trimStartSeconds, 0, 1000, 'video trim start');
    if (ref.sourceWidth !== undefined || ref.sourceHeight !== undefined) {
      finite(ref.sourceWidth, 1, 65536, 'source width');
      finite(ref.sourceHeight, 1, 65536, 'source height');
    }
  }
}

function configureH3(graph: Ui, draft: OfficialVideoEditorDraft): void {
  const continuing = hasOfficialH3Continuity(draft.h3);
  const useReferences = !continuing || (draft.mode === 'REF2VA' && draft.h3?.continuity.useReferences);
  const refs = useReferences ? draft.references.filter(ref => ref.enabled !== false) : [];
  const refMods = useReferences && draft.mode === 'REF2VA' ? draft.h3?.refMods.filter(row => row.enabled && row.name && row.strength > 0) || [] : [];
  const images = refs.filter(ref => ref.kind === 'image');
  if (draft.mode !== 'REF2VA' && refs.some(ref => ref.kind !== 'image')) fail(`${draft.mode} supports image references only.`);
  if (draft.mode === 'T2VA' && refs.length) fail('T2VA does not accept references.');
  if (!continuing && ['I2VA', 'L2VA'].includes(draft.mode) && images.length !== 1) fail(`${draft.mode} requires exactly one image.`);
  if (!continuing && draft.mode === 'FL2VA' && images.length !== 2) fail('this FL2VA adapter requires first and last images; use T2VA for text-only generation.');
  if (images.some(ref => ref.startSeconds !== 0 || ref.durationSeconds !== 1)) fail('H3 images are ordered REF/endpoint tiles, not timed segments: use startSeconds=0 and durationSeconds=1.');
  if (draft.mode === 'REF2VA' && useReferences) {
    const videos = refs.filter(ref => ref.kind === 'video' && ref.mediaMode !== 'audio'), audios = refs.filter(ref => ref.kind === 'audio' || (ref.kind === 'video' && ref.mediaMode && ref.mediaMode !== 'video'));
    if (images.length > 9 || videos.length > 3 || audios.length > 3 || images.length + videos.length + audios.length > 12 || (!refs.length && !refMods.length)) fail('REF2VA requires references or RefMods, at most 9 images, 3 videos and 3 audio clips.');
    if (audios.length && !images.length && !videos.length && !refMods.length) fail('REF2VA audio requires a visual reference.');
    for (const lane of [videos, audios]) {
      if (lane.some(ref => ref.durationSeconds < 2 || ref.durationSeconds > 15) || lane.reduce((sum, ref) => sum + ref.durationSeconds, 0) > 15) fail('each H3 video/audio crop must be 2-15 seconds; each lane totals at most 15 seconds.');
    }
  }
  const counts = { image: 0, video: 0, audio: 0 };
  const items = draft.references.map((ref, order) => {
    const lane = ref.kind === 'video' && ref.mediaMode === 'audio' ? 'audio' : ref.kind;
    const slot = draft.mode === 'L2VA' ? 1 : ref.enabled === false ? counts[lane] : counts[lane]++;
    const audioSlot = ref.kind === 'video' && ref.mediaMode === 'video_audio' && ref.enabled !== false ? counts.audio++ : undefined;
    return { id: ref.id, type: ref.kind, value: ref.filename, prompt: ref.prompt, enabled: ref.enabled !== false, order, slot, start: slot,
      ...(audioSlot === undefined ? {} : { audioSlot }),
      ...(ref.sourceWidth && ref.sourceHeight ? { source_width: ref.sourceWidth, source_height: ref.sourceHeight } : {}),
      duration: ref.durationSeconds, ...(ref.kind === 'image' ? {} : { trim_start: ref.startSeconds, trim_end: ref.startSeconds + ref.durationSeconds }),
      ...(ref.kind === 'video' ? { media_mode: ref.mediaMode || 'video' } : {}) };
  });
  const notes = items.filter(item => item.enabled && item.prompt.trim()).map(item => ({ id: `attached-${item.id}`, text: `<${item.type === 'image' ? 'Picture' : item.type === 'video' && item.media_mode !== 'audio' ? 'Video' : 'Audio'} ${draft.mode === 'L2VA' ? 1 : item.slot + 1}>: ${item.prompt}`, enabled: true, start: item.start, duration: item.duration, order: item.order }));
  const resolved = [draft.prompt, ...notes.map(note => note.text)].filter(Boolean).join('\n\n');
  const director = nodeById(graph, 2730, 'MiniMaxH3Director');
  const state = jsonWidget(director, 'timeline_data');
  const builder = { ...jsonWidget(director, 'builder_state'), mode: draft.mode, duration: draft.durationSeconds,
    prompt_mode: 'simple', simple_prompt: resolved, imd: resolved, soundscape: '', music: '' };
  const resolution = draft.resolution?.mode === 'workflow'
    ? { ...DEFAULT_OFFICIAL_H3_RESOLUTION, ...draft.resolution.h3, custom_width: draft.width, custom_height: draft.height }
    : { ...DEFAULT_OFFICIAL_H3_RESOLUTION, ...state.resolution, aspect: 'custom', resolution: 'custom', custom_mode: 'fixed', custom_width: draft.width, custom_height: draft.height, input_scaling: 'Off' };
  if (!OFFICIAL_H3_ASPECTS.includes(resolution.aspect as (typeof OFFICIAL_H3_ASPECTS)[number])
    || !OFFICIAL_H3_RESOLUTIONS.includes(resolution.resolution)
    || !OFFICIAL_H3_INPUT_SCALING.includes(resolution.input_scaling as (typeof OFFICIAL_H3_INPUT_SCALING)[number])
    || !['mp', 'fixed'].includes(resolution.custom_mode)) fail('unsupported H3 resolution settings.');
  if (resolution.aspect === 'custom') {
    finite(resolution.custom_aspect_w, 1, 8192, 'custom aspect width');
    finite(resolution.custom_aspect_h, 1, 8192, 'custom aspect height');
  }
  if (resolution.resolution === 'custom' && resolution.custom_mode === 'mp') finite(resolution.custom_mp, 0.01, 64, 'custom megapixels');
  const aspectReference = refs.find(ref => ref.kind !== 'audio' && ref.mediaMode !== 'audio');
  if (draft.resolution?.mode === 'workflow' && resolution.aspect === 'auto' && aspectReference
    && !(resolution.resolution === 'custom' && resolution.custom_mode === 'fixed')
    && !aspectReference.sourceWidth) fail('Auto aspect needs source dimensions. Re-upload the first visual reference or select an aspect ratio.');
  Object.assign(state, { items, prompt_blocks: notes, builder_state: builder, resolved_prompt: resolved, resolution });
  if (draft.h3) Object.assign(state, configureOfficialH3DirectorSettings(state, draft.h3, draft));
  else Object.assign(state, { refmods: [], continuity: { ...state.continuity, operation: 'new', capture: false, source_id: '', source_video_id: '' } });
  for (const [name, value] of Object.entries({ mode: draft.mode, prompt: resolved, width: draft.width, height: draft.height,
    duration: draft.durationSeconds, frame_rate: draft.frameRate, timeline_data: JSON.stringify(state), builder_state: JSON.stringify(builder) })) writeWidget(director, name, value);
}

function configureLtx(graph: Ui, draft: OfficialVideoEditorDraft): void {
  const retaking = draft.ltx?.retake.enabled === true;
  const rendering = nodeById(graph, 3676, '3592290c-211c-4422-8399-46a8c4affb49');
  const hasGuides = !retaking && (draft.references.some(ref => (ref.guideStrength ?? 1) > 0)
    || (draft.ltx?.motion.enabled && draft.ltx.motion.segments.some(clip => clip.strength > 0)));
  // This pinned first-pass-only branch bypasses DirectorCropGuides and exports
  // appended conditioning frames as part of the video.
  if (hasGuides && !readWidget(rendering, 'value_1') && !readWidget(rendering, 'value_2')) {
    fail('Enable 2nd PASS for image or motion guides. This pinned workflow exports extra guide frames when only the first pass is enabled.');
  }
  if (draft.references.some(ref => ref.kind === 'audio')) fail('Place LTX audio references in the audio lane.');
  if (!retaking) {
    if (draft.mode === 'T2V' && draft.references.length) fail('T2V does not accept references.');
    if (draft.mode !== 'T2V' && !draft.references.length) fail(`${draft.mode} requires references.`);
    if (['I2V', 'FLF2V'].includes(draft.mode) && draft.references.some(ref => ref.kind !== 'image')) fail(`${draft.mode} requires image references.`);
    if (draft.mode === 'V2V' && draft.references.some(ref => ref.kind !== 'video')) fail('V2V requires video references.');
  }
  const duration = frames(draft.durationSeconds, draft.frameRate, 'durationSeconds');
  const segments = draft.references.map(ref => ({ id: ref.id, type: ref.kind, imageFile: ref.filename, fileName: ref.filename.split(/[\\/]/).pop(),
    prompt: ref.prompt, start: frames(ref.startSeconds, draft.frameRate, 'reference startSeconds'), length: frames(ref.durationSeconds, draft.frameRate, 'reference durationSeconds'),
    trimStart: frames(ref.trimStartSeconds ?? 0, draft.frameRate, 'video trim start'), isEndFrame: false, guideStrength: ref.guideStrength ?? 1 })).sort((a, b) => a.start - b.start);
  if (!retaking && segments.some(seg => seg.length < 1 || seg.start + seg.length > duration)) fail('LTX segments must fit entirely inside the generation timeline.');
  if (!retaking && segments.some((seg, i) => i > 0 && seg.start < segments[i - 1].start + segments[i - 1].length)) fail('overlapping LTX local-prompt segments are not supported.');
  if (segments.some(seg => seg.prompt.includes('|'))) fail('LTX local prompts cannot contain | (the native relay delimiter).');
  if (!retaking && draft.mode === 'FLF2V') {
    if (segments.length !== 2 || segments[0].start !== 0 || segments[0].length !== 1 || segments[1].start !== duration - 1 || segments[1].length !== 1) fail('FLF2V requires one-frame images at the first and last target frames.');
    segments[1].isEndFrame = true;
  }
  // Match native commitChanges: leading gaps join the first prompt; later gaps
  // and the trailing tail join the previous prompt. Nothing invents a shot.
  const lengths: number[] = [];
  let cursor = 0;
  for (const segment of segments) {
    const gap = segment.start - cursor;
    if (lengths.length) lengths[lengths.length - 1] += gap;
    lengths.push(segment.length + (lengths.length ? 0 : gap));
    cursor = segment.start + segment.length;
  }
  if (lengths.length) lengths[lengths.length - 1] += duration - cursor;
  const director = nodeById(graph, 3678, 'LTXDirector');
  const state = jsonWidget(director, 'timeline_data');
  Object.assign(state, { global_prompt: draft.prompt, normalStartFrame: 0, normalDurationFrames: duration, segments, mainTrackEnabled: true,
    ...(!draft.ltx ? { retakeMode: false, retakeVideo: null, motionSegments: [], audioSegments: [], motionTrackEnabled: false, audioTrackEnabled: true, overrideAudio: false } : {}) });
  const values = { start_second: 0, end_second: draft.durationSeconds, duration_seconds: draft.durationSeconds,
    start_frame: 0, end_frame: duration, duration_frames: duration, frame_rate: draft.frameRate,
    custom_width: draft.width, custom_height: draft.height, timeline_data: JSON.stringify(state),
    local_prompts: segments.map(seg => seg.prompt).join(' | '), segment_lengths: lengths.join(','), guide_strength: segments.map(seg => seg.guideStrength.toFixed(2)).join(','),
    use_custom_audio: false, use_custom_motion: false, override_audio: false };
  for (const [name, value] of Object.entries(values)) writeWidget(director, name, value);
  Object.assign(director.properties, { global_prompt: draft.prompt, has_serialized_properties: true, retakeMode: false,
    mainTrackEnabled: true, motionTrackEnabled: false, audioTrackEnabled: true, overrideAudio: false, audioTrackWasEnabledBeforeOverride: false });
  if (draft.ltx) {
    const advanced = configureOfficialLtxDirectorSettings(state, draft.ltx, { durationFrames: duration, frameRate: draft.frameRate });
    for (const [name, value] of Object.entries(advanced.widgets)) writeWidget(director, name, value);
    Object.assign(director.properties, advanced.properties);
  }
  const calculator = nodeById(graph, 3600, 'DaSiWa_ResolutionScaleCalculator');
  if (draft.resolution?.mode === 'workflow') {
    // This pinned calculator has no image wire. Supply the reference aspect via
    // its existing CUSTOM ratio widgets, keeping native scaling and topology.
    if (draft.resolution.followSourceAspect) {
      const ref = draft.references.find(ref => ref.kind !== 'audio');
      if (!ref) return fail('Image aspect requires a visual reference with source dimensions.');
      const width = finite(ref.sourceWidth, 1, 8192, 'reference aspect width');
      const height = finite(ref.sourceHeight, 1, 8192, 'reference aspect height');
      for (const [name, value] of Object.entries({ aspect_preset_when_not_image: 'CUSTOM', custom_aspect_width: width, custom_aspect_height: height })) writeWidget(calculator, name, value);
    }
    const dimensions = ltxDimensions(graph);
    for (const dimension of dimensions) {
      finite(dimension, 32, 8192, 'calculated LTX resolution');
      if (!Number.isInteger(dimension) || dimension % 32) fail('Calculated LTX dimensions must be multiples of 32. Use Div32/Div64 snapping, or valid custom pixel dimensions with No Scale.');
    }
  } else {
    for (const [name, value] of Object.entries({ no_scale: true, scale_from_image: false, aspect_preset_when_not_image: 'CUSTOM', custom_aspect_width: draft.width, custom_aspect_height: draft.height })) writeWidget(calculator, name, value);
    if (readWidget(director, 'resize_method') === 'maintain aspect ratio') writeWidget(director, 'resize_method', 'crop');
    const loader = nodeById(graph, 3319, '1680c02f-86b1-4db6-8d55-35f78dce9a59');
    writeWidget(loader, 'swap_aspect_when_not_image', false);
    writeWidget(calculator, 'swap_aspect_when_not_image', false);
  }
}

/** Configure only existing widgets/properties on a structured clone. No API
 * graph is built here: SHA verification and native graphToPrompt remain in the
 * iframe bridge. Installed catalog choices/ranges still need runtime validation. */
export function configureOfficialVideoEditor(source: unknown, id: OfficialVideoWorkflowId, draft: OfficialVideoEditorDraft): OfficialVideoEditorWorkflow {
  const original = workflow(source, id);
  if (!record(draft) || typeof draft.prompt !== 'string' || !record(draft.values)) fail('invalid draft.');
  if (draft.saveLastFrame !== undefined && typeof draft.saveLastFrame !== 'boolean') fail('invalid last-frame export setting.');
  if (draft.resolution && (!record(draft.resolution) || !['workflow', 'fixed'].includes(draft.resolution.mode)
    || (draft.resolution.followSourceAspect !== undefined && typeof draft.resolution.followSourceAspect !== 'boolean')
    || (draft.resolution.h3 !== undefined && !record(draft.resolution.h3)))) fail('invalid resolution configuration.');
  if (!(OFFICIAL_VIDEO_EDITOR_MODES[id] as readonly string[]).includes(draft.mode)) fail(`unsupported mode ${draft.mode}; Image Inpaint remains disabled.`);
  const grid = (id === 'h3-26' || id === 'h3-vsa') ? 32 : 64;
  for (const [label, value] of [['width', draft.width], ['height', draft.height]] as const) {
    finite(value, grid, 8192, label);
    if (!Number.isInteger(value) || value % grid) fail(`${label} must be a multiple of ${grid} pixels for this pinned workflow.`);
  }
  finite(draft.durationSeconds, (id === 'h3-26' || id === 'h3-vsa') ? 0.1 : 1 / draft.frameRate, 1000, 'durationSeconds');
  finite(draft.frameRate, (id === 'h3-26' || id === 'h3-vsa') ? 0.1 : 1, 240, 'frameRate');
  if (id === 'ltx23-50' && !Number.isInteger(draft.frameRate)) fail('LTX frameRate must be an integer.');
  if (id === 'h3-vsa') {
    if (draft.values['1512.enabled'] || draft.values['1512.enabled_1']) fail('Sparse Attention requires attention overrides and H3 cache disabled.');
    if (hasOfficialH3Continuity(draft.h3) || draft.h3?.continuity.capture) fail('Use standard DaSiWa for continuation; Sparse Attention continuity is not qualified.');
    if (draft.h3?.refMods.some(row => row.enabled && row.name && row.strength > 0)) fail('RefMods are not qualified for the Sparse Attention experiment.');
  }
  validateReferences(draft);
  const graph = structuredClone(original);
  const available = new Map(settings(graph).map(setting => [setting.key, setting]));
  for (const [key, value] of Object.entries(draft.values)) {
    const setting = available.get(key);
    if (!setting || !scalar(value) || typeof value !== typeof readWidget(setting.node, setting.name)
      || (setting.inputType === 'INT' && !Number.isSafeInteger(value))) return fail(`unknown or invalid setting ${key}.`);
    writeWidget(setting.node, setting.name, value);
    for (const target of setting.targets) writeWidget(target.node, target.name, value);
  }
  // Umbra exports from the encoded video into its own output subfolder. Keep
  // native history intact and avoid the upstream beside-video PNG duplicate.
  if (draft.saveLastFrame !== undefined) {
    for (const node of allNodes(graph)) {
      if (node.type === 'DaSiWa_EnhancedVideoCombine') writeWidget(node, 'save_last_frame', false);
    }
  }
  if ((id === 'h3-26' || id === 'h3-vsa')) configureH3(graph, draft);
  else configureLtx(graph, draft);
  if ((id === 'h3-26' || id === 'h3-vsa') && (hasOfficialH3Continuity(draft.h3) || draft.h3?.continuity.capture)) {
    if (allNodes(graph).some(node => node.type === 'DaSiWa_EnhancedVideoCombine' && (readWidget(node, 'pingpong') || readWidget(node, 'crop_to_audio')))) {
      fail('continuity checkpoints require unchanged timing. Turn off Ping-pong and Crop to audio before generating.');
    }
  }
  if (draft.loraStack !== undefined) writeWidget(nodeById(graph, (id === 'h3-26' || id === 'h3-vsa') ? 2678 : 3589, 'DaSiWa_LTX2LoraLoader'), 'stack_data', serializeOfficialVideoLoraStack(draft.loraStack));
  const seedNode = nodeById(graph, (id === 'h3-26' || id === 'h3-vsa') ? 2739 : 3720, 'DaSiWa_SeedControl');
  const state = jsonWidget(seedNode, 'seed_control_state');
  // The native INT widget can coerce uint64 strings to lossy numbers. For the
  // editor's random mode, sample a safe exact uint32 and prevent the upstream
  // queue hook from replacing it with an unsafe uint64 roll during capture.
  if (draft.seed === '-1' && !globalThis.crypto?.getRandomValues) return fail('cryptographic random seed generation is unavailable.');
  const seed = draft.seed === '-1'
    ? globalThis.crypto.getRandomValues(new Uint32Array(1))[0].toString()
    : checkedSeed(draft.seed);
  Object.assign(state, { mode: 'fixed', last_seed: seed,
    recent: [seed, ...(Array.isArray(state.recent) ? state.recent.filter((value: unknown) => typeof value === 'string' && /^\d+$/.test(value) && value !== seed) : [])].slice(0, 10) });
  writeWidget(seedNode, 'seed_value', seed);
  writeWidget(seedNode, 'seed_control_state', JSON.stringify(state));
  return graph;
}
