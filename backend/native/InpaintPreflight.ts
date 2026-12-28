import { extname } from 'node:path';
import type { UmbraUiPipelineDescriptor } from '../../shared/umbra-ui/pipelineTypes';
import {
  normalizeUmbraUiModelFamilyKey,
  inferUmbraUiClassicModelArchitecture,
  inferUmbraUiIpAdapterArchitecture,
} from './PipelineCatalog';
import type {
  UmbraUiInpaintControlLayer as Control,
  UmbraUiInpaintReferenceLayer as Reference,
  UmbraUiInpaintSettings as Settings,
  UmbraUiInpaintSource as Source,
} from '../UmbraUiInpaintService';
import { runBlood } from './BloodSession';

type FormSettings = Pick<Settings,
  | 'width' | 'height' | 'generationRegionX' | 'generationRegionY' | 'generationRegionWidth'
  | 'generationRegionHeight' | 'submissionRegionX' | 'submissionRegionY' | 'submissionRegionWidth'
  | 'submissionRegionHeight' | 'clipSkip' | 'seed' | 'seedIncrement' | 'steps' | 'cfg' | 'denoise'
  | 'samples' | 'maskGrow' | 'maskFeather' | 'canvasMaskGrow' | 'canvasMaskFeather' | 'contextPadding'
  | 'processingWidth' | 'processingHeight' | 'coherenceEdgeSize' | 'coherenceMinimumDenoise'
  | 'infillTileSize' | 'colorMatch' | 'differentialStrength' | 'softInpaintPreservation'
  | 'softInpaintTransitionContrast' | 'softInpaintMaskInfluence' | 'fillMode' | 'operationMode'
  | 'processingScaleMode' | 'coherenceMode' | 'seedMode' | 'sourceFreeGeneration' | 'seamlessX'
  | 'seamlessY' | 'semanticCutout' | 'outputOnlyMaskedRegions' | 'softInpaintEnabled' | 'tiledVae'
>;
type ControlValues = Omit<Control, 'id' | 'name' | 'image' | 'modelName' | 'detectBody' | 'detectFace' | 'detectHands' | 'safeMode'>;
type ReferenceValues = Omit<Reference, 'id' | 'name' | 'image' | 'mask' | 'modelName' | 'visionModelName'>;
type LayerValues = { controls: ControlValues[]; references: ReferenceValues[] };
type FormPlan = LayerValues & { settings: FormSettings; resolutionIssue: string };
type SubmissionPlan = LayerValues & {
  width: number; height: number; samples: number; seedIncrement: Settings['seedIncrement'];
  dimensionIssue: string; providerIssue: string;
  controlIndices: number[]; referenceIndices: number[];
  queries: { node: string; field: string; value: string }[];
};

