import rulesPackage from '../../native/rules/package.blood' with { type: 'text' };
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bloodRoot } from './BloodSession';
import type { GroupRules } from './GroupRules';
import type { StatsRules } from './StatsRules';
import type { GalleryRules } from './GalleryRules';
import type { QueueRuntimeRules } from './QueueRuntimeRules';
import type { DownloadRules } from './DownloadRules';
import type { UpscaleRules } from './UpscaleRules';
import type { InpaintRules } from './InpaintRules';
import type { PipelineQueueRules } from './PipelineQueueRules';
import type { PrompterRules } from './PrompterRules';
import type { VideoGeometryRules } from './VideoGeometryRules';
import type { ForgeRuntimeRules } from './ForgeRuntimeRules';
import type { CaptionInputRules } from './CaptionInputRules';
import type { GroupMutationRules } from './GroupMutationRules';
import type { VideoTimelineRules } from './VideoTimelineRules';
import type { ProxyRules } from './ProxyRules';
import type { GallerySupervisorRules } from './GallerySupervisorRules';
import type { PreviewRules } from './PreviewRules';
import type { DatasetImportRules } from './DatasetImportRules';
import type { AnimaMergeRules } from './AnimaMergeRules';
import type { DiagnosticRules } from './DiagnosticRules';
import type { ToolProcessRules } from './ToolProcessRules';
import type { FileWorkerRules } from './FileWorkerRules';
import type { ControllerRules } from './ControllerRules';
import type { PromptProjectionRules } from './PromptProjectionRules';
import type { GalleryHandlerRules } from './GalleryHandlerRules';
import type { WildcardRules } from './WildcardRules';
import type { PipelineCatalogRules } from './PipelineCatalogRules';
import type { RunnerRules } from './RunnerRules';
import type { MediaExportRules } from './MediaExportRules';
import type { PrompterControlRules } from './PrompterControlRules';
import type { GalleryIndexRules } from './GalleryIndexRules';
import type { GalleryCacheRules } from './GalleryCacheRules';
import type { PrompterSocketRules } from './PrompterSocketRules';
import type { TransferRules } from './TransferRules';
import type { GroupRevisionRules } from './GroupRevisionRules';
import type { CorpusRuntimeRules } from './CorpusRuntimeRules';
import type { ImageMetadataRules } from './ImageMetadataRules';
import type { RemoteAccessRules } from './RemoteAccessRules';
import type { GalleryDeliveryRules } from './GalleryDeliveryRules';
import type { GalleryLifecycleRules } from './GalleryLifecycleRules';
import type { DocumentSessionRules } from './DocumentSessionRules';
import type { DatasetCatalogRules } from './DatasetCatalogRules';
import type { ListenerRules } from './ListenerRules';
import type { ReviewRouteRules } from './ReviewRouteRules';
import type { OfficialCatalogRules } from './OfficialCatalogRules';
import type { DownloadRuntimeRules } from './DownloadRuntimeRules';
import type { ThumbnailWorkRules } from './ThumbnailWorkRules';
import type { GraphControlRules } from './GraphControlRules';
import type { MediaWorkerRules } from './MediaWorkerRules';
import type { InstallRules } from './InstallRules';
import type { GroupQueueRules } from './GroupQueueRules';
import type { GalleryRelayRules } from './GalleryRelayRules';
import type { ToolControlRules } from './ToolControlRules';
import type { PreviewMonitorRules } from './PreviewMonitorRules';
import type { AdmissionRules } from './AdmissionRules';
import type { TerminalRules } from './TerminalRules';
import type { QueueControlRules } from './QueueControlRules';
import type { GalleryDispatchRules } from './GalleryDispatchRules';
import type { ProxyStateRules } from './ProxyStateRules';
import type { TrashRouteRules } from './TrashRouteRules';
import type { ModelIntakeRules } from './ModelIntakeRules';
import type { WorkflowRequestRules } from './WorkflowRequestRules';
import type { StudioCatalogRules } from './StudioCatalogRules';
import type { GalleryDiscoveryRules } from './GalleryDiscoveryRules';
import type { QueueSubmissionRules } from './QueueSubmissionRules';
import type { BooruQueryRules } from './BooruQueryRules';
import type { BooruTransferRules } from './BooruTransferRules';
import type { ProjectRouteRules } from './ProjectRouteRules';
import type { ToolActionRules } from './ToolActionRules';
import type { RemoteLoginRules } from './RemoteLoginRules';
import type { SettingsSaveRules } from './SettingsSaveRules';
import type { MetadataCaptionRules } from './MetadataCaptionRules';
import type { QueueWorkRules } from './QueueWorkRules';
import type { DatasetEditRules } from './DatasetEditRules';
import type { OmniControlRules } from './OmniControlRules';
import type { ToolVersionsRules } from './ToolVersionsRules';
import type { DatasetLegacyRules } from './DatasetLegacyRules';
import type { GroupPlanRules } from './GroupPlanRules';
import type { CanvasExportRules } from './CanvasExportRules';
import type { RemoteLinksRules } from './RemoteLinksRules';
import type { StudioBatchRules } from './StudioBatchRules';
import type { ToolShutdownRules } from './ToolShutdownRules';
import type { GalleryFallbackRules } from './GalleryFallbackRules';
import type { OriginPolicyRules } from './OriginPolicyRules';
import type { CanvasCutoutRules } from './CanvasCutoutRules';
import type { H3ContinuityRules } from './H3ContinuityRules';
import type { GalleryArchiveRules } from './GalleryArchiveRules';
import type { ModelReconcileRules } from './ModelReconcileRules';
import type { PinnedVideoRules } from './PinnedVideoRules';
import type { DatasetZipRules } from './DatasetZipRules';
import type { ModelInspectionRules } from './ModelInspectionRules';
import type { LastFrameRules } from './LastFrameRules';
import type { WorkflowCatalogRules } from './WorkflowCatalogRules';
import type { GraphDependencyRules } from './GraphDependencyRules';
import type { VideoHoldRules } from './VideoHoldRules';
import type { MergeStateRules } from './MergeState';
import type { JobRules } from './JobRules';
import type { ReadinessRules } from './PipelineReadiness';

