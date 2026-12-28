import { generationRules } from './GenerationRules';
import type {
  UmbraLtxDirectorInputContract, UmbraLtxStoryboardControls, UmbraLtxStoryboardTimelineShot,
} from '../../shared/umbra-ui/videoStoryboard';
import type { UmbraLtxExtendedControls, UmbraLtxExtendedSequenceMetadata } from '../../shared/umbra-ui/videoExtension';
import {
  DEFAULT_MINIMAX_H3_CONTINUITY, MINIMAX_H3_IMAGE_INPAINT_ENABLED, type MiniMaxH3DirectorControls,
} from '../../shared/umbra-ui/minimaxH3Director';
import type { MiniMaxH3Guide } from '../../shared/umbra-ui/minimaxH3Guides';
import type { MiniMaxH3TurboControls } from '../../shared/umbra-ui/minimaxH3Turbo';

type Row = Record<string, unknown>;
const row = (value: unknown): Row => value && typeof value === 'object' ? value as Row : {};
const text = (value: unknown) => String(value || '').trim();
const path = (value: unknown) => text(value).replace(/\\/g, '/');

// Only the numbers used by the allocation and exact ASCII option names
// enter WASM. Preserve JS string coercion, UTF-16 limits and JSON key order.
// A synchronous call consumes its results before reusing the scratch space.
const header = 5, stride = 6, capacity = header + stride * 24;
let pointer: number | undefined;
let words: Float64Array | undefined;
let token: Uint8Array | undefined;
function workspace() {
  const api = generationRules();
  pointer ??= api.blood_alloc(capacity * 8 + 32, 16);
  if (!words || !token || words.buffer !== api.memory.buffer) {
    words = new Float64Array(api.memory.buffer, pointer, capacity);
    token = new Uint8Array(api.memory.buffer, pointer + capacity * 8, 32);
  }
  return { api, pointer, words, token };
}

const scaling = ['Auto', 'Off', 'Target', 'Fit', 'Fill and crop', 'Fit and pad', 'Long side with divisible crop'] as const;
const endpoints = ['first', 'last', 'first_last'] as const;
const media = ['image', 'video', 'audio'] as const;
const streams = ['video', 'audio', 'video_audio'] as const;
const roles = ['subject', 'style', 'keyframe'] as const;
const guideKinds = ['image', 'audio'] as const;
const sources = ['checkpoint', 'video'] as const;
const modes = ['T2VA', 'I2VA', 'L2VA', 'FL2VA', 'REF2VA', 'Image Inpaint'] as const;

function option(kind: number, value: unknown) {
  if (typeof value !== 'string' || !value.length || value.length > 32) return 0;
  const { api, token } = workspace();
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code > 127) return 0;
    token[i] = code;
  }
  return api.timelineToken(token.byteOffset, value.length, kind);
}

function clipId(input: unknown, fallback: string) {
  return String(input || fallback).trim().slice(0, 160) || fallback;
}

// Normalizing queue entries only needs the final frame count. Building the
// director graph also requests the exact shot offsets and lengths.
export function planLtxStoryboard(value: unknown, fps: unknown, fallback: unknown, includeShots = false) {
  const raw = row(value);
  const { api, pointer, words } = workspace();
  const shots = Array.isArray(raw.shots) ? raw.shots : [];
  const count = api.timelineCount(0, shots.length);
  words[0] = Number(fps);
  words[1] = Number(fallback);
  words[2] = Number(raw.epsilon);
  for (let i = 0; i < count; i++) {
    const shot = row(shots[i]), offset = header + stride * i;
    words[offset] = Number(shot.durationSeconds);
    words[offset + 1] = Number(shot.strength);
  }
  const status = api.timelineBoard(pointer, header + stride * count, +(raw.enabled === true));
  if (!status) throw new Error('Invalid storyboard allocation.');
  const timelineShots: UmbraLtxStoryboardTimelineShot[] = [];
  const storyboard: UmbraLtxStoryboardControls = {
    enabled: raw.enabled === true, epsilon: words[2],
    shots: shots.slice(0, count).map((value, index) => {
      const shot = row(value), offset = header + stride * index;
      const normalized = {
        id: clipId(shot.id, 'ltx-storyboard-shot-' + (index + 1)),
        prompt: String(shot.prompt || '').replace(/\|/g, ',').trim().slice(0, 40_000),
        durationSeconds: words[offset],
        sourceImagePath: path(shot.sourceImagePath).slice(0, 4_000),
        sourceImageName: path(shot.sourceImageName).slice(0, 1_000),
        strength: words[offset + 1],
      };
      if (includeShots && status === 2) timelineShots.push({
        ...normalized, startFrame: words[offset + 4], lengthFrames: words[offset + 5],
      });
      return normalized;
    }),
  };
  return {
    storyboard, enabled: status === 2, fps: words[0], frames: words[1],
    timelineFrames: words[3], durationSeconds: words[4], shots: timelineShots,
  };
}

