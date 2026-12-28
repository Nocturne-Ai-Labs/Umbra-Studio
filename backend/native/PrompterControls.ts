import { CardRuleError } from './CardRules';
import { generationRules, preferences, prompterChoice } from './GenerationRules';
import type { ImagePipelineSettings } from '../../shared/umbra-ui/imagePipelineSettings';
import type {
  PowerPrompterDetailerStage as Stage, PowerPrompterGenerationControls as Generation,
  PowerPrompterLoraEntry as Lora, PowerPrompterSettings,
} from '../../shared/power-prompter/types';

const pageSize = 8192, units = pageSize * 2 + 4;
let address: number | undefined;
let view: { bytes: Buffer; text: Uint16Array; video: Float64Array; numbers: Float64Array } | undefined;
function page() {
  const api = generationRules();
  address ||= api.blood_alloc(units * 2, 16);
  if (!address) throw new Error('Unable to allocate prompt controls.');
  if (!view || view.bytes.buffer !== api.memory.buffer) {
    view = {
      bytes: Buffer.from(api.memory.buffer, address, units * 2),
      text: new Uint16Array(api.memory.buffer, address, units),
      video: new Float64Array(api.memory.buffer, address, 40),
      numbers: new Float64Array(api.memory.buffer, address, 36),
    };
  }
  return view;
}

const row = (input: unknown) => input && typeof input === 'object' ? input as Record<string, unknown> : {};
const optional = (input: unknown) => input === null || input === '' ? NaN : Number(input);
const trim = (input: unknown) => String(input || '').trim();
const path = (input: unknown) => trim(input).replace(/\\/g, '/');

export function prompterSettings(input: Record<string, unknown>) {
  const folded = (value: unknown) => {
    const text = String(value || '').trim().toLowerCase();
    return text.length <= 64 && !/[^\x00-\x7f]/.test(text) ? text : '';
  };
  const editor = folded(input.editorMode), mode = folded(input.queueTraversalMode);
  const sound = folded(input.generationCompleteSoundStyle);
  const limit = input.queuePromptLimit;
  const raw = [Number(input.fuzzySensitivity), Number(input.queueDiversity),
    limit == null || !String(limit).trim() ? 0 : Number(limit),
    Number(input.queueShuffleSeed), Number(input.generationCompleteSoundVolume)];
  const { bytes, numbers } = page();
  numbers.set(raw);
  const n = bytes.write(editor + mode + sound, 40, 'ascii');
  const flags = generationRules().prompterSettings(numbers.byteOffset, 5, bytes.byteOffset + 40, n, editor.length, mode.length);
  if (!(flags & 16)) throw new Error('Invalid Power Prompter settings frame.');
  return {
    fuzzySensitivity: numbers[0],
    editorMode: flags & 4 ? 'classic' : 'cards',
    queueTraversalMode: (flags & 3) === 2 ? 'hybrid' : (flags & 3) === 3 ? 'exhaustive' : 'cycle',
    queueDiversity: numbers[1], queuePromptLimit: numbers[2] || null,
    queueShuffleEnabled: input.queueShuffleEnabled === true, queueShuffleSeed: numbers[3],
    generationCompleteSoundEnabled: input.generationCompleteSoundEnabled !== false,
    generationCompleteSoundStyle: (flags & 8 ? sound : 'glass_tick') as PowerPrompterSettings['generationCompleteSoundStyle'],
    generationCompleteSoundVolume: numbers[4],
  } as const;
}

export function normalizeImagePipelineSettings(input: unknown): ImagePipelineSettings {
  const image = row(input), sampling = row(image.mossSampling), ref = row(image.mossReference);
  const { numbers: n } = page();
  n[0] = Number(image.flowShift);
  n[1] = Number(image.outputQuality);
  n[2] = optional(sampling.negativeSkipEnd);
  n[3] = optional(sampling.guidanceScale);
  n[4] = optional(sampling.guidanceStart);
  n[5] = optional(sampling.guidanceEnd);
  n[6] = optional(ref.imageWeight);
  n[7] = optional(ref.visionMegapixels);
  if (!generationRules().controlImage(n.byteOffset, 8)) throw new Error('Invalid image controls.');
  return {
    flowShift: n[0] || null, outputFormat: image.outputFormat === 'jpeg' ? 'jpeg' : 'png', outputQuality: n[1],
    mossPromptEnhancer: image.mossPromptEnhancer === true,
    mossSampling: {
      negativeSkip: sampling.negativeSkip !== false, negativeSkipEnd: n[2],
      guidance: sampling.guidance === true, guidanceScale: n[3], guidanceStart: n[4], guidanceEnd: n[5],
      spectrum: sampling.spectrum === true, spectrumCache: sampling.spectrumCache === 'cpu' ? 'cpu' : 'main_device',
    },
    mossReference: { imageWeight: n[6], visionMegapixels: n[7] },
  };
}

