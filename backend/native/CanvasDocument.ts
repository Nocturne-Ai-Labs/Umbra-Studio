import { normalizeMossPromptField } from '../../shared/umbra-ui/mossPromptFields';
import { normalizeImagePipelineSettings } from './PrompterControls';
import { parseFlux3LayoutRegions } from '../../shared/umbra-ui/flux3Edit';
import { runBlood } from './BloodSession';

export function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function safeId(value: unknown, fallback = ''): string {
  const normalized = String(value || '').trim().replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 120);
  return normalized || fallback;
}

function attachGenerationSettings(plan: Record<string, any> | null, rawSettings: unknown): Record<string, any> | null {
  if (!plan) return null;
  const settings = asRecord(rawSettings);
  const { workflowResources: resources, promptSegments: segments, ...fields } = plan;
  const workflowResources = Object.fromEntries(resources.map(({ key, value }: { key: string; value: string }) => [key, value]));
  const promptSegments = segments.map((metadata: Record<string, unknown>, index: number) => {
    const segment = asRecord(settings.promptSegments[index]);
    const moss = normalizeMossPromptField(segment.moss);
    return { ...metadata, text: String(segment.text || '').slice(0, 1_000_000), ...(moss ? { moss } : {}) };
  });
  return {
    layoutRegions: parseFlux3LayoutRegions(settings.layoutRegions),
    ...fields,
    imagePipeline: normalizeImagePipelineSettings(settings.imagePipeline),
    workflowResources,
    promptSegments,
    negativePrompt: String(settings.negativePrompt || '').slice(0, 1_000_000),
    tiledVae: cloneJson(asRecord(settings.tiledVae)),
    hiresFix: cloneJson(asRecord(settings.hiresFix)),
    detailerPipeline: (Array.isArray(settings.detailerPipeline) ? settings.detailerPipeline : []).slice(0, 64).map((stage: unknown) => cloneJson(asRecord(stage))),
  };
}


// The native command receives bounded generation rows and scalar settings.
// Keep opaque signatures, prompt content and shared UI-specific codecs local.
function generationInputs(raw: unknown) {
  const settings = asRecord(raw);
  if (!Object.keys(settings).length) return undefined;
  return {
    editArea: settings.editArea,
    workflowResources: Object.entries(asRecord(settings.workflowResources)).slice(0, 64)
      .map(([key, value]) => ({ key, value: String(value || '') })),
    promptSegments: rows(settings.promptSegments, 64).map(({ id, label, slotType, variantId, variantName, preserveRepeatedTerms }) =>
      ({ id, label, slotType, variantId, variantName, preserveRepeatedTerms })),
    loras: rows(settings.loras, 64).map(item => ({
      id: item.id, name: item.name, modelFamilyKey: item.modelFamilyKey, enabled: item.enabled,
      strengthModel: numeric(item.strengthModel), strengthClip: numeric(item.strengthClip),
      trainedTags: strings(item.trainedTags, 512), triggerWords: strings(item.triggerWords, 512),
      thumbnailUrl: item.thumbnailUrl, thumbnailUrls: strings(item.thumbnailUrls, 32), civitaiUrl: item.civitaiUrl,
    })),
    clipSkip: numeric(settings.clipSkip),
    seedIncrement: numeric(settings.seedIncrement),
    steps: numeric(settings.steps),
    cfg: numeric(settings.cfg),
    denoise: numeric(settings.denoise),
    samples: numeric(settings.samples),
    maskGrow: numeric(settings.maskGrow),
    maskFeather: numeric(settings.maskFeather),
    contextPadding: numeric(settings.contextPadding),
    colorMatch: numeric(settings.colorMatch),
    differentialStrength: numeric(settings.differentialStrength),
    softInpaintPreservation: numeric(settings.softInpaintPreservation),
    softInpaintTransitionContrast: numeric(settings.softInpaintTransitionContrast),
    softInpaintMaskInfluence: numeric(settings.softInpaintMaskInfluence),
    modelFamily: String(settings.modelFamily || ''),
    modelSource: String(settings.modelSource || ''),
    checkpointName: String(settings.checkpointName || ''),
    seed: String(settings.seed || ''),
    seedMode: String(settings.seedMode || ''),
    samplerName: String(settings.samplerName || ''),
    scheduler: String(settings.scheduler || ''),
    softInpaintEnabled: settings.softInpaintEnabled !== false,
  };
}

function numeric(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function rows(input: unknown, limit: number) {
  return Array.isArray(input) ? input.slice(0, limit).map(asRecord) : [];
}

function strings(input: unknown, limit: number) {
  return Array.isArray(input) ? input.slice(0, limit).map(value => String(value || '')) : [];
}

function generationFields(entry: Record<string, any>) {
  const box = asRecord(entry.bbox);
  return {
    projectRevision: numeric(entry.projectRevision), createdAt: numeric(entry.createdAt),
    id: String(entry.id || ''), jobId: String(entry.jobId || ''), acceptanceMaskUrl: String(entry.acceptanceMaskUrl || ''),
    bbox: { x: numeric(box.x), y: numeric(box.y), width: numeric(box.width), height: numeric(box.height) },
  };
}

export async function normalizeCanvasDocument(rawProject: unknown, now = Date.now()): Promise<Record<string, any>> {
  const source = asRecord(rawProject);
  const { version, id, name, entities, activeEntityId, generationBbox, generationAlignment,
    viewport, revision, serverRevision, createdAt, updatedAt } = source;
  const raw = asRecord(source.generation);
  const pending = rows(raw.pending, 64);
  const staging = rows(raw.staging, 1024);
  const layoutRegions = parseFlux3LayoutRegions(source.layoutRegions);
  const editArea = source.editArea;
  const { generationPlan, ...document } = await runBlood<Record<string, any>>('canvas-document', {
    version, id, name, entities, activeEntityId, generationBbox, generationAlignment,
    viewport, revision, serverRevision, createdAt, updatedAt, now,
    generationInputs: {
      settings: generationInputs(raw.settings),
      pending: pending.map(entry => ({
        ...generationFields(entry), status: String(entry.status || 'queued'),
        updatedAt: numeric(entry.updatedAt), settings: generationInputs(entry.settings),
      })),
      staging: staging.map(entry => ({
        ...generationFields(entry), itemId: String(entry.itemId || ''), seed: numeric(entry.seed),
        imageUrl: String(entry.imageUrl || ''), sourcePath: String(entry.sourcePath || ''),
        acceptedEntityId: String(entry.acceptedEntityId || ''), pinned: entry.pinned === true,
      })),
    },
  });
  return {
    ...document,
    layoutRegions,
    ...(editArea === 'whole' || editArea === 'mask' ? { editArea } : {}),
    generation: {
      settings: attachGenerationSettings(generationPlan.settings, raw.settings),
      pending: generationPlan.pending.map(({ index, settings, ...entry }: Record<string, any>) => ({
        ...entry,
        snapshotSignature: String(pending[index].snapshotSignature || '').slice(0, 1_000_000),
        settings: attachGenerationSettings(settings, pending[index].settings),
      })),
      staging: generationPlan.staging.map(({ index, ...entry }: Record<string, any>) => ({
        ...entry,
        snapshotSignature: String(staging[index].snapshotSignature || '').slice(0, 1_000_000),
      })),
    },
  };
}