export function buildUmbraLtxDirectorInputContract(
  value: unknown, fpsInput: unknown, fallback: unknown, globalPrompt: unknown,
): UmbraLtxDirectorInputContract {
  const { storyboard, fps, enabled, frames, timelineFrames, durationSeconds, shots } =
    planLtxStoryboard(value, fpsInput, fallback, true);
  const storyboardData = {
    version: 1, fps, outputFrames: frames, timelineFrames,
    shots: shots.map(shot => ({
      id: shot.id, startFrame: shot.startFrame, lengthFrames: shot.lengthFrames, prompt: shot.prompt || 'video',
    })),
  };
  return {
    timeline: {
      enabled, frames, timelineFrames, durationSeconds,
      localPrompts: shots.map(shot => shot.prompt || 'video').join('|'),
      segmentLengths: shots.map(shot => shot.lengthFrames).join(','), shots,
    },
    inputs: {
      global_prompt: text(globalPrompt).slice(0, 80_000),
      storyboard_json: JSON.stringify(storyboardData), transition_epsilon: storyboard.epsilon,
    },
  };
}

export function normalizeUmbraLtxExtendedControls(raw: unknown): UmbraLtxExtendedControls {
  const value = row(raw), api = generationRules();
  const clips = Array.isArray(value.clips) ? value.clips : [];
  const count = api.timelineCount(1, clips.length);
  return {
    enabled: value.enabled === true,
    clips: (clips.length ? clips.slice(0, count) : Array(count).fill(null)).map((item, i) => {
      const clip = row(item);
      return {
        id: clipId(clip.id, 'ltx-extended-clip-' + (i + 1)), prompt: text(clip.prompt),
        durationSeconds: api.timelineValue(0, Number(clip.durationSeconds)),
      };
    }),
  };
}

export function normalizeUmbraLtxExtendedSequenceMetadata(raw: unknown): UmbraLtxExtendedSequenceMetadata | undefined {
  const value = row(raw);
  if (!option(8, text(value.kind))) return undefined;
  const sessionId = text(value.sessionId).slice(0, 200), id = text(value.clipId).slice(0, 160);
  const { api, pointer, words } = workspace();
  words[0] = Number(value.clipCount);
  words[1] = Number(value.clipIndex);
  words[2] = Number(value.clipDurationSeconds);
  words[3] = Number(value.totalDurationSeconds);
  const state = api.timelineSequence(pointer, 4, +!!(sessionId && id), +(value.finalClip === true));
  if (!state) return undefined;
  return {
    kind: 'ltx_extended', sessionId, clipId: id, clipIndex: words[1], clipCount: words[0],
    clipDurationSeconds: words[2], totalDurationSeconds: words[3], finalClip: state === 2,
  };
}

export function normalizeMiniMaxH3Turbo(raw: Row): MiniMaxH3TurboControls {
  return {
    turboPreset: option(5, String(raw.turboPreset)) ? raw.turboPreset as MiniMaxH3TurboControls['turboPreset'] : 'none',
    turboLora: typeof raw.turboLora === 'string' ? path(raw.turboLora) : '',
    turboStrength: generationRules().timelineValue(1, Number(raw.turboStrength ?? 1)),
  };
}