// Coerce before taking a view. A valueOf callback can re-enter these
// rules or grow memory. Return an owned copy before timeline planning.
export function videoValues(family: number, raw: unknown[]) {
  if (raw.length !== 40) throw new RangeError('Invalid video control count.');
  const values = new Float64Array(40);
  for (let i = 0; i < values.length; ++i) values[i] = Number(raw[i]);
  const { video: frame } = page();
  frame.set(values);
  if (!generationRules().controlVideo(frame.byteOffset, frame.length, family)) throw new Error('Invalid video controls.');
  values.set(frame);
  return values;
}

type Defaults = Pick<Generation, 'hiresFix' | 'outputUpscale' | 'tiledVae' | 'seed' | 'steps' | 'cfg' | 'width' | 'height' | 'batchSize'>
  & { clipSkip?: number };

// No view leaves this call. A single generation may subsequently re-enter
// these rules for detailers, the image pipeline, a video and the LoRA stack.
export function generationValues(raw: Record<string, any>, defaults: Defaults) {
  const hires = row(raw.hiresFix), output = row(raw.outputUpscale), tiled = row(raw.tiledVae);
  const h = defaults.hiresFix!, t = defaults.tiledVae!;
  const cfg = raw.cfg == null || (typeof raw.cfg === 'string' && !raw.cfg.trim()) ? NaN : Number(raw.cfg);
  const { numbers: n } = page();
  n[0] = Number(raw.img2img?.denoise); n[18] = 0.3;
  n[1] = Number(hires.scaleBy); n[19] = h.scaleBy;
  n[2] = Number(hires.targetWidth);
  n[3] = Number(hires.targetHeight);
  n[4] = Number(hires.steps); n[22] = h.steps;
  n[5] = Number(hires.denoise); n[23] = h.denoise;
  n[6] = Number(hires.cfg); n[24] = h.cfg;
  n[7] = Number(output.maxDimension); n[25] = defaults.outputUpscale!.maxDimension;
  n[8] = Number(tiled.tileSize); n[26] = t.tileSize;
  n[9] = Number(tiled.overlap); n[27] = t.overlap;
  n[10] = Number(raw.seed); n[28] = defaults.seed;
  n[11] = Number(raw.seedIncrement);
  n[12] = Number(raw.steps); n[30] = defaults.steps;
  n[13] = cfg; n[31] = defaults.cfg;
  n[14] = Number(raw.clipSkip ?? raw.clip_skip); n[32] = defaults.clipSkip || 1;
  n[15] = Number(raw.width); n[33] = defaults.width;
  n[16] = Number(raw.height); n[34] = defaults.height;
  n[17] = Number(raw.batchSize); n[35] = defaults.batchSize;
  if (!generationRules().controlGeneration(n.byteOffset, n.length)) throw new Error('Invalid generation controls.');
  return {
    denoise: n[0], scaleBy: n[1], targetWidth: n[2], targetHeight: n[3], hiresSteps: n[4], hiresDenoise: n[5],
    hiresCfg: n[6], maxDimension: n[7], tileSize: n[8], overlap: n[9], seed: n[10],
    seedIncrement: n[11] as 1 | 100 | 1000, steps: n[12], cfg: n[13], clipSkip: n[14], width: n[15],
    height: n[16], batchSize: n[17],
  };
}

const switches = ['enabled', 'noiseMask', 'forceInpaint', 'useSam', 'tiledEncode', 'tiledDecode'] as const;

