import { runBlood } from './BloodSession';
import { bindFlux3LayoutPrompt } from '../../shared/umbra-ui/flux3Edit';
import type { UmbraUiPipelineCapabilities } from '../../shared/umbra-ui/pipelineTypes';
import { videoSampling } from './VideoGeometry';
import type { UmbraVideoSizingInput, UmbraVideoSizingResult } from '../../shared/umbra-ui/videoSizing';
import type { UmbraUiPrompterOutputLayout } from '../UmbraUiPrompterOutputLayout';

interface Video extends Pick<UmbraVideoSizingInput, 'width' | 'height' | 'family'> {
  postprocess: Pick<UmbraVideoSizingInput, 'upscaleMode' | 'upscaleScale' | 'rtxVsrEnabled'>;
  mode: string;
  frameGuideMode: string;
  decodeMode: string;
  sourceImageName: string;
  middleImageName: string;
  lastImageName: string;
  sourceVideoName: string;
  frames: number;
  fps: number;
  wan: { highModel: string; lowModel: string; textEncoder: string };
  ltx: { twoStage: boolean; audioVae: string };
  ltx25: { twoStage: boolean; model: string; textEncoder: string; promptEnhanceModel: string; promptEnhanceSampling: boolean };
  minimaxH3: { model: string; textEncoder: string };
}

interface GraphRoleOptions {
  generation: {
    mediaType?: string; video?: Video; seed: number; swapDimensions: boolean;
    negativePrompt: string; controlAfterGenerate: string; modelType: string;
    checkpointName: string; clipSkip?: number;
  };
  image: object;
  imageMode: string;
  prompt: string;
  modelPrompt: string;
  modelInputs: object;
  freeze: boolean;
  layout?: UmbraUiPrompterOutputLayout | null;
  pinned: boolean;
  setLabel: string;
  subfolder: string;
  capabilities?: UmbraUiPipelineCapabilities;
  clipSkip: boolean;
  hires: { resizeMode: string; samplerName: string; scheduler: string };
  pipeline: { label: string; enabled: boolean }[];
  upscale: object;
  policy: {
    hiresFix: { resizeMode: string | null; enabled: boolean };
    outputUpscale: { enabled: boolean; modelSelection: boolean; maxDimension: boolean };
  };
  date(): string;
  outputFolder(): string | Promise<string>;
  videoOutput(node: any): void | Promise<void>;
  director(node: any, sizing: UmbraVideoSizingResult): void | Promise<void>;
  h3Frames(frames: number): number;
}

interface Edit {
  index: number;
  kind: string;
  replace: boolean;
  writes: Array<{ field: string; source: string; value: unknown }>;
  remove: string[];
  host: string;
}

function ensureInputs(node: any): Record<string, unknown> {
  if (!node.inputs || typeof node.inputs !== 'object' || Array.isArray(node.inputs)) node.inputs = {};
  return node.inputs;
}

// A filename may have an astral character at the slice boundary. Keep
// suffixes ASCII so no unpaired surrogate enters the native JSON decoder.
function suffix(name: string): string {
  return (name || '').slice(-5).replace(/[^\x00-\x7f]/g, '?');
}

