import { extname } from 'node:path';
import type { UmbraUiControlPreprocessorSettings } from '../UmbraUiInpaintService';
import { normalizeUmbraUiModelFamilyKey, normalizeUmbraUiPipelineFeature } from './PipelineCatalog';
import {
  type UmbraUiInpaintAdapter, type UmbraUiPipelineDescriptor, type UmbraUiPipelineModelSource,
} from '../../shared/umbra-ui/pipelineTypes';
import { runBlood } from './BloodSession';
import { projectWorkflowResources, resolveWorkflowResources, type WorkflowPort } from './WorkflowResources';

type Source = UmbraUiPipelineModelSource;
type Profile = {
  family: number | null;
  media: 'image' | 'video';
  video: 'wan22' | 'ltx23' | 'ltx25' | 'minimax_h3' | '';
  mode: 'text_to_video' | 'image_to_video' | 'video_to_video' | 'reference_to_video' | '';
  pipelines: {
    index: number; sources: Source[]; adapter: UmbraUiInpaintAdapter | ''; instruction: boolean;
    defaults: boolean; names: { source: Source; index: number }[];
  }[];
  ports: WorkflowPort[];
};

const text = (value: unknown) => String(value || '').trim();
const lower = (value: unknown) => text(value).toLowerCase();
const sourceToken = (value: unknown) => lower(value).replace(/[\s-]+/g, '_');
const modelPath = (value: unknown) => text(value).replace(/\\/g, '/').slice(0, 500);
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

// Keep JS conversion, original path strings, UTF-16 truncation
// and exact defaults on the host. Only source labels and presence cross IPC.
function projectDeclaration(input: unknown) {
  const raw = record(input);
  const feature = normalizeUmbraUiPipelineFeature(raw.feature || raw.mode);
  const familyValue = raw.modelFamily || raw.model_family || raw.family;
  const family = text(familyValue).slice(0, 120);
  const familyKey = normalizeUmbraUiModelFamilyKey(family);
  const source = raw.modelSources ?? raw.model_sources ?? raw.modelTypes ?? raw.model_types;
  const sources = Array.isArray(source) ? source : source == null ? [] : [source];
  const rank = Number(raw.priority);
  const priority = Number.isFinite(rank) ? Math.floor(rank) : 0;
  const values = record(raw.defaults);
  const names = Object.entries(record(values.modelNamesBySource ?? values.model_names_by_source))
    .map(([key, value]) => ({ key: sourceToken(key), name: modelPath(value) }));
  const numeric = (key: string, alias?: string) => {
    const value = Number(values[key] ?? (alias ? values[alias] : undefined));
    return Number.isFinite(value) ? value : undefined;
  };
  const defaults = {
    modelName: modelPath(values.modelName || values.model_name) || undefined,
    modelNamesBySource: undefined as Partial<Record<Source, string>> | undefined,
    adapterModelName: modelPath(values.adapterModelName || values.adapter_model_name) || undefined,
    steps: numeric('steps'), cfg: numeric('cfg'), denoise: numeric('denoise'),
    samplerName: text(values.samplerName || values.sampler_name).slice(0, 120) || undefined,
    scheduler: text(values.scheduler).slice(0, 120) || undefined,
    width: numeric('width'), height: numeric('height'), clipSkip: numeric('clipSkip', 'clip_skip'),
  };
  return { family, familyKey, feature, priority, defaults, names, spec: {
    feature: feature || '', family: String(familyKey), inherit: !familyValue,
    sources: Array.from(sources, sourceToken), priority: String(priority),
    adapter: lower(raw.inpaintAdapter || raw.inpaint_adapter),
    instruction: (raw.instructionEditing ?? raw.instruction_editing) === true,
    defaults: Object.values(defaults).some(value => value !== undefined),
    names: names.map(({ key, name }) => name ? key : ''),
  } };
}

export async function describePipelineGraph(graph: Record<string, unknown>, includeResources = false) {
  const entries = Object.entries(graph);
  const metadata: { family: string; key: string; media: string; video: string; mode: string }[] = [];
  const declarations: ReturnType<typeof projectDeclaration>[] = [];
  for (const [, node] of entries) {
    const meta = (node as { _meta?: Record<string, unknown> } | null)?._meta;
    if (!meta || typeof meta !== 'object') continue;
    const family = text(meta.umbra_model_family);
    const media = lower(meta.umbra_media_type);
    if (family || media) metadata.push({
      family, key: normalizeUmbraUiModelFamilyKey(family.slice(0, 120)), media,
      video: lower(meta.umbra_video_family), mode: lower(meta.umbra_video_mode),
    });
    if (Array.isArray(meta.umbra_ui_pipelines)) {
      for (const raw of meta.umbra_ui_pipelines) declarations.push(projectDeclaration(raw));
    }
    const single = meta.umbra_ui_pipeline;
    if (single && typeof single === 'object' && !Array.isArray(single)) declarations.push(projectDeclaration(single));
  }
  const nodes = includeResources ? projectWorkflowResources(entries) : [];
  const profile = await runBlood<Profile>('pipeline-compile', {
    action: 'describe', declarations: declarations.map(row => row.spec),
    metadata: metadata.map(({ family, key, media, video, mode }) => ({ family: String(key), declared: !!family, media, video, mode })),
    resources: nodes.map(node => node.spec),
  });
  const fallback = profile.family == null ? undefined : metadata[profile.family];
  const pipelines: UmbraUiPipelineDescriptor[] = profile.pipelines.map(entry => {
    const row = declarations[entry.index];
    const { defaults } = row;
    for (const { source, index } of entry.names) (defaults.modelNamesBySource ??= {})[source] = row.names[index].name;
    return {
      feature: row.feature!, modelFamily: row.spec.inherit ? fallback!.family.slice(0, 120) : row.family,
      modelFamilyKey: row.spec.inherit ? fallback!.key : row.familyKey,
      modelSources: entry.sources, priority: row.priority, locked: true,
      ...(entry.adapter ? { inpaintAdapter: entry.adapter } : {}),
      ...(entry.instruction ? { instructionEditing: true } : {}),
      ...(entry.defaults ? { defaults } : {}),
    };
  });
  const modelFamily = fallback?.family || pipelines[0]?.modelFamily;
  return {
    mediaType: profile.media,
    ...(modelFamily ? { modelFamily } : {}),
    ...(pipelines.length ? { umbraUiPipelines: pipelines } : {}),
    resources: resolveWorkflowResources(nodes, profile.ports),
    ...(profile.video ? { videoFamily: profile.video } : {}),
    ...(profile.mode ? { videoMode: profile.mode } : {}),
  };
}

