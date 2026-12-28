import { runBlood } from './native/BloodSession';
import { connectedNodeId, listPipelineNodes, pipelineCapabilityIndex, type PipelineCapabilityIndex, type ProjectionControl } from './native/PipelineCaps';
import { formatMissingUmbraUiNodes } from '../shared/umbra-ui/runtimeNodeMessages';
import { generationRules } from './native/GenerationRules';
import { normalizeUmbraUiModelFamilyKey, pipelineContract } from './native/PipelineCatalog';
import type {
  UmbraUiPipelineCapabilities, UmbraUiPipelineControlCapability,
  UmbraUiPipelineDescriptor, UmbraUiPipelineFeature, UmbraUiPipelineReadiness,
  UmbraUiInpaintCanvasCapabilities,
} from '../shared/umbra-ui/pipelineTypes';
export {
  resolveUmbraUiOptionalStagePolicy,
  resolveUmbraUiResolutionNodeLimits, getUmbraUiResourceSelectionIssue, listUmbraUiRequiredResourceIssues,
  type UmbraUiQueueResourceSelector, type UmbraUiQueueResourceIssue, type UmbraUiOptionalStagePolicy,
} from './native/PipelineReadiness';

type WorkflowRuntime = { video: boolean; available: ReadonlySet<string> | null; roles: string[] };
type WorkflowReport = {
  checks: string[][]; issues: string[]; missing: string[];
  status: 'valid' | 'invalid'; runtime: 'missing' | 'ready' | 'unverified';
};
const workflowLabels: Record<string, string> = {
  positive_prompt: 'Umbra video role: positive_prompt', video_output: 'Umbra video role: video_output',
  video_writer: 'video output node', reader: 'UmbraPowerPrompterReader', sampler: 'image sampler', writer: 'UmbraLabSaveImage',
};
export type PipelineGraphDescriptor = Pick<UmbraUiPipelineDescriptor, 'feature' | 'defaults' | 'inpaintAdapter'>;

// Share a single validation plan across descriptors. For standalone native edit
// validation, obtain the same provider evidence as the capability display.
async function planGraph(
  promptGraph: Record<string, unknown>,
  descriptors: readonly PipelineGraphDescriptor[],
  prepared?: PipelineCapabilityIndex,
  runtime?: WorkflowRuntime,
): Promise<WorkflowReport> {
  const checks: { feature: UmbraUiPipelineFeature; adapter: string; modelDefault: boolean }[] = [];
  const seen = new Map<string, number>();
  let nativeEdit = false;
  const order = descriptors.map(({ feature, defaults, inpaintAdapter }) => {
    const plan = pipelineContract(feature, inpaintAdapter);
    if (!(plan & 2)) return -1;
    const adapter = plan & 4 ? inpaintAdapter || '' : '';
    if (plan & 8) nativeEdit = true;
    const modelDefault = !!(plan & 16) && Boolean(String(defaults?.adapterModelName || '').trim());
    const key = feature + ':' + Number(modelDefault) + ':' + adapter;
    const index = seen.get(key);
    if (index !== undefined) return index;
    seen.set(key, checks.length);
    return checks.push({ feature, adapter, modelDefault }) - 1;
  });
  if (!checks.length && !runtime) return {
    checks: order.map(() => []), issues: [], missing: [], status: 'valid', runtime: 'unverified',
  };

  const graph = prepared?.nodes ?? listPipelineNodes(promptGraph);
  const canvas = nativeEdit
    ? (prepared ?? await pipelineCapabilityIndex(graph)).facts
    : undefined;
  const nodes = graph.map(node => ({
    id: node.id,
    kind: node.classType,
    available: runtime?.available?.has(node.classType),
    role: node.role,
    roles: node.roles,
    fullDenoise: node.inputs.denoise === 1,
    moss: node.inputs.type === 'moss_image',
    inputs: !checks.length ? [] : Object.entries(node.inputs).map(([name, value]) => {
      const link = connectedNodeId(node, name);
      if ((name === 'positive' || name === 'negative') && Array.isArray(value) && value.length === 2
          && typeof value[0] === 'string' && (value[1] === 0 || value[1] === 1)) {
        return { name, link, exact: value[0], slot: value[1] };
      }
      return link ? { name, link } : { name };
    }),
  }));
  const result = await runBlood<WorkflowReport>('pipeline-plan', {
    nodes, checks, runtime: { online: !!runtime?.available, video: !!runtime?.video, roles: runtime?.roles || [] },
    references: canvas?.references.length === 1,
    control: canvas?.control === true,
  });
  result.checks = order.map(i => i < 0 ? [] : result.checks[i].slice());
  return result;
}

