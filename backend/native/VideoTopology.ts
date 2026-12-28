import { graphVideoInventory } from './GraphDependencies';
import { buildUmbraLtxDirectorInputContract } from './VideoTimeline';
import { videoSampling } from './VideoGeometry';
import { runBlood } from './BloodSession';

type Node = { inputs?: Record<string, unknown>; class_type?: string; _meta?: { umbra_role?: string } };
type RoleMap = Map<string, { id: string; node: Node }>;
type Ltx = {
  twoStage: boolean; audioEnabled: boolean; promptEnhance: boolean; baseSigmas: string; refineSigmas: string;
  keyframes: { frameIndex: number; sourceImageName: string; strength: number }[];
};
type Video = {
  family: 'wan22' | 'ltx23' | 'ltx25' | 'minimax_h3';
  mode: string; width: number; height: number; frames: number; fps: number; frameGuideMode: string;
  middleImageName: string; lastImageName: string; sourceAudioName: string; preserveSourceAudio: boolean; denoise: number;
  wan: { steps: number; splitStep: number };
  minimaxH3: {
    director: { enabled: boolean; continuity: { capture: boolean; sourceId: string; sourceVideoId: string } };
    guides: unknown[];
  };
  ltx: Ltx & { storyboard: unknown };
  ltx25: Ltx;
  postprocess: {
    upscaleMode: 'none' | 'model' | 'lanczos' | 'rtx'; upscaleScale: number; rtxVsrEnabled: boolean;
    interpolationEnabled: boolean; interpolationModel: string; interpolationMultiplier: number; upscaleModel: string;
    maxDimension: number; rtxQuality: string;
  };
};
type Edit = {
  id: string; op: 'add' | 'latent' | 'merge' | 'sigmas'; inputs: Record<string, unknown> | null;
  inherit: string; kind: string; title: string; remove: string;
};

function inputsOf(node: Node) {
  if (!node.inputs || typeof node.inputs !== 'object' || Array.isArray(node.inputs)) node.inputs = {};
  return node.inputs;
}

// Keep exact sampler seeds, storyboard text, model references and opaque
// extension inputs on the host. Only isolated, cloned graphs reach here.
export async function applyVideoTopology(
  graph: Record<string, unknown>, entries: RoleMap, video: Video, prompt: string, inpaintPrefix = '',
) {
  const { family, mode, width, height, frames, fps, postprocess, frameGuideMode, middleImageName, lastImageName } = video;
  const { sourceAudioName, preserveSourceAudio, denoise } = video;
  const { steps, splitStep } = video.wan;
  const { director, guides } = video.minimaxH3;
  const { capture, sourceId, sourceVideoId } = director.continuity;
  const ltx = family === 'ltx25' ? video.ltx25 : video.ltx;
  const isLtx = family === 'ltx23' || family === 'ltx25';
  const contract = family === 'ltx23' ? buildUmbraLtxDirectorInputContract(video.ltx.storyboard, fps, frames, prompt) : null;
  const timeline = contract?.timeline;
  const keyframes = timeline?.enabled
    ? timeline.shots.map(({ startFrame, sourceImageName, strength }) => ({ frameIndex: startFrame, sourceImageName, strength }))
    : isLtx ? ltx.keyframes.map(({ frameIndex, sourceImageName, strength }) => ({ frameIndex, sourceImageName, strength })) : [];
  const { targetWidth, targetHeight, requiresFinalResize } = videoSampling({
    width, height, family, ltxTwoStage: ltx.twoStage, upscaleMode: postprocess.upscaleMode,
    upscaleScale: postprocess.upscaleScale, rtxVsrEnabled: postprocess.rtxVsrEnabled,
  });
  const { next, stillNext, discarded } = graphVideoInventory(
    graph, !!inpaintPrefix, inpaintPrefix ? entries.get('video_output')?.id : undefined,
  );
  const roles = Object.fromEntries(Array.from(entries, ([role, { id, node }]) => {
    const pair = node.inputs?.images;
    const images = Array.isArray(pair) && typeof pair[0] === 'string' && Number.isFinite(Number(pair[1]))
      ? [pair[0], Number(pair[1])] : undefined;
    return [role, { id, kind: String(node.class_type || ''), images }];
  }));
  const plan = await runBlood<{ edits: Edit[]; still: boolean }>('video-topology', {
    roles, next, stillNext, family, mode, width, height, frames, fps, frameGuideMode, middleImageName, lastImageName,
    sourceAudioName, preserveSourceAudio, denoise, steps, splitStep, postprocess, targetWidth, targetHeight, requiresFinalResize,
    director: director.enabled, continuity: !!(capture || sourceId || sourceVideoId), inpaintPrefix, timedGuides: !!guides.length,
    storyboard: !!timeline?.enabled, invalidShots: !!timeline && (timeline.shots.length < 2 || timeline.shots.some(shot => !shot.prompt.trim())),
    keyframes, twoStage: ltx.twoStage, audioEnabled: ltx.audioEnabled, promptEnhance: ltx.promptEnhance,
    baseSigmas: ltx.baseSigmas, refineSigmas: ltx.refineSigmas,
  });
  if (plan.still) for (const id of discarded) delete graph[id];
  for (const edit of plan.edits) {
    const node = graph[edit.id] as Node;
    if (edit.op === 'add') {
      const inputs = edit.inherit ? structuredClone(inputsOf(graph[edit.inherit] as Node)) : {};
      Object.assign(inputs, edit.inputs);
      if (edit.kind === 'UmbraLTXDirector') Object.assign(inputs, contract?.inputs);
      graph[edit.id] = { class_type: edit.kind, inputs, _meta: { title: edit.title } };
    } else if (edit.op === 'latent') {
      const { positive, negative, vae } = inputsOf(node);
      node.class_type = edit.kind;
      node.inputs = { positive, negative, vae, ...edit.inputs };
    } else if (edit.op === 'sigmas') {
      // Comfy's text field uses ECMAScript's shortest decimal representation.
      inputsOf(node).sigmas = (edit.inputs!.sigmas as number[]).join(', ');
    } else if (edit.remove) delete inputsOf(node)[edit.remove];
    else Object.assign(inputsOf(node), edit.inputs);
  }
}
