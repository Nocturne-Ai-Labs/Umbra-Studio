import { createDefaultLtx23OmniForgeControls, type Ltx23OmniForgeControls } from '../../shared/umbra-ui/ltx23OmniForge';
import { generationRules } from './GenerationRules';

type Row = Record<string, unknown>;
const row = (value: unknown): Row | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Row : undefined;
const text = (value: unknown) => typeof value === 'string' ? value : '';
const scalar = (value: unknown) => value == null || value === '' ? NaN : Number(value);

// Only bounded option labels enter WASM. File names, URLs and arbitrary
// prompt text stay in the host. Compare UTF-16 exactly, including NULs.
let pointer: number | undefined;
let scratch: Uint16Array | undefined;
// Cache only the finite label set accepted by Blood.
const accepted: Set<string>[] = [];
function allowed(kind: number, value: string) {
  if (!value || value.length > 64) return false;
  if (accepted[kind]?.has(value)) return true;
  const api = generationRules();
  pointer ??= api.blood_alloc(128, 2);
  if (!scratch || scratch.buffer !== api.memory.buffer) scratch = new Uint16Array(api.memory.buffer, pointer, 64);
  for (let i = 0; i < value.length; i++) scratch[i] = value.charCodeAt(i);
  if (!api.omniChoice(kind, pointer, value.length)) return false;
  (accepted[kind] ??= new Set()).add(value);
  return true;
}

// Bind by field name. Enumeration order and unrelated fields cannot
// change the rule applied to an existing control.
type Fields = Record<string, number>;
function section(numeric: Fields = {}, labels: Fields = {}) {
  return (output: object, raw: unknown) => {
    const source = row(raw);
    if (!source) return;
    const target = output as Row;
    const api = generationRules();
    for (const key in target) {
      if (!Object.hasOwn(target, key)) continue;
      const value = source[key];
      if (value === undefined) continue;
      const fallback = target[key];
      switch (typeof fallback) {
        case 'number': {
          const kind = numeric[key];
          if (kind === undefined) throw new Error('Missing OmniForge rule for ' + key);
          const n = kind === 0 && typeof value !== 'number' ? NaN : scalar(value);
          target[key] = api.omniValue(kind, n, fallback);
          break;
        }
        case 'boolean':
          if (typeof value === 'boolean') target[key] = value;
          break;
        case 'string':
          if (typeof value === 'string' && (!labels[key] || allowed(labels[key], value))) target[key] = value;
      }
    }
  };
}

const controls = section({ passCount: 0 }, { modelSource: 1, textEncoderSource: 1 });
const pass = section({ steps: 12, denoise: 1, cfg: 3, imageAttentionStrength: 1, icLoraStrength: 2 });
const watermark = section({
  scale: 5, transparency: 1, rotation: 20, paddingX: 21, paddingY: 21, opticalStrength: 1,
  randomSwitches: 22, fadeMargin: 6, randomSeed: 23,
}, { position: 8, resampling: 9 });
const sections = {
  tiledDecode: section({ spatialTileSize: 13, spatialOverlap: 14, temporalTileSize: 15, temporalOverlap: 14 }),
  chunkFeedForward: section({ chunks: 16 }),
  nag: section({ scale: 3, tau: 2, alpha: 1 }),
  attentionTuner: section({ videoScale: 2, audioScale: 2, audioToVideoScale: 2, videoToAudioScale: 2 }),
  directorOptions: section({ imageCompression: 17, epsilon: 4 }, { resizeMethod: 2 }),
  outputEncoding: section({ quality: 18 }, { codec: 3, container: 4, bitDepth: 5, audioCodec: 6, audioBitrate: 7 }),
  retake: section({ start: 11, length: 12, strength: 1 }),
  tritonVae: section(),
  samplingPreview: section({ previewRate: 19 }),
  colorTransfer: section({ targetIndex: 11, strength: 2 }, { method: 10, sourceStats: 11 }),
  resize: section({
    targetWidth: 24, targetHeight: 24, scaleMultiplier: 7, divisibleBy: 25, batchSize: 21, maxBatchMegapixels: 8, cacheSize: 26,
  }, { sizeMode: 12, aspectMode: 13, interpolation: 14, cropPosition: 15 }),
  modelUpscale: section({ maxBatchSize: 21, tileSize: 27 }, { precision: 16 }),
  rtx: section({ scale: 9, megapixels: 10, width: 28, height: 28, deviceId: 14, chunkFrames: 29 }, {
    denoiseQuality: 17, deblurQuality: 17, upscale: 18, upscaleQuality: 17, resizeType: 19,
    divisibleBy: 20, ratioPreset: 21, resizeMethod: 22,
  }),
};
const keys = Object.keys(sections) as (keyof typeof sections)[];