export function normalizeDetailerStages(raw: unknown, rawLegacy: unknown, presets: readonly Stage[]): Stage[] {
  const legacy = row(rawLegacy), custom = Array.isArray(raw);
  const stages = custom ? raw : presets;
  const usedIds = new Set<string>();
  const result: Stage[] = [];
  for (let i = 0; i < stages.length; i++) {
    if (!stages[i] || typeof stages[i] !== 'object') continue;
    const stage = row(stages[i]);
    const detector = path(stage.detectorModel);
    const { index, legacyEyes } = preferences.preset(detector, stage.label);
    const preset = presets[index];
    const position = i + 1;
    const name = 'detail-stage-' + position;
    let id = trim(stage.id).slice(0, 128) || name;
    if (usedIds.has(id)) id += '-' + position;
    usedIds.add(id);
    let present = 0, values = 0, defaults = 0;
    for (let j = 0; j < switches.length; j++) {
      const key = switches[j];
      const value = !custom && j === 0 ? legacy[preset.id === 'detail-eyes' ? 'eyes' : preset.label.toLowerCase()] : stage[key];
      if (preset[key]) defaults |= 1 << j;
      if (value == null) continue;
      present |= 1 << j;
      if (preferences.detailBoolean(value, false)) values |= 1 << j;
    }
    const guideSizeFor = preferences.guideFor(stage.guideSizeFor);
    const samDeviceMode = preferences.samDevice(stage.samDeviceMode || preset.samDeviceMode);
    const samDetectionHint = preferences.samHint(trim(stage.samDetectionHint || preset.samDetectionHint), preset.samDetectionHint);
    const samMaskHintUseNegative = preferences.samNegative(stage.samMaskHintUseNegative || preset.samMaskHintUseNegative);
    const { numbers: n } = page();
    // Keep direct property loads on this hot path. The default for seed
    // offset is the original position, including any skipped entries.
    n[0] = Number(stage.guideSize); n[17] = preset.guideSize;
    n[1] = Number(stage.maxSize); n[18] = preset.maxSize;
    n[2] = Number(stage.seedOffset); n[19] = preset.seedOffset;
    n[3] = Number(stage.steps); n[20] = preset.steps;
    n[4] = Number(stage.cfg); n[21] = preset.cfg;
    n[5] = Number(stage.denoise); n[22] = preset.denoise;
    n[6] = Number(stage.feather); n[23] = preset.feather;
    n[7] = Number(stage.bboxThreshold); n[24] = preset.bboxThreshold;
    n[8] = Number(stage.bboxDilation); n[25] = preset.bboxDilation;
    n[9] = Number(stage.bboxCropFactor); n[26] = preset.bboxCropFactor;
    n[10] = Number(stage.samDilation); n[27] = preset.samDilation;
    n[11] = Number(stage.samThreshold); n[28] = preset.samThreshold;
    n[12] = Number(stage.samBboxExpansion); n[29] = preset.samBboxExpansion;
    n[13] = Number(stage.samMaskHintThreshold); n[30] = preset.samMaskHintThreshold;
    n[14] = Number(stage.dropSize); n[31] = preset.dropSize;
    n[15] = Number(stage.cycle); n[32] = preset.cycle;
    n[16] = Number(stage.noiseMaskFeather); n[33] = preset.noiseMaskFeather;
    const flags = generationRules().controlDetail(n.byteOffset, 34, position, present, values, defaults, +legacyEyes);
    if (!flags) throw new Error('Invalid detailer controls.');
    result.push({
      id, enabled: !!(flags & 1), label: legacyEyes ? preset.label : trim(stage.label).slice(0, 80) || preset.label,
      detectorModel: detector || preset.detectorModel,
      guideSize: n[0], guideSizeFor, maxSize: n[1],
      seedOffset: n[2], steps: n[3], cfg: n[4],
      samplerName: trim(stage.samplerName) || preset.samplerName, scheduler: trim(stage.scheduler) || preset.scheduler,
      denoise: n[5], feather: n[6], noiseMask: !!(flags & 2), forceInpaint: !!(flags & 4),
      bboxThreshold: n[7], bboxDilation: n[8], bboxCropFactor: n[9], useSam: !!(flags & 8),
      samModel: path(stage.samModel || preset.samModel),
      samDeviceMode, samDetectionHint,
      samDilation: n[10], samThreshold: n[11], samBboxExpansion: n[12], samMaskHintThreshold: n[13],
      samMaskHintUseNegative,
      dropSize: n[14], wildcard: String(stage.wildcard || '').replace(/\r\n/g, '\n'), cycle: n[15],
      noiseMaskFeather: n[16], tiledEncode: !!(flags & 16), tiledDecode: !!(flags & 32),
    });
  }
  return result;
}

export function normalizeLoraStack(input: unknown, maximum: number): Lora[] {
  if (!Array.isArray(input)) return [];
  const api = generationRules(), { numbers: n } = page();
  const result: Lora[] = [], seen = new Set<string>();
  const limit = api.controlLimit(0), full = (1 << (maximum + 1)) - 2;
  for (const item of input) {
    const entry = row(item), name = path(entry.name);
    if (!name) continue;
    const id = trim(entry.id) || crypto.randomUUID();
    if (seen.has(id)) continue;
    seen.add(id);
    let mask = 0;
    if (Array.isArray(entry.queueSetIds)) {
      for (const value of entry.queueSetIds) {
        const key = api.prompterSet(Number(value), maximum, 1);
        if (key) mask |= 1 << key;
        if (mask === full) break;
      }
    }
    n[0] = Number(entry.strengthModel);
    n[1] = Number(entry.strengthClip);
    mask = api.controlStack(n.byteOffset, 2, mask, +(entry.queueEnabled === false));
    const queueSetIds: number[] = [];
    for (let key = 1; key <= maximum; key++) if (mask & (1 << key)) queueSetIds.push(key);
    result.push({
      id, name, strengthModel: n[0], strengthClip: n[1], enabled: entry.enabled !== false,
      queueEnabled: !!mask, queueSetIds,
    });
    if (result.length >= limit) break;
  }
  return result;
}