type Generation = {
  mediaType?: string; outputOwner?: string; outputMode?: string;
  video?: {
    family: string; mode: string; sourceVideoName?: string; format?: string; codec?: string;
    minimaxH3?: { director: { imageInpaint: boolean } };
    ltx?: { omniForge: { enabled: boolean; retake: { enabled: boolean }; mainTrackEnabled: boolean; segments: { type: string }[] } };
  };
};

export type PipelineRoute = {
  outputMode: string; imageMode: string; layoutMode: string; task: 'txt2img' | 'img2img' | 'ref2img';
  issue: string; pinned: boolean; clipSkip: boolean; freeze: boolean; video: boolean; h3: boolean;
  inpaint: boolean; ui: boolean; container: 'Auto' | 'MP4'; codec: 'Auto' | 'H.264';
};

// Return a possible staging issue alongside routing. The host must still
// validate a requested pin before reporting an unstaged input.
export function planPipelineCompilation(generation: Generation, context: {
  omni?: boolean; selected?: UmbraUiPipelineDescriptor; origin?: string;
  subfolder?: string; seedMode?: unknown; sourceImageName?: string;
}) {
  const video = generation.video;
  const omni = context.omni ? video?.ltx?.omniForge : undefined;
  const caps = context.selected?.capabilities;
  return runBlood<PipelineRoute>('pipeline-compile', {
    action: context.omni ? 'omni' : 'compile', media: generation.mediaType || '', owner: generation.outputOwner || '',
    requested: lower(generation.outputMode), selected: context.selected?.feature || '', origin: context.origin || '',
    subfolder: !!context.subfolder, seedMode: lower(context.seedMode), restricted: !!caps, clipSkip: caps?.clipSkip.support || '',
    stagedImage: !!text(context.sourceImageName), stagedVideo: !!text(video?.sourceVideoName),
    present: !!video, family: video?.family, mode: video?.mode, imageInpaint: !!video?.minimaxH3?.director.imageInpaint,
    format: video?.format, codec: video?.codec, omni: !!omni?.enabled, retake: !!omni?.retake?.enabled,
    mainTrack: !!omni?.mainTrackEnabled, segment: !!omni?.segments?.some(segment => segment.type === 'image'),
  });
}

// JS Number coercion handles multipart strings, including hexadecimal,
// whitespace and exponent notation. Omitted values use Blood's defaults.
export function planControlPreprocess(form: { get(key: string): unknown }, file: unknown, extensions: ReadonlySet<string>) {
  const image = file as { name?: unknown; arrayBuffer?: unknown; size?: unknown } | null;
  const uploaded = !!image && typeof image === 'object' && typeof image.name === 'string'
    && typeof image.arrayBuffer === 'function' && Number(image.size) > 0;
  const numeric = (key: string) => {
    const raw = form.get(key);
    const value = Number(raw);
    return raw !== null && raw !== '' && Number.isFinite(value) ? value : undefined;
  };
  const flag = (key: string) => String(form.get(key) || 'true');
  return runBlood<UmbraUiControlPreprocessorSettings | { issue: string }>('pipeline-compile', {
    action: 'control', uploaded, supported: uploaded && extensions.has(extname(image.name as string).toLowerCase()),
    controlType: lower(form.get('controlType') || 'raw'),
    processorResolution: numeric('processorResolution'), lowThreshold: numeric('lowThreshold'),
    highThreshold: numeric('highThreshold'), detectBody: flag('detectBody'), detectFace: flag('detectFace'),
    detectHands: flag('detectHands'), maxFaces: numeric('maxFaces'), minimumConfidence: numeric('minimumConfidence'),
    scoreThreshold: numeric('scoreThreshold'), distanceThreshold: numeric('distanceThreshold'),
    normalStrength: numeric('normalStrength'), backgroundThreshold: numeric('backgroundThreshold'),
    safeMode: flag('safeMode'), processorSeed: numeric('processorSeed'),
  });
}