export async function listUmbraUiPipelineGraphIssues(
  promptGraph: Record<string, unknown>,
  descriptors: readonly PipelineGraphDescriptor[],
  prepared?: PipelineCapabilityIndex,
): Promise<string[][]> {
  return (await planGraph(promptGraph, descriptors, prepared)).checks;
}

export async function validateWorkflowGraph(
  promptGraph: Record<string, unknown>, pipelines: UmbraUiPipelineDescriptor[],
  key: (pipeline: UmbraUiPipelineDescriptor) => string, runtime: WorkflowRuntime, prepared?: PipelineCapabilityIndex,
) {
  const result = await planGraph(promptGraph, pipelines, prepared, runtime);
  const pipelineGraphIssues: Record<string, string[]> = {};
  result.checks.forEach((issues, i) => {
    if (issues.length) pipelineGraphIssues[key(pipelines[i])] = issues;
  });
  const issues = result.issues.map(code => workflowLabels[code]);
  return {
    ok: result.status === 'valid', missing: issues.slice(),
    graph: { status: result.status, issues },
    runtimeNodes: { status: result.runtime, missing: result.missing },
    pipelineGraphIssues,
  };
}

export function getUmbraUiRuntimeNodeExecutionError(
  nodes: UmbraUiPipelineReadiness['runtime']['nodes'],
): string {
  if (nodes.status === 'missing') {
    return formatMissingUmbraUiNodes(nodes.missing);
  }
  if (nodes.status === 'unverified') {
    return 'ComfyUI did not return a usable node catalog. Check the ComfyUI connection and retry.';
  }
  return '';
}

// Display strings, exact literal values, descriptor defaults, and JS sort
// order stay on the host. Blood chooses the contract, group and reason.
type Projection = PipelineCapabilityIndex['facts']['projections'][number];

const imageReasons: Record<string, string> = {
  negative: 'Negative prompt text is connected to the conditioning graph.',
  zero: 'This graph uses zero or unconditional conditioning and does not consume negative prompt text.',
  noNegative: 'No negative-prompt conditioning path is present in this graph.',
  loras: 'The graph includes an Umbra LoRA-aware prompt/model adapter.',
  noLoras: 'No LoRA adapter is present in this graph.',
  seed: 'Seed is wired to the graph noise source.',
  noSeed: 'No supported seed input is connected to this graph.',
  steps: 'Sampling steps are exposed by a supported sampler or scheduler node.',
  noSteps: 'The graph does not expose an adjustable step count.',
  guidance: 'This family uses conditioning guidance rather than sampler CFG.',
  cfg: 'Classifier-free guidance is exposed by the sampling graph.',
  fixedGuider: 'The graph uses a guider without an adjustable CFG or guidance input.',
  noGuidance: 'No CFG or guidance control is present in this graph.',
  clip: 'CLIP skip is wired through a supported conditioning node.',
  noClip: 'This graph has no CLIP skip node; changing CLIP skip would have no effect.',
  sampler: 'Sampler selection is exposed by the graph.',
  noSampler: 'No supported sampler selector is present in this graph.',
  scheduler: 'Scheduler selection is exposed by the graph.',
  noScheduler: 'No supported scheduler selector is present in this graph.',
  inpaintDenoise: 'Masked inpaint denoise is wired to the native sampling path.',
  imageDenoise: 'IMG2IMG denoise is wired to the base sampling path.',
  noPaint: 'This inpaint pipeline does not expose a native denoise control.',
  noImage: 'This pipeline does not expose a base IMG2IMG denoise control.',
  dimensions: 'Width and height are connected to the latent or family scheduler.',
  noDimensions: 'The graph does not expose adjustable output dimensions.',
  hires: 'The graph includes an optional Umbra hires-fix sampling stage.',
  noHires: 'No hires-fix stage is present in this graph.',
  nativeDetailer: 'The detailer is connected to an explicit native detailer provider.',
  detailer: 'The classic sampling graph includes an Umbra detailer stage pipeline.',
  noDetailer: 'No detailer stage is present in this graph.',
  upscale: 'The final image path includes an optional model upscaler.',
  noUpscale: 'No final model-upscale stage is present in this graph.',
  model: 'Accepted model sources come from the locked pipeline descriptor and its model loader.',
  noModel: 'The locked descriptor does not declare a model source.',
  noFlow: 'No adjustable flow shift in this graph.',
  skip: 'Native MOSS layer skipping, extra guidance and optional Spectrum acceleration.',
  noSkip: 'Requires a native MOSS pipeline with layer skipping.',
  moss: 'Enhance captions locally with the MOSS text encoder.',
  noMoss: 'Requires a native MOSS pipeline.',
  output: 'Saved image format and compression quality.',
  noOutput: 'This graph does not expose image encoding controls.',
  turboSteps: 'The official Turbo checkpoint uses its released four-step schedule.',
  turboGuidance: 'Guidance is distilled into the official Turbo checkpoint.',
  turboSampler: 'Official Turbo uses deterministic flow Euler.',
  turboScheduler: 'Released Turbo sigma schedule.',
  flow: 'Flow sampling shift.',
};

