import { runBlood } from './BloodSession';
import { officialDirectorRequest, serializeOfficialDirector, type DirectorPlan } from './OfficialDirector';
import type { Ltx23OmniForgeGraph, Ltx23OmniForgeOptions } from '../Ltx23OmniForgeWorkflow';
import { videoLoras } from './VideoGeometry';

type Plan = {
  issue: string;
  director: DirectorPlan;
  nodes: { id: string; kind: string; director: boolean; inputs: Record<string, unknown>; meta: Record<string, unknown> }[];
};

// Only Blood creates references, never the input values. Resolve each once
// against own properties of the normalized snapshot. This keeps JS numbers,
// original prompt text and the serialized LoRA stack out of the wire format.
function resolveInput(value: unknown, sources: object): unknown {
  if (!value || typeof value !== 'object' || !('from' in value) || typeof value.from !== 'string') return value;
  let item: unknown = sources;
  for (const key of value.from.split('.')) {
    if (!item || typeof item !== 'object' || !Object.hasOwn(item, key)) throw new Error('Invalid LTX OmniForge input reference.');
    item = (item as Record<string, unknown>)[key];
  }
  return item;
}

const dimension = (n: number) => Number.isSafeInteger(n) && n >= 0 ? n : 0;

export async function buildNativeOmniForge(options: Ltx23OmniForgeOptions): Promise<Ltx23OmniForgeGraph> {
  const { controls, frames, width, height, fps, prompt, negativePrompt, seed } = options;
  const { attentionTuner, colorTransfer } = controls;
  const stack = JSON.stringify(videoLoras(options.loraStack).filter(entry => entry.family === 'ltx23').map(entry => ({
    on: entry.enabled, lora: entry.name || 'None', str: entry.strength,
    vs: entry.visualStrength ?? 1, as: entry.audioStrength ?? 1,
  })));
  const plan = await runBlood<Plan>('ltx23-omniforge', {
    frames: dimension(frames), width: dimension(width), height: dimension(height),
    director: officialDirectorRequest(controls, dimension(frames)),
    passes: controls.passCount, namedLoras: controls.passes.map(p => !!p.icLoraName),
    audio: options.audioEnabled !== false, gguf: controls.modelSource === 'gguf', ggufEncoder: controls.textEncoderSource === 'gguf',
    triton: controls.tritonVae.enabled, attention: !!controls.attentionBackend, chunk: controls.chunkFeedForward.enabled,
    tuner: attentionTuner.enabled,
    blocks: attentionTuner.enabled && attentionTuner.blocks ? attentionTuner.blocks.split(',').map(block => block.trim()) : [],
    nag: controls.nag.enabled, preview: controls.samplingPreview.enabled, tiled: controls.tiledDecode.enabled,
    color: colorTransfer.enabled, targetFrame: colorTransfer.sourceStats === 'target_frame',
    resize: controls.resize.enabled, upscale: controls.modelUpscale.enabled, rtx: controls.rtx.enabled,
    marks: controls.watermarks.map(mark => ({ enabled: mark.enabled, file: mark.imageName })),
  });
  if (plan.issue) throw new Error(plan.issue);
  const director = serializeOfficialDirector(controls, fps, frames, prompt, plan.director);
  const sources = { ...controls, stack, job: { width, height, fps, prompt, negativePrompt, seed } };
  const graph: Ltx23OmniForgeGraph = {};
  for (const node of plan.nodes) {
    const inputs = Object.fromEntries(Object.entries(node.inputs).map(([key, value]) => [key, resolveInput(value, sources)]));
    graph[node.id] = { class_type: node.kind, inputs: node.director ? { ...director, ...inputs } : inputs, _meta: node.meta };
  }
  return graph;
}