// In-process Blood for synchronous generation and queue decisions. Keep
// the executable and SQLite on their existing async lanes.
type Setting = (value: number, fallback: number) => number;
const settings = ['sourceSize', 'seed', 'fraction'] as const;

// The synchronous queue and generation policies share a single WASM instance.
type QueueRules = {
  memory: WebAssembly.Memory;
  blood_alloc(bytes: number, alignment: number): number;
  mediaThumb(size: number, gallery: number): 256 | 512 | 768;
  mediaQuality(lane: number, value: number, remote: number, thumbnail: number): number;
  mediaSide(lane: number, value: number, present: number, remote: number): number;
  mediaPreview(lane: number, mode: number, format: number, enabled: number, download: number, ranged: number, resize: number): number;
  remoteEvent(preview: number, elapsed: number, progress: number, total: number): number;
  telemetryAppend(pointer: number, length: number, input: number, head: number, count: number, elapsed: number): number;
  telemetryTime(now: number, at: number): number;
  telemetryScan(pointer: number, length: number, clients: number, now: number, windowMs: number): number;
  timestampOrder(pointer: number, length: number, history: number): number;
  scanQueue(pointer: number, length: number, offset: number, prior: number): number;
  queueRank(rank: number, phase: number, visible: number, hidden: number, selected: number): number;
  queueRetentionPlan(pointer: number, length: number, timed: number, recent: number): number;
  queueRetentionPage(pointer: number, length: number): number;
  queueTerminal(phase: number): number;
  queueSource(command: number, ui: number, explicit: number, active: number): number;
  queueInFlight(phase: number, id: number, canceled: number, aborting: number, canceling: number): number;
  bridgeActions(kind: number, id: number, failed: number): number;
  bridgeResult(route: number, affected: number, batches: number, errors: number, paused: number): number;
  groupPlacement(current: number, previous: number, added: number, size: number, worker: number): number;
  pauseBlocker(state: number, drained: number, stopped: number, missing: number, canceling: number, defer: number): number;
  pauseSettlement(state: number, drained: number, pending: number, epoch: number): number;
  noSubmitted(paused: number, inFlight: number, targeted: number, pendingOnly: number, canceled: number, affectedAll: number): number;
};
type Rules = StatsRules & GraphDependencyRules & WorkflowCatalogRules & LastFrameRules & ModelInspectionRules & DatasetZipRules & PinnedVideoRules & ModelReconcileRules & GalleryArchiveRules & H3ContinuityRules & CanvasCutoutRules & OriginPolicyRules & GalleryFallbackRules & ToolShutdownRules & StudioBatchRules & RemoteLinksRules & CanvasExportRules & GroupPlanRules & DatasetLegacyRules & ToolVersionsRules & OmniControlRules & DatasetEditRules & QueueWorkRules & MetadataCaptionRules & SettingsSaveRules & RemoteLoginRules & ToolActionRules & ProjectRouteRules & BooruQueryRules & BooruTransferRules & QueueSubmissionRules & GalleryDiscoveryRules & StudioCatalogRules & WorkflowRequestRules & ModelIntakeRules & TrashRouteRules & ProxyStateRules & GalleryDispatchRules & QueueControlRules & TerminalRules & AdmissionRules & PreviewMonitorRules & ToolControlRules & GalleryRelayRules & GroupQueueRules & InstallRules & MediaWorkerRules & GraphControlRules & ThumbnailWorkRules & DownloadRuntimeRules & OfficialCatalogRules & ReviewRouteRules & ListenerRules & DatasetCatalogRules & DocumentSessionRules & GalleryLifecycleRules & GalleryDeliveryRules & RemoteAccessRules & ImageMetadataRules & CorpusRuntimeRules & GroupRevisionRules & TransferRules & PrompterSocketRules & GalleryCacheRules & GalleryIndexRules & MediaExportRules & PrompterControlRules & RunnerRules & PipelineCatalogRules & WildcardRules & GalleryHandlerRules & PromptProjectionRules & ControllerRules & FileWorkerRules & ToolProcessRules & DiagnosticRules & AnimaMergeRules & DatasetImportRules & PreviewRules & GallerySupervisorRules & ProxyRules & VideoTimelineRules & GroupMutationRules & CaptionInputRules & ForgeRuntimeRules & VideoGeometryRules & PrompterRules & PipelineQueueRules & InpaintRules & UpscaleRules & DownloadRules & QueueRuntimeRules & GalleryRules & GroupRules & VideoHoldRules & MergeStateRules & JobRules & ReadinessRules & Preferences & QueueRules & Record<typeof settings[number], Setting> & {
  h3_frames(value: number): number;
  frames(value: number, fallback: number, family: number): number;
  fps(value: number, fallback: number, family: number): number;
  steps(value: number, fallback: number): number;
};

