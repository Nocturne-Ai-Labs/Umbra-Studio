import { normalizeUmbraUiModelFamilyKey } from './PipelineCatalog';
import type {
  UmbraUiControlPreprocessorSettings, UmbraUiInpaintControlLayer, UmbraUiInpaintReferenceLayer, UmbraUiInpaintSettings,
} from '../UmbraUiInpaintService';
import { runBlood } from './BloodSession';
import { controlValues, numeric } from './InpaintPreflight';
import type { InpaintProjection } from './InpaintSubmit';
import { applyTiles, type bindClassicInpaint, type bindInpaintEdit } from './InpaintGraph';
import type { inpaintOutputRequest } from './InpaintTools';

type Graph = Record<string, any>;
type Pin = [string, number];
type Link = { id: string; slot: number };
type Choice = (value: unknown) => string;
type Controls = Array<Omit<UmbraUiInpaintControlLayer, 'image'> & { imageInputName: string }>;
type References = Array<Omit<UmbraUiInpaintReferenceLayer, 'image' | 'mask'> & { imageInputName: string; maskInputName?: string }>;
type Classic = Awaited<ReturnType<typeof bindClassicInpaint>>;
type NativeEdit = Awaited<ReturnType<typeof bindInpaintEdit>>;
type Construction = {
  edits: Array<{ id: string; kind: string; title: string; inputs: Graph; remove: string[]; host: string }>;
  processed: Link | null;
  flux3: string[];
  tiles: Parameters<typeof applyTiles>[1];
};

const link = ([id, slot]: Pin): Link => ({ id, slot });

export { processor as projectControlPreprocessor };

function processor(row: UmbraUiControlPreprocessorSettings) {
  return {
    controlType: row.controlType, ...controlValues(row),
    detectHands: Boolean(row.detectHands), detectBody: Boolean(row.detectBody), detectFace: Boolean(row.detectFace),
    safeMode: Boolean(row.safeMode),
  };
}

// Project the uploaded layer contracts explicitly. An upload may carry
// additional host data that must never be serialized into a graph request.
function layers(controls: Controls, references: References, choice: Choice) {
  return {
    controls: controls.map(row => ({
      ...processor(row), name: row.name, imageInputName: row.imageInputName, modelName: choice(row.modelName),
      adapterType: row.adapterType, controlMode: row.controlMode, weight: row.weight,
      beginStepPercent: row.beginStepPercent, endStepPercent: row.endStepPercent,
    })),
    references: references.map(row => ({
      name: row.name, method: row.method, imageInputName: row.imageInputName, maskInputName: row.maskInputName || '',
      modelName: choice(row.modelName), visionModelName: choice(row.visionModelName), weight: row.weight,
      crop: row.crop, strengthType: row.strengthType, ipAdapterWeightType: row.ipAdapterWeightType,
      ipAdapterCombineEmbeds: row.ipAdapterCombineEmbeds, ipAdapterEmbedsScaling: row.ipAdapterEmbedsScaling,
      beginStepPercent: row.beginStepPercent, endStepPercent: row.endStepPercent,
    })),
  };
}

async function construct(graph: Graph, request: { action: string; [key: string]: unknown }, host?: {
  source: string; mask: string; seed: number; settings: UmbraUiInpaintSettings;
}, run: InpaintProjection = runBlood) {
  const ids = Object.keys(graph);
  const result = await run<Construction>('inpaint-build', {
    ...request, ids, numbers: ids.map(Number).filter(Number.isFinite),
  });
  for (const edit of result.edits) {
    const { id, kind, title, inputs } = edit;
    if (!kind) {
      const target = graph[id].inputs;
      for (const key of edit.remove) delete target[key];
      Object.assign(target, inputs);
      continue;
    }
    if (Object.hasOwn(graph, id)) throw new Error('Inpaint node ID already in use.');
    if (host && edit.host) {
      if (edit.host === 'source') inputs.image = host.source;
      else if (edit.host === 'mask') inputs.image = host.mask;
      else {
        inputs.seed = host.seed;
        if (edit.host === 'detailer') inputs.pipeline_json = JSON.stringify(host.settings.detailerPipeline || []);
        if (edit.host === 'save') {
          inputs.positive_prompt = host.settings.prompt;
          inputs.negative_prompt = host.settings.negativePrompt;
          inputs.model_name = host.settings.checkpointName;
        }
      }
    }
    graph[id] = { class_type: kind, inputs, _meta: { title } };
  }
  return result;
}

export async function appendUmbraUiControlPreprocessorGraph(
  graph: Graph, imageRef: Pin, settings: UmbraUiControlPreprocessorSettings, title = 'Control Preprocessor',
): Promise<Pin> {
  if (settings.controlType === 'raw') return imageRef;
  const { processed } = await construct(graph, {
    action: 'processor', controls: [processor(settings)], title, image: link(imageRef),
  });
  if (!processed) throw new Error('Missing control preprocessor output.');
  return [processed.id, processed.slot];
}