const numericFields = [
  'width', 'height', 'generationRegionX', 'generationRegionY', 'generationRegionWidth',
  'generationRegionHeight', 'submissionRegionX', 'submissionRegionY', 'submissionRegionWidth',
  'submissionRegionHeight', 'clipSkip', 'seed', 'seedIncrement', 'steps', 'cfg', 'denoise', 'samples',
  'maskGrow', 'maskFeather', 'canvasMaskGrow', 'canvasMaskFeather', 'contextPadding', 'processingWidth',
  'processingHeight', 'coherenceEdgeSize', 'coherenceMinimumDenoise', 'infillTileSize', 'colorMatch',
  'differentialStrength', 'softInpaintPreservation', 'softInpaintTransitionContrast',
  'softInpaintMaskInfluence',
];
const flags = ['sourceFreeGeneration', 'seamlessX', 'seamlessY', 'semanticCutout', 'outputOnlyMaskedRegions', 'softInpaintEnabled'];
export const numeric = (value: unknown) => {
  if (value == null || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
};

function layerRange(layer: any) {
  return {
    weight: numeric(layer?.weight),
    beginStepPercent: numeric(layer?.beginStepPercent),
    endStepPercent: numeric(layer?.endStepPercent),
  };
}

export function controlValues(layer: Partial<Control> | null | undefined) {
  return {
    processorResolution: numeric(layer?.processorResolution),
    lowThreshold: numeric(layer?.lowThreshold), highThreshold: numeric(layer?.highThreshold),
    maxFaces: numeric(layer?.maxFaces), minimumConfidence: numeric(layer?.minimumConfidence),
    scoreThreshold: numeric(layer?.scoreThreshold), distanceThreshold: numeric(layer?.distanceThreshold),
    normalStrength: numeric(layer?.normalStrength), backgroundThreshold: numeric(layer?.backgroundThreshold),
    processorSeed: numeric(layer?.processorSeed),
  };
}

function controlFlags(layer: any) {
  return {
    detectBody: layer?.detectBody !== false, detectFace: layer?.detectFace !== false,
    detectHands: layer?.detectHands !== false, safeMode: layer?.safeMode !== false,
  };
}

function referenceValues(layer: any, form: boolean) {
  const option = (value: unknown) => form ? String(value || '').trim() : typeof value === 'string' ? value : '';
  return {
    crop: layer?.crop, strengthType: layer?.strengthType,
    ipAdapterWeightType: option(layer?.ipAdapterWeightType),
    ipAdapterCombineEmbeds: option(layer?.ipAdapterCombineEmbeds),
    ipAdapterEmbedsScaling: option(layer?.ipAdapterEmbedsScaling),
  };
}

// Bun and undici type the form iterators differently. This adapter needs
// only first-value lookup and the file metadata used by the HTTP handler.
type FormValue = string | Pick<File, 'name' | 'size' | 'arrayBuffer'> | null;
type FormFields = { get(key: string): FormValue };

function parseLayers(form: FormFields, field: string) {
  try {
    const raw = JSON.parse(String(form.get(field) || '[]'));
    // Pipeline descriptors normalize maxLayers to at most 64. Retain the
    // complete count for rejection without projecting an unbounded payload.
    return { invalid: false, count: Array.isArray(raw) ? raw.length : 0, layers: Array.isArray(raw) ? raw.slice(0, 64) : [] };
  } catch {
    return { invalid: true, count: 0, layers: [] };
  }
}

function upload(file: File): Source {
  return { name: file.name, read: () => file.arrayBuffer() };
}

function modelPath(raw: unknown) {
  return String(raw || '').trim().replace(/\\/g, '/').slice(0, 500);
}

// Only descriptors cross the process boundary. Keep duplicate field IDs in
// order, using FormData.get for the same first matching file as the route.
export async function normalizeInpaintForm(
  form: FormFields,
  pipeline: Pick<UmbraUiPipelineDescriptor, 'inpaintCanvas' | 'capabilities'>,
  extensions: ReadonlySet<string>,
) {
  const controls = parseLayers(form, 'controlLayers');
  const references = parseLayers(form, 'referenceLayers');
  const imageStatus = (file: FormValue) => {
    if (!file || typeof file !== 'object' || typeof file.name !== 'string'
      || typeof file.arrayBuffer !== 'function' || !(Number(file.size) > 0)) return 'missing';
    return extensions.has(extname(file.name).toLowerCase()) ? 'ok' : 'unsupported';
  };
  const bind = (kind: 'control' | 'reference', rows: any[]) => rows.map((row, index) => {
    const id = String(row?.id || `${kind}-${index + 1}`).trim().replace(/[^a-z0-9._-]+/gi, '-').slice(0, 120);
    const fallback = `${kind === 'control' ? 'Control' : 'Reference'} ${index + 1}`;
    const image = form.get(`${kind}Image:${id}`);
    const mask = kind === 'reference' && row?.hasMask === true ? form.get(`referenceMask:${id}`) : null;
    return {
      id, name: String(row?.name || fallback).trim().slice(0, 160) || fallback, image, mask, row,
      facts: { imageStatus: id ? imageStatus(image) : 'missing', invalidMask: Boolean(mask && imageStatus(mask) !== 'ok') },
    };
  });
  const controlFiles = bind('control', controls.layers);
  const referenceFiles = bind('reference', references.layers);
  const canvas = pipeline.inpaintCanvas;
  let tiles: any;
  try { tiles = JSON.parse(String(form.get('tiledVae') || '{}')); } catch { tiles = {}; }
  const option = (value: unknown, fallback = '') => String(value || fallback).trim().toLowerCase();
  const result = await runBlood<FormPlan>('inpaint-preflight', {
    action: 'form',
    controlLimit: canvas?.controlLayers, referenceLimit: canvas?.referenceLayers,
    invalidControls: controls.invalid, invalidReferences: references.invalid,
    controlCount: controls.count, referenceCount: references.count,
    controls: controlFiles.map(({ row, facts }) => ({
      ...facts, ...layerRange(row), values: controlValues(row),
      adapterType: option(row?.adapterType, 'controlnet'), controlType: option(row?.controlType),
      controlMode: option(row?.controlMode, 'balanced'),
    })),
    references: referenceFiles.map(({ row, facts }) => ({
      ...facts, ...layerRange(row), values: referenceValues(row, true), method: option(row?.method, 'style_model'),
    })),
    resolution: pipeline.capabilities?.resolution,
    tiled: { enabled: String(tiles?.enabled === true), tileSize: numeric(tiles?.tileSize), overlap: numeric(tiles?.overlap) },
    fields: {
      ...Object.fromEntries(numericFields.map(key => [key, numeric(form.get(key))])),
      ...Object.fromEntries(flags.map(key => [key, option(form.get(key))])),
      operationMode: String(form.get('operationMode') || '').trim(),
      processingScaleMode: String(form.get('processingScaleMode') || '').trim(),
      coherenceMode: String(form.get('coherenceMode') || '').trim(),
      fillMode: option(form.get('fillMode')), seedMode: option(form.get('seedMode')),
    },
  });
  const controlLayers: Control[] = controlFiles.map(({ id, name, row, image }, i) => ({
    id, name, image: upload(image as File), modelName: modelPath(row?.modelName),
    ...controlFlags(row), ...result.controls[i],
  }));
  const referenceLayers: Reference[] = referenceFiles.map(({ id, name, row, image, mask }, i) => ({
    id, name, image: upload(image as File), ...(mask ? { mask: upload(mask as File) } : {}),
    modelName: modelPath(row?.modelName), visionModelName: modelPath(row?.visionModelName), ...result.references[i],
  }));
  return { controlLayers, referenceLayers, settings: result.settings, resolutionIssue: result.resolutionIssue };
}

type PayloadSizes = {
  sourceSize: number; maskSize: number;
  controlSizes: number[]; referenceSizes: number[]; maskSizes: number[];
};

export async function planInpaintSubmission(settings: Settings, prompt: string) {
  const controls = Array.isArray(settings.controlLayers) ? settings.controlLayers : [];
  const references = Array.isArray(settings.referenceLayers) ? settings.referenceLayers : [];
  // Preserve the counts of over-limit arrays, but only project bounded facts.
  const requestedControls = controls.slice(0, 8);
  const requestedReferences = references.slice(0, 9);
  const request = {
    action: 'submit', prompt: Boolean(prompt), moss: Boolean(settings.mossLayout),
    sourceFree: Boolean(settings.sourceFreeGeneration),
    fields: {
      width: numeric(settings.width), height: numeric(settings.height), samples: numeric(settings.samples),
      seedIncrement: typeof settings.seedIncrement === 'number' ? numeric(settings.seedIncrement) : undefined,
    },
    adapter: String(settings.inpaintAdapter), family: normalizeUmbraUiModelFamilyKey(settings.modelFamily),
    model: settings.modelFamily, checkpoint: settings.checkpointName,
    architecture: inferUmbraUiClassicModelArchitecture(settings.modelFamily, settings.checkpointName),
    fill: settings.fillMode, infillModel: settings.inpaintModelName, adapterModel: settings.adapterModelName,
    useTiles: Boolean(settings.tiledVae?.enabled), grow: numeric(settings.maskGrow), feather: numeric(settings.maskFeather),
    colorMatch: numeric(settings.colorMatch), differentialStrength: numeric(Number(settings.differentialStrength)),
    soft: Boolean(settings.softInpaintEnabled), seamless: Boolean(settings.seamlessX || settings.seamlessY),
    masked: Boolean(settings.outputOnlyMaskedRegions), cutout: Boolean(settings.semanticCutout),
    controlCount: controls.length, referenceCount: references.length,
    controls: requestedControls.map(layer => ({
      name: layer.name, adapterType: layer.adapterType, controlType: layer.controlType, controlMode: layer.controlMode,
      modelName: layer.modelName, ...layerRange(layer), values: controlValues(layer),
    })),
    references: requestedReferences.map(layer => ({
      name: layer.name, method: layer.method, modelName: layer.modelName, visionModelName: layer.visionModelName,
      mask: Boolean(layer.mask), architecture: inferUmbraUiIpAdapterArchitecture(layer.modelName),
      ...layerRange(layer), values: referenceValues(layer, false),
    })),
  };
  const plan = await runBlood<SubmissionPlan>('inpaint-preflight', request);
  const controlLayers: Control[] = plan.controlIndices.map((index, i) => {
    const layer = requestedControls[index];
    return {
      id: layer.id, name: layer.name, image: layer.image, modelName: String(layer.modelName || '').trim(),
      ...controlFlags(layer), ...plan.controls[i],
    };
  });
  const referenceLayers: Reference[] = plan.referenceIndices.map((index, i) => {
    const layer = requestedReferences[index];
    return {
      id: layer.id, name: layer.name, image: layer.image, mask: layer.mask,
      modelName: String(layer.modelName || '').trim(), visionModelName: String(layer.visionModelName || '').trim(),
      ...plan.references[i],
    };
  });
  async function verify(
    sizes: PayloadSizes, nodeTypes: ReadonlySet<string>,
    descriptor: (node: string, field: string) => unknown,
  ) {
    const nodes = new Set<string>();
    const inputs: { node: string; field: string; descriptor: unknown }[] = [];
    for (const { node, field } of plan.queries) {
      if (!nodeTypes.has(node)) continue;
      nodes.add(node);
      if (field && !inputs.some(input => input.node === node && input.field === field)) {
        inputs.push({ node, field, descriptor: descriptor(node, field) });
      }
    }
    await runBlood<boolean>('inpaint-preflight', {
      ...request, action: 'runtime', ...sizes, nodes: [...nodes], inputs,
    });
  }
  return { plan, controlLayers, referenceLayers, verify };
}