// Keep model names, prompts, original links and numeric controls in the host.
// Only metadata needed for selection and ordered edit instructions cross IPC.
export async function applyGraphRoles(graph: Record<string, any>, options: GraphRoleOptions) {
  const { generation, capabilities, hires, policy, pipeline, imageMode, pinned } = options;
  const video = generation.mediaType === 'video' ? generation.video : undefined;
  const active = video?.family === 'ltx25' ? video.ltx25 : video?.ltx;
  const sizing = video && videoSampling({
    width: video.width, height: video.height, family: video.family,
    ltxTwoStage: active!.twoStage, upscaleMode: video.postprocess.upscaleMode,
    upscaleScale: video.postprocess.upscaleScale, rtxVsrEnabled: video.postprocess.rtxVsrEnabled,
  });
  const selection = {
    model: generation.modelType, hasModel: !!generation.checkpointName, swap: !!generation.swapDimensions,
    freeze: options.freeze, imageMode, layout: !!options.layout, pinned,
    restricted: !!capabilities, clipSkip: options.clipSkip,
    guidance: capabilities?.guidance.support === 'adjustable' ? capabilities.guidance.mode : '',
    hires: capabilities?.hiresFix.support || '',
    controls: Object.entries(capabilities?.hiresFix.controls || {}).filter(([, enabled]) => enabled).map(([key]) => key),
    resize: capabilities?.hiresFix ? policy.hiresFix.resizeMode || '' : hires.resizeMode,
    sameSampler: hires.samplerName === 'use_same', sameScheduler: hires.scheduler === 'use_same',
    detail: capabilities?.detailerStages.support || '', custom: !!capabilities?.detailerStages.customStages,
    supported: capabilities?.detailerStages.stages || [],
    enabled: pipeline.filter(stage => stage.enabled).map(stage => stage.label.trim().toLowerCase()),
    upscale: capabilities?.finalModelUpscale.support || '',
    selectModel: policy.outputUpscale.modelSelection, selectSize: policy.outputUpscale.maxDimension,
    video: video && {
      enabled: true, family: video.family, mode: video.mode, frameGuide: video.frameGuideMode,
      lastImage: !!video.lastImageName, decode: video.decodeMode,
      pixels: sizing!.decodedWidth * sizing!.decodedHeight * video.frames,
      high: suffix(video.wan?.highModel), low: suffix(video.wan?.lowModel),
      wanClip: suffix(video.wan?.textEncoder), h3: suffix(video.minimaxH3?.model),
      h3Clip: suffix(video.minimaxH3?.textEncoder), ltx: suffix(video.ltx25?.model),
      ltxClip: suffix(video.ltx25?.textEncoder), enhancer: suffix(video.ltx25?.promptEnhanceModel),
      enhanceSampling: !!video.ltx25?.promptEnhanceSampling, ltxAudio: !!video.ltx.audioVae,
    },
  };

  const local = {
    prompt: options.prompt, modelPrompt: options.modelPrompt, negative: generation.negativePrompt || '',
    after: generation.controlAfterGenerate || 'fixed', clipSkip: generation.clipSkip || 1,
    setLabel: options.setLabel, subfolder: options.subfolder,
    get pipeline() { return JSON.stringify(pipeline); },
    get savePrefix() { return `Umbra UI/${imageMode}/${options.date()}/UmbraUI_${imageMode}_%date%`; },
    activeSeed: Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(Number(generation.seed) || 0))),
    get h3Frames() { return options.h3Frames(video!.frames); },
    get duration() { return video!.frames / Math.max(1, video!.fps); },
    sourceImage: video?.sourceImageName || 'example.png',
    lastImage: video?.lastImageName || 'example-last-frame.png',
    sourceVideo: video?.sourceVideoName || 'umbra-vid2vid-source.mp4',
    reference0: video?.sourceImageName || 'reference-1.png',
    reference1: video?.middleImageName || 'reference-2.png',
    reference2: video?.lastImageName || 'reference-3.png',
  };
  const sources: Record<string, object | undefined> = {
    generation, local, sizing, active, video, hires, image: options.image, upscale: options.upscale,
    layout: options.layout ?? undefined, hiresPolicy: policy.hiresFix, upscalePolicy: policy.outputUpscale,
    wan: video?.wan, h3: video?.minimaxH3, ltx: video?.ltx, ltx25: video?.ltx25,
  };
  let pinnedOutputFolderApplied = false;
  const videoRoleEntries = new Map<string, { id: string; node: any }>();
  const entries = Object.entries(graph);
  // Each node's selection is independent. Keep large workflows bounded and
  // apply edits in graph order to preserve role collisions and layout links.
  for (let start = 0; start < entries.length; start += 512) {
    const nodes = entries.slice(start, start + 512).map(([id, node]) => {
      const raw = String(node?.class_type || '');
      const kind = raw.trim();
      const role = String(node?._meta?.umbra_role || '').trim().toLowerCase();
      if (kind && role) videoRoleEntries.set(role, { id, node });
      const inputs = node?.inputs;
      const fields = inputs && typeof inputs === 'object' && !Array.isArray(inputs) ? Object.keys(inputs) : [];
      return { kind, exact: raw === kind, role, fields };
    });
    const edits = await runBlood<Edit[]>('graph-roles', { ...selection, nodes });
    for (const edit of edits) {
      const node = entries[start + edit.index][1];
      if (edit.kind) node.class_type = edit.kind;
      if (edit.writes.length) {
        const previous = ensureInputs(node);
        const target = edit.replace ? (node.inputs = {}) : previous;
        for (const { field, source, value } of edit.writes) {
          if (source === 'modelInputs') Object.assign(target, options.modelInputs);
          else if (!source) target[field] = value;
          else if (source === 'local.outputFolder') {
            target[field] = await options.outputFolder();
            if (pinned) pinnedOutputFolderApplied = true;
          }
          else {
            const [group, key] = source.split('.');
            target[field] = Reflect.get(group === 'previous' ? previous : sources[group]!, key);
            if (pinned && source === 'layout.outputFolder') pinnedOutputFolderApplied = true;
          }
        }
        for (const field of edit.remove) delete target[field];
      }
      switch (edit.host) {
        case 'videoOutput': await options.videoOutput(node); break;
        case 'director': await options.director(node, sizing!); break;
        case 'unsupportedPinned':
          throw new Error('Pinned output folders require an Umbra save-image node. This pipeline uses ComfyUI SaveImage, which is limited to its output directory.');
        case 'fluxPrompt': {
          const inputs = ensureInputs(node);
          if (!bindFlux3LayoutPrompt(graph, node, options.modelPrompt)) inputs.prompt_text = options.modelPrompt;
          inputs.lora_syntax_text = '';
          inputs.lora_name = '[None]';
          break;
        }
      }
    }
  }
  return { videoRoleEntries, pinnedOutputFolderApplied };
}

