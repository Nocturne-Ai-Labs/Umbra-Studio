import { generationRules } from './GenerationRules';
import { runBlood } from './BloodSession';
import { CoreError } from './CoreError';
import { IMAGE_FLOW_SHIFT_CLASSES, IMAGE_SAVE_CLASSES } from '../../shared/umbra-ui/imagePipelineSettings';
import type {
  UmbraUiInpaintReferenceMethod, UmbraUiPipelineCapabilities, UmbraUiPipelineCapabilitySupport,
  UmbraUiPipelineCapabilityKey, UmbraUiInpaintControlMode, UmbraUiInpaintControlAdapterType,
} from '../../shared/umbra-ui/pipelineTypes';

interface PipelineNode {
  id: string;
  classType: string;
  role: string;
  roles: string[];
  title: string;
  referenceMethod: string;
  controlAdapter: string;
  controlMode: string;
  inputs: Record<string, unknown>;
  meta: Record<string, unknown>;
}

function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function listPipelineNodes(promptGraph: Record<string, unknown>): PipelineNode[] {
  return Object.entries(promptGraph).map(([id, rawNode]) => {
    const node = toRecord(rawNode);
    const meta = toRecord(node._meta);
    const primaryRole = String(meta.umbra_role || meta.role || '').trim().toLowerCase();
    const extraRoles = Array.isArray(meta.umbra_roles)
      ? meta.umbra_roles.map((role) => String(role || '').trim().toLowerCase()).filter(Boolean)
      : [];
    const roles = Array.from(new Set([primaryRole, ...extraRoles].filter(Boolean)));
    return {
      id,
      classType: String(node.class_type || '').trim(),
      role: primaryRole,
      roles,
      title: String(meta.title || '').trim(),
      referenceMethod: String(meta.umbra_reference_method || '').trim().toLowerCase(),
      controlAdapter: String(meta.umbra_control_adapter || '').trim().toLowerCase(),
      controlMode: String(meta.umbra_control_mode || '').trim().toLowerCase(),
      inputs: toRecord(node.inputs),
      meta,
    };
  }).filter((node) => node.classType.length > 0);
}

export function connectedNodeId(node: PipelineNode | undefined, inputName: string): string {
  return linkId(node?.inputs[inputName]);
}

function connectedAutogrowImageNodeId(node: PipelineNode | undefined, inputName: string): string {
  if (!node) return '';
  const { inputs } = node;
  const prefixed = 'images.' + inputName;
  if (Object.hasOwn(inputs, prefixed)) return linkId(inputs[prefixed]);
  const grouped = toRecord(inputs.images);
  return linkId(Object.hasOwn(grouped, inputName) ? grouped[inputName] : inputs[inputName]);
}

function linkId(value: unknown): string {
  if (!Array.isArray(value) || value.length < 1) return '';
  const nodeId = value[0];
  return typeof nodeId === 'string' || typeof nodeId === 'number'
    ? String(nodeId).trim()
    : '';
}

// Ordinals refer to the ordered, normalized graph. User-supplied text and
// scalar defaults stay in the host, including exact JS numbers and booleans.
const groups = [
  'model', 'negative', 'zero', 'loras', 'seed', 'steps', 'guidance', 'cfg',
  'fixedGuider', 'clip', 'sampler', 'fixedSampler', 'scheduler', 'fixedScheduler', 'imageDenoise', 'inpaintDenoise',
  'resolution', 'dimensions', 'width', 'height', 'hires', 'detailer', 'blockers', 'upscale',
  'flow', 'moss', 'skip', 'output', 'sigmas', 'basic', 'select',
] as const;
type Group = typeof groups[number];

export type ProjectionControl = { support: UmbraUiPipelineCapabilitySupport; reason: string; group: Group | '' };
type Layer = {
  support: UmbraUiPipelineCapabilitySupport;
  reason: string;
  nodes: string[];
  maxLayers: number;
  modes: UmbraUiInpaintControlMode[];
};
type Projection = Record<UmbraUiPipelineCapabilityKey, ProjectionControl> & {
  mode: 'guidance' | 'cfg' | 'none';
  minimum: number;
  canvas: {
    control: Layer & { methods: UmbraUiInpaintControlAdapterType[] };
    reference: Layer & { methods: UmbraUiInpaintReferenceMethod[] };
    seamless: Layer & { methods: ('x' | 'y')[] };
  } | null;
};
type Descriptor = { feature: string; adapter: string; family: string; sources: number };

type Facts = {
  bindings: { group: Group | 'directClip' | 'layerClip'; index: number; port: string }[];
  projections: Projection[];
  step: number;
  resize: UmbraUiPipelineCapabilities['hiresFix']['resizeModes'];
  hiresControls: (keyof UmbraUiPipelineCapabilities['hiresFix']['controls'])[];
  nativeDetailer: boolean;
  stages: UmbraUiPipelineCapabilities['detailerStages']['stages'];
  customStages: boolean;
  modelSelection: boolean;
  maxDimension: boolean;
  references: UmbraUiInpaintReferenceMethod[];
  control: boolean;
};
type Reply = Facts & Record<Group, number[]>;
type Literal = string | number | boolean;