let instance: Rules | undefined;

const rulesPath = () => join(bloodRoot, 'native', 'bin', 'umbra-rules.wasm');
let preparing: Promise<Rules> | undefined;

// Server and Gallery startup already wait for the database. Compile the
// rules concurrently so the first live batch needn't pay the cold compile
// cost. A synchronous caller may win the race. Keep a single memory either
// way, since adapters retain offsets into it between calls.
export function prepareGenerationRules(): Promise<Rules> {
  if (instance) return Promise.resolve(instance);
  return preparing ??= readFile(rulesPath())
    .then(bytes => WebAssembly.compile(bytes))
    .then(activateRules)
    .finally(() => { preparing = undefined; });
}

export function generationRules() {
  return instance ?? activateRules(new WebAssembly.Module(readFileSync(rulesPath())));
}

function activateRules(module: WebAssembly.Module) {
  if (instance) return instance;
  if (WebAssembly.Module.imports(module).length) throw new Error('Generation rules must be self-contained.');
  const api = new WebAssembly.Instance(module).exports;
  if (!(api.memory instanceof WebAssembly.Memory)) throw new Error('Missing Studio rules memory.');
  // Bun embeds the same symbol contract the Blood compiler checks. Keep
  // the SDK allocator separate because it is supplied by the runtime.
  const body = /\bsymbols\s*:\s*\[([^\]]+)\]/.exec(rulesPackage)?.[1];
  if (!body || !/^\s*"\w+"(?:\s*,\s*"\w+")*\s*,?\s*$/.test(body)) {
    throw new Error('Invalid Studio rule manifest.');
  }
  if (typeof api.blood_alloc !== 'function') throw new Error('Missing Studio rules allocator.');
  for (const [, name] of body.matchAll(/"(\w+)"/g)) {
    if (typeof api[name] !== 'function') throw new Error('Missing generation rule ' + name);
  }
  return instance = api as unknown as Rules;
}