function imageCapabilities(index: PipelineCapabilityIndex, descriptor: UmbraUiPipelineDescriptor, p: Projection): UmbraUiPipelineCapabilities {
  const { facts, classes: c, values: v, first } = index;
  const defaults = descriptor.defaults || {};
  function reasonLabel(key: string) {
    if (key === 'fixedSampler') return `Sampler is fixed by ${first.fixedSampler}.`;
    if (key === 'fixedScheduler') return `Scheduler behavior is fixed by ${first.fixedScheduler}.`;
    if (key === 'blocked') return `Classic detailer stages are incompatible with this graph's advanced sampling contract (${c.blockers.join(', ')}). An explicit native detailer provider is required.`;
    return imageReasons[key];
  }
  const clip = generationRules().pipelineClipSkip(Number(defaults.clipSkip), 0);
  const values: Record<string, string | number | boolean | undefined> = {
    ...v, steps: v.steps ?? defaults.steps, guidance: v.guidance ?? defaults.cfg,
    cfg: v.cfg ?? defaults.cfg, fixedGuider: defaults.cfg,
    clip: v.clip ?? (clip || 1),
    sampler: v.sampler ?? defaults.samplerName, fixedSampler: defaults.samplerName || first.fixedSampler,
    scheduler: v.scheduler ?? defaults.scheduler, fixedScheduler: defaults.scheduler || first.fixedScheduler,
    inpaintDenoise: v.inpaintDenoise ?? defaults.denoise, imageDenoise: v.imageDenoise ?? defaults.denoise,
    turboSteps: 4, turboGuidance: 1, turboSampler: 'euler', turboScheduler: 'iris_turbo',
  };
  function control({ support, reason, group }: ProjectionControl): UmbraUiPipelineControlCapability {
    const value = values[reason];
    return {
      support, reason: reasonLabel(reason), nodeClassTypes: group ? [...c[group]] : [],
      ...(value !== undefined ? { value } : {}),
    };
  }
  const guidanceLabels = { guidance: 'Guidance', cfg: 'CFG', none: 'Guidance unavailable' } as const;
  return {
    version: 1,
    modelSources: { ...control(p.modelSources), values: [...descriptor.modelSources] },
    flowShift: control(p.flowShift), mossSampling: control(p.mossSampling),
    mossPromptEnhancer: control(p.mossPromptEnhancer), imageOutput: control(p.imageOutput),
    negativePrompt: control(p.negativePrompt), loras: control(p.loras), seed: control(p.seed), steps: control(p.steps),
    guidance: { ...control(p.guidance), mode: p.mode, label: guidanceLabels[p.mode] },
    clipSkip: control(p.clipSkip), sampler: control(p.sampler), scheduler: control(p.scheduler), denoise: control(p.denoise),
    resolution: {
      ...control(p.resolution),
      ...(p.resolution.group ? {
        widthNodeClassTypes: [...c.width], heightNodeClassTypes: [...c.height],
        defaultWidth: Number(v.width ?? defaults.width) || undefined,
        defaultHeight: Number(v.height ?? defaults.height) || undefined,
      } : { defaultWidth: defaults.width, defaultHeight: defaults.height }),
      minimumWidth: p.minimum, minimumHeight: p.minimum, step: facts.step,
    },
    hiresFix: {
      ...control(p.hiresFix), resizeModes: [...facts.resize],
      controls: {
        upscaler: facts.hiresControls.includes('upscaler'), steps: facts.hiresControls.includes('steps'),
        denoise: facts.hiresControls.includes('denoise'), cfg: facts.hiresControls.includes('cfg'),
        sampler: facts.hiresControls.includes('sampler'), scheduler: facts.hiresControls.includes('scheduler'),
      },
    },
    detailerStages: { ...control(p.detailerStages), stages: [...facts.stages], customStages: facts.customStages },
    finalModelUpscale: { ...control(p.finalModelUpscale), modelSelection: facts.modelSelection, maxDimension: facts.maxDimension },
  };
}

