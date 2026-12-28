import {
  UMBRA_VIDEO_RESOLUTION_PRESETS as presets, UMBRA_VIDEO_ASPECT_PRESETS as aspects,
  type UmbraVideoSizingInput, type UmbraVideoSizingResult,
} from '../../shared/umbra-ui/videoSizing';
import type { UmbraVideoLoraEntry } from '../../shared/umbra-ui/videoLoraStack';
import { generationRules } from './GenerationRules';

// Only synchronous calls touch this fixed-size scratch area. The last
// slots hold the ordered pixel budgets from the shared preset catalog.
const families = ['wan22', 'ltx23', 'ltx25', 'minimax_h3'] as const;
const stages = ['both', 'high', 'low'] as const;
const resolutionIds = new Map<string, number>(presets.map(({ id }, i) => [id, i + 1]));
const aspectIds = new Map<string, typeof aspects[number]>(aspects.map(entry => [entry.id, entry]));
let pointer: number | undefined;
let words: Float64Array | undefined;
function geometry() {
  const api = generationRules();
  pointer ??= api.blood_alloc((presets.length + 8) * 8, 16);
  if (!words || words.buffer !== api.memory.buffer) {
    words = new Float64Array(api.memory.buffer, pointer, presets.length + 8);
    words.set(presets.map(p => p.megapixels), 8);
  }
  return { api, pointer, words };
}

export function videoTarget(input: Record<string, unknown>, useSource: boolean) {
  const requested = resolutionIds.get(String(input.resolutionPreset || '').trim().toLowerCase()) ?? 0;
  const aspect = aspectIds.get(String(input.aspectRatio || '').trim().toLowerCase()) ?? aspectIds.get('16:9')!;
  const { api, pointer, words } = geometry();
  const sourceWidth = api.sourceSize(Number(input.sourceWidth), 0);
  const sourceHeight = api.sourceSize(Number(input.sourceHeight), 0);
  words.set([Number(input.width), Number(input.height), sourceWidth, sourceHeight, aspect.width, aspect.height]);
  const selected = api.videoTarget(pointer, words.length, requested, resolutionIds.get('720p')!, +useSource);
  if (!presets[selected - 1]) throw new Error('Invalid video resolution preset');
  return {
    resolutionPreset: presets[selected - 1].id, aspectRatio: aspect.id,
    sourceWidth, sourceHeight, width: words[6], height: words[7],
  };
}

export function videoSampling(input: UmbraVideoSizingInput): UmbraVideoSizingResult {
  const { api, pointer, words } = geometry();
  words[0] = Number.isFinite(input.width) ? input.width : NaN;
  words[1] = Number.isFinite(input.height) ? input.height : NaN;
  words[2] = Number(input.upscaleScale);
  const result = api.videoSampling(pointer, 8, families.indexOf(input.family), +!!input.ltxTwoStage,
    +(input.upscaleMode !== 'none' || !!input.rtxVsrEnabled));
  if (!result) throw new Error('Invalid video sampling plan');
  return {
    targetWidth: words[0], targetHeight: words[1],
    samplingWidth: words[4], samplingHeight: words[5],
    decodedWidth: words[6], decodedHeight: words[7],
    latentScale: words[2], postprocessScale: words[3], requiresFinalResize: result === 2,
  };
}

export function videoPath(value: unknown): string {
  return String(value || '').trim().replace(/\\/g, '/');
}

export function videoLoras(value: unknown): UmbraVideoLoraEntry[] {
  if (!Array.isArray(value)) return [];
  const api = generationRules();
  const counts = new Uint8Array(families.length);
  const result: UmbraVideoLoraEntry[] = [];
  for (const [index, item] of value.slice(0, 128).entries()) {
    if (!item || typeof item !== 'object') continue;
    const family = families.indexOf(item.family);
    const stage = stages.indexOf(String(item.wanStage || 'both') as typeof stages[number]);
    const slot = api.videoLoraSlot(index, family, counts[family], stage);
    if (!slot) continue;
    result.push({
      id: String(item.id || 'video-lora-' + index).slice(0, 100),
      family: families[family], name: videoPath(item.name).slice(0, 500),
      strength: api.stackStrength(Number(item.strength), 1), enabled: item.enabled !== false,
      wanStage: stages[slot - 1],
      visualStrength: api.stackStrength(Number(item.visualStrength ?? 1), 1),
      audioStrength: api.stackStrength(Number(item.audioStrength ?? 1), 1),
    });
    counts[family]++;
  }
  return result;
}

export function videoKeyframes(value: unknown, frames: number, version: 'ltx' | 'ltx25') {
  if (!Array.isArray(value)) return [];
  const api = generationRules();
  const newer = +(version === 'ltx25');
  return value.slice(0, api.videoKeyframes(value.length)).flatMap((entry, index) => {
    if (!entry || typeof entry !== 'object') return [];
    const sourceImagePath = videoPath(entry.sourceImagePath);
    const sourceImageName = videoPath(entry.sourceImageName);
    if (!sourceImagePath && !sourceImageName) return [];
    const fallback = version + '-keyframe-' + (index + 1);
    return [{
      id: String(entry.id || fallback).trim().slice(0, 160) || fallback,
      sourceImagePath, sourceImageName,
      frameIndex: api.keyframeIndex(Number(entry.frameIndex), frames, newer),
      strength: api.keyframeStrength(Number(entry.strength), newer),
    }];
  });
}