export function normalizeMiniMaxH3VideoFrames(raw: unknown) {
  return generationRules().h3_frames(Number(raw));
}

const pickerNames = [
  'mediaOption', 'bridgeKind', 'prompterKind', 'prompterRole', 'prompterChoice', 'prompterThumbnail', 'canvasFill', 'canvasScale', 'canvasCoherence', 'canvasOperation',
  'pickSeedMode', 'pickModelType', 'pickFamily', 'pickMode', 'pickGuide',
  'pickDecode', 'pickUpscale', 'pickQuality', 'pickFormat', 'pickCodec',
  'pickRefSize', 'pickAttention', 'pickSamDevice', 'pickSamNegative', 'pickSamHint',
  'pickGuideFor', 'pickOutputMode', 'pickMediaType', 'pickOutputOwner', 'pickResize',
  'pickDetailFlag', 'pickDetector', 'pickDetailLabel', 'aspectAllowed',
] as const;
const seedModeOptions = ['fixed', 'increment', 'decrement', 'randomize'] as const;
const modelTypes = ['checkpoint', 'diffusers', 'diffusion_model', 'unet', 'gguf'] as const;
const decodeOptions = ['auto', 'full', 'tiled'] as const;
const upscaleOptions = ['none', 'lanczos', 'model', 'rtx'] as const;
const qualities = ['ULTRA', 'LOW', 'MEDIUM', 'HIGH'] as const;
const formatOptions = ['auto', 'mp4'] as const;
const codecOptions = ['auto', 'h264'] as const;
const refSizeOptions = ['match', 'max'] as const;
const attentionOptions = ['disabled', 'auto'] as const;
const samDeviceOptions = ['AUTO', 'CPU', 'Prefer GPU'] as const;
const samNegativeOptions = ['False', 'Small', 'Outter'] as const;
const guideForOptions = ['bbox', 'crop_region'] as const;
const outputModeOptions = ['txt2img', 'img2img', 'ref2img', 'img2vid', 'ref2vid', 'txt2vid', 'vid2vid', 'inpainting', 'extras'] as const;
const mediaTypeOptions = ['image', 'video'] as const;
const outputOwnerOptions = ['power_prompter', 'umbra_ui'] as const;
const resizeOptions = ['scale', 'dimensions'] as const;

type Picker = (pointer: number, size: number) => number;
type Preferences = Record<typeof pickerNames[number], Picker> & {
  videoFeatures(family: number, omni: number, board: number, extended: number): number;
  videoSelection(family: number, mode: number, guide: number, timeline: number, director: number): number;
  detailPreset(detector: number, label: number): number;
  seedIncrement(value: number): 1 | 100 | 1000;
  keyframeIndex(value: number, frames: number, newer: number): number;
  keyframeStrength(value: number, newer: number): number;
};

// Each selector receives only ASCII names. Unicode casing, whitespace and
// object coercion stay in JS. No path, free-form prompt or prefix is sent.
let optionPointer: number | undefined;
let optionBytes: Uint8Array | undefined;
function pick(name: typeof pickerNames[number], text: string) {
  const api = generationRules();
  if (!text.length || text.length > 64) return 0;
  optionPointer ??= api.blood_alloc(64, 16);
  if (!optionBytes || optionBytes.buffer !== api.memory.buffer) {
    optionBytes = new Uint8Array(api.memory.buffer, optionPointer, 64);
  }
  for (let i = 0; i < text.length; ++i) {
    const byte = text.charCodeAt(i);
    if (byte > 127) return 0;
    optionBytes[i] = byte;
  }
  return api[name](optionPointer, text.length);
}