export function normalizeMiniMaxH3Director(raw: unknown): MiniMaxH3DirectorControls {
  const value = Array.isArray(raw) ? {} : row(raw);
  const items = Array.isArray(value.items) ? value.items : [];
  const refs = Array.isArray(value.refMods) ? value.refMods : [];
  const builder = row(value.promptBuilder), continuity = row(value.continuity);
  const field = (key: string) => String(builder[key] || '').slice(0, 50_000);
  const { api, pointer, words } = workspace();
  return {
    enabled: value.enabled === true,
    imageInpaint: MINIMAX_H3_IMAGE_INPAINT_ENABLED && value.imageInpaint === true,
    inputScaling: scaling[option(0, value.inputScaling)],
    endpointMode: endpoints[option(1, value.endpointMode)],
    refMods: refs.slice(0, api.timelineCount(2, refs.length)).map((rawRef, i) => {
      const ref = row(rawRef);
      words[0] = Number(ref.slot);
      words[1] = Number(ref.strength);
      api.h3DirectorPair(pointer, 2, 1, i);
      return {
        slot: words[0], name: text(ref.name), enabled: ref.enabled !== false,
        strength: words[1], description: text(ref.description).slice(0, 1_000),
      };
    }),
    promptBuilder: {
      structured: builder.structured === true,
      description: field('description'), soundscape: field('soundscape'), music: field('music'),
      subjects: field('subjects'), summary: field('summary'), retention: field('retention'),
    },
    continuity: {
      capture: continuity.capture === true,
      session: text(continuity.session || DEFAULT_MINIMAX_H3_CONTINUITY.session).slice(0, 80),
      sourceKind: sources[option(7, continuity.sourceKind)],
      sourceId: text(continuity.sourceId).slice(0, 80), sourceVideoId: text(continuity.sourceVideoId).slice(0, 80),
      overlapFrames: api.timelineValue(2, Number(continuity.overlapFrames)) as MiniMaxH3DirectorControls['continuity']['overlapFrames'],
      idea: String(continuity.idea || '').slice(0, 12_000), useReferences: continuity.useReferences === true,
    },
    items: items.slice(0, api.timelineCount(3, items.length)).map((rawItem, i) => {
      const item = row(rawItem);
      words[0] = Number(item.trimStart);
      words[1] = Number(item.trimEnd);
      api.h3DirectorPair(pointer, 2, 0, i);
      return {
        id: String(item.id || 'director-media-' + (i + 1)).slice(0, 160),
        kind: media[option(2, item.kind)], sourcePath: text(item.sourcePath), sourceName: text(item.sourceName),
        enabled: item.enabled !== false, note: text(item.note).slice(0, 1_000),
        trimStart: words[0], trimEnd: words[1] < 0 ? null : words[1],
        mediaMode: streams[option(3, item.mediaMode)], role: roles[option(4, item.role)],
      };
    }),
  };
}

export function miniMaxH3DirectorMode(mode: string, frameGuideMode: string, controls?: MiniMaxH3DirectorControls) {
  return modes[generationRules().h3DirectorMode(+(mode === 'reference_to_video'), +(mode === 'image_to_video'),
    +(frameGuideMode === 'first_last'), option(1, controls?.endpointMode), +!!controls?.imageInpaint)];
}

export function normalizeMiniMaxH3Guides(raw: unknown): MiniMaxH3Guide[] {
  if (!Array.isArray(raw)) return [];
  const api = generationRules();
  // A stem owns one bitmap per 32 suffix lengths. Preserve all imported
  // rows for validation, including malformed documents over 16 guides.
  const ids = new Map<string, number[]>();
  return raw.map((value, i) => {
    const guide = row(value);
    const id = String(guide.id || 'h3-guide-' + (i + 1));
    let end = id.length;
    while (end > 0 && id.charCodeAt(end - 1) === 95) end--;
    const stem = id.slice(0, end);
    let pages = ids.get(stem);
    if (!pages) { pages = []; ids.set(stem, pages); }
    const suffix = id.length - end;
    let page = Math.floor(suffix / 32);
    let bit = api.h3GuideSlot(pages[page] || 0, suffix % 32);
    while (bit === 32) bit = api.h3GuideSlot(pages[++page] || 0, 0);
    pages[page] = (pages[page] || 0) | (1 << bit);
    return {
      id: id + '_'.repeat(page * 32 + bit - suffix), kind: guideKinds[option(6, guide.kind)],
      sourcePath: text(guide.sourcePath), sourceName: path(guide.sourceName),
      frameIndex: api.timelineValue(3, Number(guide.frameIndex ?? 0)),
    };
  });
}