// The layout comes from a separate async worker. Reject invalid indices
// through the same guard that protects sidecars on a card planner failure.
let layoutAddress = 0, layoutCapacity = 0;
export function cardDocumentPlan(
  count: number, layout: { indices: number[]; duplicates: number[] }, styleSeedMode: unknown, deleted: unknown,
) {
  try {
    return resolveCardDocument(count, layout, styleSeedMode, deleted);
  } catch (cause) {
    if (cause instanceof CardRuleError) throw cause;
    throw new CardRuleError('Could not verify Power Prompter card layout.', { cause });
  }
}

function resolveCardDocument(
  count: number, layout: { indices: number[]; duplicates: number[] }, styleSeedMode: unknown, deleted: unknown,
) {
  const api = generationRules(), style = prompterChoice(styleSeedMode);
  const size = count * 3;
  const invalid = () => new CardRuleError('Invalid Power Prompter card layout.');
  if (size > 0x3fffffff || layout.indices.length !== count || layout.duplicates.length > count) throw invalid();
  if (size > layoutCapacity) {
    const next = Math.max(size, 256, Math.min(layoutCapacity * 2, 0x3fffffff));
    layoutAddress = api.blood_alloc(next * 4, 16);
    layoutCapacity = next;
  }
  const words = new Uint32Array(api.memory.buffer, layoutAddress, size);
  for (let i = 0; i < count; i++) {
    const index = layout.indices[i];
    if (!Number.isInteger(index) || index < 0 || index >= count) throw invalid();
    words[i] = index;
  }
  for (let i = 0; i < layout.duplicates.length; i++) {
    const index = layout.duplicates[i];
    if (!Number.isInteger(index) || index < 0 || index >= count) throw invalid();
    words[count + i] = index;
  }
  const groups = !!deleted && typeof deleted === 'object' && !Array.isArray(deleted);
  const flags = api.controlCard(layoutAddress, size, layout.duplicates.length, style, +groups);
  if (!flags) throw invalid();
  return {
    useDefaults: !!(flags & 2),
    styleSeedMode: flags & 4 ? 'different' as const : 'same' as const,
    deletedCardGroups: flags & 8 ? deleted as Record<string, unknown> : {},
  };
}

export function cardSlotSlug(value: string) {
  const { bytes } = page(), api = generationRules();
  const label = value.toLowerCase();
  let slug = '', state = 0;
  for (let i = 0; i < label.length; i += pageSize) {
    const part = label.slice(i, i + pageSize);
    const start = bytes.write(part, 0, part.length * 2, 'utf16le');
    const packed = api.controlSlug(bytes.byteOffset, units, part.length, state);
    slug += bytes.toString('utf16le', start, start + (packed & 65535) * 2);
    state = packed >>> 16;
  }
  return slug;
}

export function isProbablyNullFilledPPCard(raw: string) {
  if (!raw) return false;
  const { bytes } = page();
  const part = raw.slice(0, 4096);
  bytes.write(part, 0, part.length * 2, 'utf16le');
  return !!generationRules().controlNulls(bytes.byteOffset, part.length);
}

export function splitLegacyPromptSegments(input: string): string[] {
  const raw = String(input || ''), result: string[] = [];
  const { text, bytes } = page(), api = generationRules();
  let start = 0;
  const push = (end: number) => {
    let value = raw.slice(start, end).trim();
    start = end + 1;
    if (!value) return;
    const size = Math.min(value.length, 3);
    for (let i = 0; i < size; i++) text[pageSize + i] = value.charCodeAt(i);
    const skip = api.controlLegacy(text.byteOffset + pageSize * 2, size, 1);
    if (skip) value = value.slice(skip).trim();
    if (value) result.push(value);
  };
  for (let i = 0; i < raw.length; i += pageSize) {
    const part = raw.slice(i, i + pageSize);
    bytes.write(part, 0, part.length * 2, 'utf16le');
    const count = api.controlLegacy(bytes.byteOffset, part.length, 0);
    for (let j = 0; j < count; j++) push(i + text[j]);
  }
  push(raw.length);
  return result;
}