const families = ['wan22', 'ltx23', 'ltx25', 'minimax_h3'] as const;
const modes = ['text_to_video', 'image_to_video', 'reference_to_video', 'video_to_video'] as const;
const guides = ['first', 'first_last', 'first_middle_last'] as const;
const folded = (raw: unknown) => String(raw || '').trim().toLowerCase();

export function mediaOption(text: string) {
  return pick('mediaOption', text);
}

const prompterRoles = ['unknown', 'powerprompter', 'comfy_bridge'] as const;
export const prompterRoutes = [
  'ignore', 'ping', 'register', 'catalog', 'bridge', 'batchUpload', 'upload',
  'document_request', 'document_open', 'document_update', 'document_save', 'sync',
  'queue', 'batch_start', 'batch', 'control', 'mutation', 'lora_catalog_request',
  'lora_info_request', 'model_catalog_request', 'model_info_request', 'reject',
  'snapshot', 'reply',
] as const;

export function prompterDispatch(type: string, meta: { role: typeof prompterRoles[number]; remote?: boolean }, data: any) {
  const kind = pick('prompterKind', type);
  const requested = kind === 2 ? pick('prompterRole', folded(data?.role)) : 0;
  const code = generationRules().prompterRoute(kind, +(meta.role === 'powerprompter'),
    +(meta.role === 'comfy_bridge'), +!!meta.remote, requested, +(data?.requestType === 'queue_batch_request'));
  return { route: prompterRoutes[code] ?? 'ignore', requestedRole: prompterRoles[requested] ?? 'unknown' };
}

export function prompterChoice(value: unknown) {
  return pick('prompterChoice', folded(value));
}

export function thumbnailOverride(value: string) {
  // Copy at most the longest accepted header. Mask non-ASCII characters
  // so an international filename cannot invalidate a recognized prefix.
  return value.length <= 2_200_000 && !!pick('prompterThumbnail', value.slice(0, 23).replace(/[^\x00-\x7f]/g, '\0'));
}

export function bridgeKind(type: string) {
  return pick('bridgeKind', type);
}

export function videoFamilyCode(family: string) {
  return pick('pickFamily', family);
}