function project(node: PipelineNode) {
  const { inputs, role } = node;
  const ports = Object.keys(inputs);
  const linked = ports.filter(name => {
    const type = typeof inputs[name];
    return type !== 'number' && type !== 'string' && type !== 'boolean';
  });
  const sink = role === 'inpaint_reference_sink';
  const encoder = role === 'inpaint_reference_positive_encoder' || role === 'inpaint_reference_negative_encoder';
  return {
    id: node.id, kind: node.classType, role, roles: node.roles, ports, linked: linked.length ? linked : undefined,
    negativeTitle: /negative/i.test(node.title), unconditional: /unconditional/i.test(node.title),
    modelOnly: node.meta.umbra_lora_adapter === 'model_only',
    moss: inputs.type === 'moss_image', shift: typeof inputs.shift === 'number',
    encodingLinked: Array.isArray(inputs.output_format) || Array.isArray(inputs.output_quality),
    provider: connectedNodeId(node, 'sampling_provider'),
    width: Array.isArray(inputs.width) ? String(inputs.width[0]) : undefined,
    height: Array.isArray(inputs.height) ? String(inputs.height[0]) : undefined,
    ...(sink || encoder ? {
      method: node.referenceMethod, image: connectedNodeId(node, 'image1'),
      firstImage: connectedAutogrowImageNodeId(node, 'image_1'),
      zeroImage: connectedAutogrowImageNodeId(node, 'image0'),
      vae: connectedNodeId(node, 'vae'), clip: !!connectedNodeId(node, 'clip'),
      positive: !!connectedNodeId(node, 'positive'), negative: !!connectedNodeId(node, 'negative'),
    } : role === 'inpaint_reference_model_sink' || role === 'inpaint_control_model_sink' ? {
      method: node.referenceMethod, adapter: node.controlAdapter, mode: node.controlMode,
      model: !!connectedNodeId(node, 'model'),
    } : {}),
  };
}

function bindLiterals(nodes: PipelineNode[], facts: Facts) {
  const values: Partial<Record<Group, Literal>> = {};
  let direct: unknown, layer: unknown;
  if (!Array.isArray(facts.bindings)) throw new CoreError('Invalid pipeline capability bindings.');
  for (const { group, index, port } of facts.bindings) {
    if (!Number.isSafeInteger(index) || !nodes[index]) throw new CoreError('Invalid pipeline capability node.');
    const value = nodes[index].inputs[port];
    if (group === 'directClip') direct = value;
    else if (group === 'layerClip') layer = value;
    else if (groups.includes(group) && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')) {
      values[group] = value;
    } else throw new CoreError('Invalid pipeline literal binding.');
  }
  const api = generationRules();
  values.clip = api.pipelineClipSkip(Number(direct), 0) || api.pipelineClipSkip(Number(layer), 1) || undefined;
  return values;
}

// Project once per graph, shared by every descriptor. Label order is the
// JavaScript UTF-16 sort order. Resolution consumers retain encounter order.
export async function pipelineCapabilityIndex(nodes: PipelineNode[], descriptors: Descriptor[] = []) {
  const facts = await runBlood<Reply>('pipeline-caps', {
    nodes: nodes.map(project), descriptors, shiftClasses: IMAGE_FLOW_SHIFT_CLASSES, saveClasses: IMAGE_SAVE_CLASSES,
  });
  const classes = {} as Record<Group, string[]>;
  const values = bindLiterals(nodes, facts);
  const first: Partial<Record<Group, string>> = {};
  const ordered = new Set<Group>(['resolution', 'dimensions', 'width', 'height']);
  for (const group of groups) {
    const indices = facts[group];
    if (!Array.isArray(indices)) throw new CoreError('Invalid pipeline capability group.');
    const unique = new Set<string>();
    for (const i of indices) {
      if (!Number.isSafeInteger(i) || !nodes[i]) throw new CoreError('Invalid pipeline capability node.');
      unique.add(nodes[i].classType);
    }
    const types = [...unique];
    first[group] = types[0];
    classes[group] = ordered.has(group) ? types : types.sort();
  }
  for (const group of ['dimensions', 'width', 'height'] as const) {
    classes[group] = [...new Set([...classes.resolution, ...classes[group]])];
  }
  return { nodes, facts, classes, first, values, nodeClassTypes: [...new Set(nodes.map(node => node.classType))].sort() };
}

export type PipelineCapabilityIndex = Awaited<ReturnType<typeof pipelineCapabilityIndex>>;