let trackPointer: number | undefined;
const mainFields = ['start', 'length', 'guideStrength'] as const;
const audioFields = ['start', 'length', 'trimStart', 'audioDurationFrames'] as const;
const motionFields = ['start', 'length', 'trimStart', 'videoDurationFrames', 'videoStrength', 'videoAttentionStrength'] as const;

function track<K extends string, T extends Record<K, number>>(input: unknown, stem: string, fields: readonly K[],
  project: (item: Row, id: string) => T) {
  if (!Array.isArray(input) || !input.length) return [];
  const used = new Set<string>();
  const items = input.map((entry, i) => {
    const item = row(entry) ?? {};
    let id = text(item.id).trim() || stem + '-' + (i + 1);
    if (used.has(id)) id = stem + '-' + (i + 1) + '-' + id;
    used.add(id);
    return project(item, id);
  });

  const api = generationRules();
  trackPointer ??= api.blood_alloc(3072 * 8, 8);
  const numbers = new Float64Array(api.memory.buffer, trackPointer, 3072);
  for (let start = 0; start < items.length; start += 512) {
    const end = Math.min(start + 512, items.length);
    let p = 0;
    for (let i = start; i < end; ++i) {
      const item = items[i];
      if (item) for (const key of fields) numbers[p++] = item[key];
    }
    if (!api.omniTrack(trackPointer, p, fields.length)) throw new Error('Invalid OmniForge track layout.');
    p = 0;
    for (let i = start; i < end; ++i) {
      const item = items[i];
      if (item) for (const key of fields) (item as Record<K, number>)[key] = numbers[p++];
    }
  }
  return items;
}

export function normalizeLtx23OmniForgeControls(raw: unknown): Ltx23OmniForgeControls {
  const output = createDefaultLtx23OmniForgeControls();
  const source = row(raw);
  const marks = source?.watermarks;
  output.watermarks.forEach((mark, index) => {
    const input = row(Array.isArray(marks) ? marks[index] : null);
    watermark(mark, input);
    if (!text(input?.sourcePath)) {
      mark.sourcePath = undefined;
      mark.previewUrl = text(input?.previewUrl) || undefined;
      return;
    }
    // Preserve the existing serialized order even with optional paths.
    const { enabled, imageName, ...style } = mark;
    output.watermarks[index] = {
      enabled, imageName, sourcePath: text(input?.sourcePath) || undefined, ...style,
      previewUrl: text(input?.previewUrl) || undefined,
    };
  });
  if (!source) return output;
  controls(output, source);
  const passes = source.passes;
  if (Array.isArray(passes)) output.passes.forEach((item, i) => pass(item, passes[i]));
  for (const key of keys) sections[key](output[key], source[key]);
  output.tritonVae.int8Conv = false; // Unsupported by LTX.
  const { omniValue } = generationRules();
  const frames = (n: unknown) => omniValue(11, scalar(n), 0);
  const clip = row(source.retake)?.video;
  if (clip && typeof clip === 'object') {
    const v = row(clip) ?? {};
    output.retake.video = {
      imageFile: text(v.imageFile), videoDurationFrames: frames(v.videoDurationFrames),
      sourcePath: text(v.sourcePath) || undefined, previewUrl: text(v.previewUrl) || undefined,
    };
  }
  output.segments = track(source.segments, 'segment', mainFields, (s, id) => ({
    id, type: allowed(24, text(s.type)) ? s.type as 'image' | 'text' : 'text',
    start: scalar(s.start), length: scalar(s.length),
    prompt: text(s.prompt), guideStrength: scalar(s.guideStrength), sourceImageName: text(s.sourceImageName),
    sourcePath: text(s.sourcePath) || undefined, isEndFrame: s.isEndFrame === true, previewUrl: text(s.previewUrl) || undefined,
  }));
  output.audioSegments = track(source.audioSegments, 'audio', audioFields, (s, id) => ({
    id, type: 'audio' as const,
    start: scalar(s.start), length: scalar(s.length), trimStart: scalar(s.trimStart), audioDurationFrames: scalar(s.audioDurationFrames),
    audioFile: text(s.audioFile), sourcePath: text(s.sourcePath) || undefined, previewUrl: text(s.previewUrl) || undefined,
  }));
  output.motionSegments = track(source.motionSegments, 'motion', motionFields, (s, id) => ({
    id, type: 'motion_video' as const,
    start: scalar(s.start), length: scalar(s.length), trimStart: scalar(s.trimStart), videoDurationFrames: scalar(s.videoDurationFrames),
    videoFile: text(s.videoFile), sourcePath: text(s.sourcePath) || undefined, videoStrength: scalar(s.videoStrength),
    videoAttentionStrength: scalar(s.videoAttentionStrength),
    resampleMode: allowed(23, text(s.resampleMode)) ? s.resampleMode as 'nearest' | 'bilinear' : 'nearest',
    previewUrl: text(s.previewUrl) || undefined,
  }));
  return output;
}