const canvasReasons: Record<string, string> = {
  anima: 'Umbra can attach classic CONTROL_NET adapters or an installed Anima LLLite provider through their exact, separate graph contracts.',
  classic: 'Umbra can attach installed ControlNet, T2I Adapter, and Control LoRA models through ComfyUI\'s shared CONTROL_NET contract.',
  classicReference: 'Umbra can attach exact style-model conditioning or architecture-matched IP Adapter model patches to this classic inpaint graph.',
  seamless: 'Umbra can apply axis-specific circular padding to this classic convolutional model and VAE.',
  flux3_reference: 'FLUX3 reserves one reference for the editable image and accepts nine additional images.',
  flux_kontext: `The locked native edit graph declares an exact flux_kontext ReferenceLatent sink and VAE binding.`,
  qwen_image21_reference: 'Qwen Image 2.1 reserves image_1 for the editable source and accepts nine additional reference images.',
  qwen_image_reference: 'The locked native edit graph declares paired Qwen Image Edit Plus encoders with two explicit extra-reference slots.',
  flux_redux: 'The locked native edit graph declares a FLUX Redux conditioning sink with configurable style-model references.',
  ip_adapter: 'The locked native edit graph declares an exact IP Adapter model sink with per-reference timing and embedding controls.',
  hidream_o1_reference: 'The locked native edit graph reserves HiDream-O1 image_1 for the editable source and exposes nine additional reference slots.',
  ambiguous: 'The native_edit graph declares multiple reference providers; select one exact provider contract.',
  noNativeControl: `The native_edit provider does not declare a compatible control-layer binding contract.`,
  zImage: 'The locked native edit graph declares an exact Z-Image model-patch sink and VAE binding.',
  fluxFill: 'The FLUX Fill builder declares the exact FLUX Redux style-model conditioning contract.',
  flux2_reference: `The locked native edit graph declares an exact flux2_reference ReferenceLatent sink and VAE binding.`,
  noNativeReference: `The native_edit provider does not declare a compatible native reference binding contract.`,
};

function canvasCapabilities(
  index: PipelineCapabilityIndex, descriptor: UmbraUiPipelineDescriptor, canvas: NonNullable<Projection['canvas']>,
): UmbraUiInpaintCanvasCapabilities {
  const provider = descriptor.inpaintAdapter || 'undeclared';
  function reasonLabel(key: string) {
    if (key === 'noControl') return `The ${provider} provider does not declare a compatible ControlNet binding contract.`;
    if (key === 'noSeamless') return `The ${provider} provider does not declare a compatible seamless model/VAE patch contract.`;
    if (key === 'noStyle') return `The ${provider} provider does not declare a compatible style-reference binding contract.`;
    return canvasReasons[key];
  }
  const { control, reference, seamless } = canvas;
  const classes = (additional: string[]) => [...new Set([...index.nodeClassTypes, ...additional])].sort();
  return {
    version: 1,
    controlLayers: {
      support: control.support, reason: reasonLabel(control.reason), nodeClassTypes: classes(control.nodes),
      maxLayers: control.maxLayers, adapterTypes: [...control.methods], modes: [...control.modes],
    },
    referenceLayers: {
      support: reference.support, reason: reasonLabel(reference.reason), nodeClassTypes: classes(reference.nodes),
      maxLayers: reference.maxLayers, methods: [...reference.methods],
    },
    seamless: {
      support: seamless.support, reason: reasonLabel(seamless.reason),
      nodeClassTypes: [...(seamless.nodes.length ? seamless.nodes : index.nodeClassTypes)], axes: [...seamless.methods],
    },
  };
}

export async function annotateUmbraUiPipelineCapabilities(
  promptGraph: Record<string, unknown>,
  descriptors: UmbraUiPipelineDescriptor[],
): Promise<PipelineCapabilityIndex | undefined> {
  const images = descriptors.filter(d => pipelineContract(d.feature, d.inpaintAdapter) & 1);
  if (!images.length) return;
  const index = await pipelineCapabilityIndex(listPipelineNodes(promptGraph), images.map(d => ({
    feature: d.feature, adapter: d.inpaintAdapter || '', sources: d.modelSources.length,
    family: normalizeUmbraUiModelFamilyKey(d.modelFamilyKey || d.modelFamily),
  })));
  for (const [i, descriptor] of images.entries()) {
    const projection = index.facts.projections[i];
    descriptor.capabilities = imageCapabilities(index, descriptor, projection);
    if (projection.canvas) descriptor.inpaintCanvas = canvasCapabilities(index, descriptor, projection.canvas);
  }
  return index;
}