export async function buildClassicNodes(
  { graph, bindings }: Classic, source: string, mask: string, controls: Controls, references: References,
  settings: UmbraUiInpaintSettings, seed: number, types: Set<string>,
  output: ReturnType<typeof inpaintOutputRequest>, choice: Choice,
  run?: InpaintProjection,
) {
  const h = settings.hiresFix;
  const tiled = settings.tiledVae;
  const { tiles } = await construct(graph, {
    action: 'classic', output, ...layers(controls, references, choice),
    tiling: tiled?.enabled ? {
      kinds: Object.values(graph).map(node => String(node?.class_type || '')),
      tileSize: numeric(tiled.tileSize), overlap: numeric(tiled.overlap),
    } : undefined,
    bindings: {
      model: link(bindings.model), vae: link(bindings.vae), positive: link(bindings.positive),
      negative: link(bindings.negative), clip: bindings.clip && link(bindings.clip),
    },
    settings: {
      anima: normalizeUmbraUiModelFamilyKey(settings.modelFamily) === 'anima',
      expand: types.has('INPAINT_ExpandMask'), maskedFill: types.has('INPAINT_MaskedFill'),
      differential: types.has('DifferentialDiffusion'), colorMatchAvailable: types.has('INPAINT_ColorMatch'),
      softComposite: types.has('UmbraSoftInpaintComposite'), hiresAvailable: types.has('UmbraKSamplerHiResFix'),
      detailerAvailable: types.has('UmbraImageDetailer'),
      detailer: (settings.detailerPipeline || []).some(stage => stage?.enabled !== false),
      seamlessX: settings.seamlessX, seamlessY: settings.seamlessY, width: settings.width, height: settings.height,
      maskGrow: numeric(settings.maskGrow), maskFeather: numeric(settings.maskFeather),
      fillMode: settings.fillMode, infillColor: settings.infillColor, infillTileSize: numeric(settings.infillTileSize),
      inpaintModelName: choice(settings.inpaintModelName), adapterModelName: choice(settings.adapterModelName),
      inpaintAdapter: settings.inpaintAdapter, softInpaintEnabled: settings.softInpaintEnabled,
      differentialStrength: numeric(settings.differentialStrength), colorMatch: numeric(settings.colorMatch),
      outputOnlyMaskedRegions: settings.outputOnlyMaskedRegions, semanticCutout: settings.semanticCutout,
      softInpaintPreservation: numeric(settings.softInpaintPreservation),
      softInpaintTransitionContrast: numeric(settings.softInpaintTransitionContrast),
      softInpaintMaskInfluence: numeric(settings.softInpaintMaskInfluence),
      steps: numeric(settings.steps), cfg: numeric(settings.cfg), denoise: numeric(settings.denoise),
      samplerName: String(settings.samplerName || ''),
      scheduler: String(settings.scheduler || ''),
      outputFolder: settings.outputFolder || '', operationMode: settings.operationMode,
      hiresFix: h?.enabled ? {
        enabled: true, upscaler: String(h.upscaler || ''), resizeMode: h.resizeMode,
        scaleBy: numeric(h.scaleBy), targetWidth: numeric(h.targetWidth), targetHeight: numeric(h.targetHeight),
        steps: numeric(h.steps), cfg: numeric(h.cfg), samplerName: String(h.samplerName || ''), scheduler: String(h.scheduler || ''),
        denoise: numeric(h.denoise),
      } : undefined,
    },
  }, { source, mask, seed, settings }, run);
  applyTiles(graph, tiles, false);
}

function candidate(graph: Graph, value: unknown): Link | undefined {
  if (!Array.isArray(value) || value.length !== 2 || !['string', 'number'].includes(typeof value[0])
    || !Object.hasOwn(graph, String(value[0]))) return;
  return { id: String(value[0]), slot: Math.max(0, Math.floor(numeric(value[1]) || 0)) };
}

export async function buildNativeNodes(
  { graph, findRole }: NativeEdit, controls: Controls, references: References, choice: Choice,
  run?: InpaintProjection,
) {
  const sinks = ['inpaint_source', 'inpaint_mask', 'inpaint_reference_sink', 'inpaint_reference_model_sink',
    'inpaint_reference_vae', 'inpaint_reference_positive_encoder', 'inpaint_reference_negative_encoder',
    'inpaint_control_model_sink', 'inpaint_control_vae'].flatMap(role => {
    const entry = findRole(role);
    if (!entry) return [];
    const [id, node] = entry;
    const inputs = node.inputs || {};
    const grouped = inputs.images && typeof inputs.images === 'object' && !Array.isArray(inputs.images) ? inputs.images : {};
    const fields = Object.keys(inputs);
    const meta = node._meta || {};
    return [{
      role, id, kind: String(node.class_type || ''), slot: numeric(meta.umbra_output_index), fields,
      method: String(meta.umbra_reference_method || '').trim().toLowerCase(),
      exactQwen: meta.umbra_reference_method === 'qwen_image21_reference',
      adapter: String(meta.umbra_control_adapter || '').trim().toLowerCase(),
      mode: String(meta.umbra_control_mode || '').trim().toLowerCase(),
      groupedSource: candidate(graph, inputs['images.image_1'] ?? grouped.image_1 ?? inputs.image_1),
      links: fields.map(field => ({ field, link: candidate(graph, inputs[field]) })),
    }];
  });
  const result = await construct(graph, { action: 'edit', ...layers(controls, references, choice), sinks }, undefined, run);
  return result.flux3;
}
