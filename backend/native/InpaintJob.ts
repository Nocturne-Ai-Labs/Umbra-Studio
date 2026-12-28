import type { InpaintUpload } from './InpaintTools';
import { runBlood } from './BloodSession';
import { generationRules } from './GenerationRules';
import { promptOrdinal, servicePhase } from './JobState';
import type { UmbraUiPipelineDescriptor } from '../../shared/umbra-ui/pipelineTypes';
import { normalizeUmbraUiModelFamilyKey } from './PipelineCatalog';
import { normalizeImagePipelineSettings } from './PrompterControls';
import { compileMossLayoutPrompt } from '../../shared/umbra-ui/mossLayout';
import type {
  UmbraUiInpaintJob as Job, UmbraUiInpaintJobItem as Item, UmbraUiInpaintSettings as Settings,
  UmbraUiInpaintControlLayer as Control, UmbraUiInpaintReferenceLayer as Reference,
} from '../UmbraUiInpaintService';

type Fields = { get(key: string): unknown };
type Hires = NonNullable<Settings['hiresFix']>;
type FormPlan = Pick<Settings, 'mossLayout' | 'canvasProjectId' | 'prompt' | 'negativePrompt'
  | 'promptSegments' | 'loras' | 'workflowResources' | 'checkpointName' | 'samplerName' | 'scheduler'
  | 'infillColor' | 'inpaintModelName'> & Partial<Pick<Settings, 'generationRegionX' | 'generationRegionY'
    | 'generationRegionWidth' | 'generationRegionHeight'>> & { hiresFix: Hires; issue: string };

export function inpaintFields(form: Fields, defaults: Hires, parse: (name: string, fallback: unknown) => unknown) {
  const field = (key: string) => String(form.get(key) || '');
  const frame = (key: string) => form.get(key) == null ? undefined : Number(form.get(key));
  const list = (key: string, limit: number) => {
    const values = parse(key, []);
    return Array.isArray(values) ? values.slice(0, limit) : [];
  };
  const resources = parse('workflowResources', {});
  // Project the form limits before serializing. File parts and the multipart
  // object are never sent through the JSON lane.
  return runBlood<FormPlan>('inpaint-job', {
    action: 'form', defaults, hiresFix: parse('hiresFix', {}),
    promptSegments: list('promptSegments', 64), loras: list('loras', 128),
    workflowResources: resources && typeof resources === 'object' && !Array.isArray(resources)
      ? Object.fromEntries(Object.entries(resources).slice(0, 64)) : {},
    mossLayout: field('mossLayout'), canvas: form.get('outputTask') === 'canvas',
    canvasProjectId: field('canvasProjectId'), prompt: field('prompt'), negativePrompt: field('negativePrompt'),
    checkpointName: field('checkpointName'), samplerName: field('samplerName'), scheduler: field('scheduler'),
    infillColor: field('infillColor'), inpaintModelName: field('inpaintModelName'),
    generationRegionX: frame('generationRegionX'), generationRegionY: frame('generationRegionY'),
    generationRegionWidth: frame('generationRegionWidth'), generationRegionHeight: frame('generationRegionHeight'),
  });
}

type Workflow<P> = { mediaType?: string; compatible?: boolean; missing?: string[]; umbraUiPipelines?: P[] };
export async function selectInpaintPipeline<P extends UmbraUiPipelineDescriptor>(
  settings: Pick<Settings, 'mossLayout' | 'modelFamily' | 'modelSource' | 'inpaintAdapter'>, workflow?: Workflow<P>,
) {
  const candidates = [...(workflow?.umbraUiPipelines || [])];
  const index = await runBlood<number>('inpaint-job', {
    action: 'pipeline', moss: settings.mossLayout === true, source: settings.modelSource,
    family: normalizeUmbraUiModelFamilyKey(settings.modelFamily), adapter: settings.inpaintAdapter,
    loaded: !!workflow, video: workflow?.mediaType === 'video', compatible: !!workflow?.compatible,
    missing: workflow?.missing?.join(', '),
    pipelines: candidates.map(p => ({
      feature: p.feature, family: p.modelFamilyKey, sources: p.modelSources, priority: p.priority, adapter: p.inpaintAdapter,
    })),
  });
  if (!Number.isInteger(index) || !candidates[index]) throw new Error('The selected Umbra image workflow could not be loaded.');
  return candidates[index];
}

export function stageInpaintJob(
  job: Pick<Job, 'id' | 'workflowId' | 'prompt' | 'width' | 'height'> & { source: string; mask: string },
  samples: number, increment: number, seed: number, time: number, ids: string[],
  controls: Pick<Control, 'image'>[], references: Pick<Reference, 'image' | 'mask'>[],
) {
  return runBlood<{ job: Job; uploads: InpaintUpload[] }>('inpaint-job', {
    ...job, action: 'stage', samples, increment, seed, time, ids,
    controlNames: controls.map(layer => layer.image?.name || ''),
    referenceNames: references.map(layer => ({ name: layer.image?.name || '', maskName: layer.mask?.name })),
  });
}

type UploadedControl = Omit<Control, 'image'> & { imageInputName: string };
type UploadedReference = Omit<Reference, 'image' | 'mask'> & { imageInputName: string; maskInputName?: string };
type Template = {
  power: Record<string, unknown> & { generation: Record<string, unknown> };
  inpaint: Record<string, unknown>;
  clients: string[];
  wire: [string, string, string, string, string, string];
};

// The shared MOSS compiler and image settings normalizer also drive the
// graph compiler. The core assembles both metadata schemas once per job.
export async function inpaintMetadataTemplate(
  settings: Settings, sourceName: string, dimensions: Pick<Job, 'width' | 'height'> & Partial<Pick<Job, 'id' | 'total'>>,
  uploads: { controls: UploadedControl[]; references: UploadedReference[] }, compiledLayout?: string,
) {
  const { controlLayers, referenceLayers, outputFolder, ...fields } = settings;
  const prompt = settings.mossLayout
    ? compiledLayout ?? compileMossLayoutPrompt(settings.prompt, settings.layoutRegions || [], {
      x: settings.generationRegionX, y: settings.generationRegionY,
      width: settings.generationRegionWidth, height: settings.generationRegionHeight,
    }, settings)
    : settings.prompt;
  return runBlood<Template>('inpaint-job', {
    action: 'template', settings: fields, prompt, sourceName, width: dimensions.width, height: dimensions.height,
    jobId: dimensions.id, samples: dimensions.total,
    imagePipeline: normalizeImagePipelineSettings(settings.imagePipeline),
    controls: uploads.controls.map(({ imageInputName, ...layer }) => layer),
    references: uploads.references.map(({ imageInputName, maskInputName, ...layer }) => ({
      ...layer, hasInfluenceMask: !!maskInputName,
    })),
  });
}

export function bindInpaintSample(
  template: Template, item: Pick<Item, 'id' | 'seed'>, count: number, ppuid: string, generationUid: string,
) {
  const power = {
    ...template.power, ppuid, generationUid, ...promptOrdinal(item.id, count),
    generation: { ...template.power.generation, seed: item.seed },
  };
  return { power, inpaint: { ...template.inpaint, seed: item.seed } };
}

export function inpaintPhase(job: Pick<Job, 'status' | 'updatedAt'>, now = 0) {
  return generationRules().inpaintPhase(servicePhase(job.status), now, job.updatedAt);
}