export const preferences = {
  canvasModes(raw: Record<string, unknown>) {
    return {
      operationMode: ['inpaint', 'outpaint'][pick('canvasOperation', String(raw.operationMode || '').trim())],
      fillMode: ['neutral', 'telea', 'navier-stokes', 'color', 'tile', 'lama'][pick('canvasFill', String(raw.fillMode || '').trim())],
      processingScaleMode: ['none', 'auto', 'manual'][pick('canvasScale', String(raw.processingScaleMode || '').trim())],
      coherenceMode: ['none', 'gaussian', 'box', 'staged'][pick('canvasCoherence', String(raw.coherenceMode || '').trim())],
    };
  },
  family: (raw: unknown) => videoFamilyCode(folded(raw)),
  features(family: number, omni: boolean, storyboard: boolean, extended: boolean) {
    const flags = generationRules().videoFeatures(family, +omni, +storyboard, +extended);
    return { omni: !!(flags & 1), storyboard: !!(flags & 2), extended: !!(flags & 4) };
  },
  video(kind: number, mode: unknown, guide: unknown, timeline: boolean, director: boolean) {
    const flags = generationRules().videoSelection(kind, pick('pickMode', folded(mode)), pick('pickGuide', folded(guide)),
      +timeline, +director);
    return { family: families[kind], mode: modes[flags & 3], guide: guides[(flags >> 2) & 3],
      useSource: !!(flags & 16), useTimeline: !!(flags & 32) };
  },
  preset(detector: string, label: unknown) {
    const flags = generationRules().detailPreset(pick('pickDetector', detector.toLowerCase()), pick('pickDetailLabel', folded(label)));
    return { index: flags & 3, legacyEyes: !!(flags & 4) };
  },
  detailBoolean(value: unknown, fallback: boolean) {
    if (value == null) return fallback;
    return typeof value === 'string' ? !!pick('pickDetailFlag', folded(value)) : value === true;
  },
  seedIncrement: (raw: unknown) => generationRules().seedIncrement(Number(raw)),
  aspect(raw: unknown, fallback: string) {
    const text = String(raw || '').trim();
    return pick('aspectAllowed', text) ? text : fallback;
  },
  modelType: (raw: unknown) => modelTypes[pick('pickModelType', folded(raw).replace(/[\s-]+/g, '_'))],
  quality: (raw: unknown) => qualities[pick('pickQuality', String(raw || '').trim().toUpperCase())],
  samHint(text: string, fallback: string) {
    return pick('pickSamHint', text) ? text : fallback;
  },
  seedMode: (raw: unknown) => seedModeOptions[pick('pickSeedMode', folded(raw))],
  decode: (raw: unknown) => decodeOptions[pick('pickDecode', folded(raw))],
  upscale: (raw: unknown) => upscaleOptions[pick('pickUpscale', folded(raw))],
  format: (raw: unknown) => formatOptions[pick('pickFormat', folded(raw))],
  codec: (raw: unknown) => codecOptions[pick('pickCodec', folded(raw))],
  refSize: (raw: unknown) => refSizeOptions[pick('pickRefSize', folded(raw))],
  attention: (raw: unknown) => attentionOptions[pick('pickAttention', folded(raw))],
  samDevice: (raw: unknown) => samDeviceOptions[pick('pickSamDevice', String(raw || '').trim())],
  samNegative: (raw: unknown) => samNegativeOptions[pick('pickSamNegative', String(raw || '').trim())],
  guideFor: (raw: unknown) => guideForOptions[pick('pickGuideFor', folded(raw))],
  outputMode: (raw: unknown) => outputModeOptions[pick('pickOutputMode', folded(raw))],
  mediaType: (raw: unknown) => mediaTypeOptions[pick('pickMediaType', folded(raw))],
  outputOwner: (raw: unknown) => outputOwnerOptions[pick('pickOutputOwner', folded(raw))],
  resize: (raw: unknown) => resizeOptions[pick('pickResize', folded(raw))],
};

function freezeSettings(value: unknown): void {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const child of Object.values(value)) freezeSettings(child);
}

// The queue frequently supplies one base plus per-row seeds. Match only
// identical inputs or shallow copies with the very same nested controls.
// Never retain a match across an await, admission, restoration or edit.
function sameBase(a: unknown, b: unknown) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if ((a as { video?: unknown }).video !== (b as { video?: unknown }).video) return false;
  const first = Object.keys(a);
  if (first.length !== Object.keys(b).length) return false;
  return first.every(key => Object.hasOwn(b, key) && (key === 'seed'
    || Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])));
}

export function normalizeGenerationBatch<T extends { seed: number }>(
  inputs: readonly unknown[],
  normalize: (raw: unknown) => T,
  defaultSeed: number,
): T[] {
  type Row = { input: unknown; result: T; snapshot?: T };
  // Keep a repeated base across occasional overrides. Bound retention even
  // if every prompt has its own settings.
  let repeated: Row | undefined;
  let recent: Row | undefined;
  return inputs.map(raw => {
    const match = repeated && sameBase(raw, repeated.input) ? repeated
      : recent && sameBase(raw, recent.input) ? recent : undefined;
    if (match) {
      // Own the copied data. The first prompt and the caller's input may
      // still be mutable. Later prompts receive independent top-level rows.
      if (!match.snapshot) {
        match.snapshot = structuredClone(match.result);
        freezeSettings(match.snapshot);
        recent = repeated;
        repeated = match;
      }
      const seed = raw === match.input ? match.result.seed
        : generationRules().seed(Number((raw as { seed?: unknown }).seed), defaultSeed);
      return { ...match.snapshot, seed };
    }
    const result = normalize(raw);
    const loras = (raw as { loras?: unknown } | null)?.loras;
    // Normalization assigns independent UUIDs to LoRA rows without IDs.
    if (!Array.isArray(loras) || loras.every(row => String(row?.id || '').trim())) {
      recent = { input: raw, result };
    }
    return result;
  });
}
