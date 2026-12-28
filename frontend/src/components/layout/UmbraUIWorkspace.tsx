'use client';

import { AutoSizePromptTextarea } from '@/components/umbra-ui/AutoSizePromptTextarea';
import { compileMossPromptFields } from '../../../../shared/umbra-ui/mossPromptFields';
import { UmbraImagePipelineControls } from '@/components/umbra-ui/UmbraImagePipelineControls';
import { normalizeImagePipelineSettings, type ImagePipelineSettings } from '../../../../shared/umbra-ui/imagePipelineSettings';

import { UmbraSelectControl } from '@/components/ui/UmbraSelectControl';
import { translateLegacyUiText } from '@/i18n/legacyUiLocalization';
import { insertCatalogTagsAtCursor } from '@/lib/powerPrompterPromptInsertion';
import { normalizeUmbraUiPinnedFolder } from '@/lib/pinnedOutputFolders';
import { isSameUmbraCanvasImportHandoff } from '@/lib/umbraCanvasMediaImportGate';
import React from 'react';
import { UmbraCommunityVideo } from '@/components/umbra-ui/UmbraCommunityVideo';
import comfyLogo from '@/assets/comfy-logo-single.svg';
import { formatMissingUmbraUiNodes } from '../../../../shared/umbra-ui/runtimeNodeMessages';
import { ANIMA38_TEXT_ENCODER_DEVICE_RESOURCE, normalizeAnima38TextEncoderDevice } from '../../../../shared/umbra-ui/animaTextEncoderDevice';
import { UmbraPinnedOutputControl, usePinnedOutputFolder } from '@/components/umbra-ui/UmbraPinnedOutputControl';
import {
  Activity,
  Clapperboard,
  FolderOutput,
  Info,
  Image as ImageIcon,
  Images,
  ImageUp,
  Layers3,
  ListPlus,
  ListOrdered,
  Loader2,
  Notebook,
  Paintbrush,
  PanelsTopLeft,
  Play,
  Radio,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { useStore } from '@/store/useStore';
import { cn } from '@/lib/utils';
import { UmbraSelect } from '@/components/ui/UmbraSelect';
import { INITIAL_TABLET_PANELS, reduceTabletPanels, UmbraTabletPanelNavigation } from '@/components/umbra-ui/UmbraTabletPanelNavigation';
import { useI18n } from '@/i18n';
import {
  DEFAULT_POWER_PROMPTER_DETAILER_PIPELINE,
  normalizePowerPrompterGenerationControls,
} from '@/lib/powerPrompter';
import type {
  PowerPrompterDetailerStage,
  PowerPrompterGenerationControls,
  PowerPrompterModelType,
  PowerPrompterOutputUpscaleControls,
  PowerPrompterSeedControlMode,
  PowerPrompterSeedIncrement,
  PowerPrompterTiledVaeControls,
} from '@/types/powerPrompter';
import {
  useUmbraPowerPrompterBridge,
  type UmbraImageQueueOptions,
  type UmbraModelCatalog,
  type UmbraQueuePlacement,
  type UmbraQueueSummary,
  type UmbraWorkflowResourceSelector,
} from '@/components/umbra-ui/useUmbraPowerPrompterBridge';
import { UmbraDetailerPipelineControls } from '@/components/umbra-ui/UmbraDetailerPipelineControls';
import { UmbraHiresFixControls } from '@/components/umbra-ui/UmbraHiresFixControls';
import { UmbraTiledVaeControls } from '@/components/umbra-ui/UmbraTiledVaeControls';
import {
  UmbraImg2ImgSourceControls,
  type UmbraImg2ImgSourceValue,
} from '@/components/umbra-ui/UmbraImg2ImgSourceControls';
import {
  UmbraVideoGenerationControls,
  type UmbraVideoEditorDraft,
} from '@/components/umbra-ui/UmbraVideoGenerationControls';
import { UmbraVideoQueuePanel, UmbraVideoWorkspacePreview } from '@/components/umbra-ui/UmbraVideoQueuePanel';
import { UmbraOfficialVideoWorkflowPanel } from '@/components/umbra-ui/UmbraOfficialVideoWorkflowPanel';
import { normalizeVideoRoutePolicy } from '../../../../shared/umbra-ui/videoRoutePolicy';
import { lazyWorkspace } from '@/lib/lazyWorkspace';
import { PowerPrompterSearchPanel } from '@/components/layout/PowerPrompterSearchPanel';
import { UmbraCheckpointControls } from '@/components/umbra-ui/UmbraCheckpointControls';
import { UmbraWorkflowResourceControls } from '@/components/umbra-ui/UmbraWorkflowResourceControls';
import { UmbraLoraStackControls } from '@/components/umbra-ui/UmbraLoraStackControls';
import { UmbraQueueManagerButton } from '@/components/umbra-ui/UmbraQueueManagerButton';
import { UmbraPositivePromptEditor } from '@/components/umbra-ui/UmbraPositivePromptEditor';
import { UmbraSeedControls } from '@/components/umbra-ui/UmbraSeedControls';
import { UmbraImageResolutionControls } from '@/components/umbra-ui/UmbraImageResolutionControls';
import {
  UmbraImageGenerationInfoDrawer,
  type UmbraImageGenerationInfo,
} from '@/components/umbra-ui/UmbraImageGenerationInfoDrawer';
import { UmbraMobileWorkspaceSheet } from '@/components/umbra-ui/UmbraMobileWorkspaceSheet';
import { UmbraMobileSettingsSection } from '@/components/umbra-ui/UmbraMobileSettingsSection';
import { UmbraMobilePromptCatalog } from '@/components/umbra-ui/UmbraMobilePromptCatalog';
import { NsfwPrivacyShield } from '@/components/privacy/NsfwPrivacyProvider';
import { UmbraQueueEmergencyControls } from '@/components/umbra-ui/UmbraQueueEmergencyControls';
import { useUmbraQueueNotificationAudio } from '@/components/umbra-ui/useUmbraQueueNotificationAudio';
import {
  UmbraQueuePlacementControls,
  useUmbraQueuePlacement,
} from '@/components/umbra-ui/UmbraQueuePlacementControls';
import {
  UmbraModelPickerModal,
  type UmbraModelPickerCatalogItem,
  type UmbraModelPickerInfo,
  type UmbraModelPickerKind,
} from '@/components/umbra-ui/UmbraModelPickerModal';
import { stageUmbraUiUpscaleHandoff } from '@/lib/umbraUiUpscale';
import { readDeviceUiResume, writeDeviceUiResume } from '@/lib/deviceUiResume';
import { restoreUmbraImg2ImgSource } from '@/lib/umbraImg2ImgSourceResume';
import { isImageWorkspace, normalizeImageWorkspaceDrafts, resolveImageWorkspaceDraftKey, stageImageWorkspaceNavigation, usesInpaintWorkspacePipeline, type ImageWorkspaceDraft } from '@/lib/umbraUiWorkspaceDrafts';
import { readUserConfigStrict, readUserConfigWithRetry, writeUserConfig } from '@/lib/userConfig';
import {
  resolveUmbraUiInpaintControlAvailability,
  resolveUmbraUiInpaintReferenceAvailability,
} from '@/lib/umbraUiInpaintResourceAvailability';
import {
  filterUmbraUiCompatibleIpAdapterModels,
  filterUmbraUiInpaintPrimaryModels,
} from '../../../../shared/umbra-ui/inpaintModelCompatibility';
import {
  normalizeUmbraUiMediaHandoff,
  clearPendingUmbraUiMediaHandoff,
  stageUmbraUiMediaHandoff,
  UMBRA_UI_MEDIA_HANDOFF_EVENT,
  UMBRA_UI_MEDIA_HANDOFF_KEY,
  type UmbraUiMediaHandoff,
} from '@/lib/umbraUiMediaHandoff';
import {
  createUmbraUiLoraEntry,
  isUmbraUiModelOnlyLoraFamily,
  extractUmbraUiLoraTriggerWords,
  getUmbraUiLorasForFamily,
  replaceUmbraUiLorasForFamily,
  type UmbraUiLoraEntry,
  type UmbraUiLoraVisualMeta,
} from '@/lib/umbraUiModels';
import {
  compileUmbraUiPromptSegments,
  createUmbraUiPromptSegment,
  migrateLegacyUmbraUiAgentPrompt,
  type UmbraUiPromptSegment,
} from '@/lib/umbraUiPromptSegments';
import {
  mergeUmbraUiPromptHistories,
  normalizeUmbraUiPromptHistory,
  recordUmbraUiPromptHistory,
  type UmbraUiPromptHistoryEntry,
} from '@/lib/umbraUiPromptHistory';
import {
  clearPendingUmbraUiPowerPrompterHandoff,
  createUmbraUiPowerPrompterPromptSegments,
  normalizeUmbraUiPowerPrompterHandoff,
  takePendingUmbraUiPowerPrompterHandoff,
  UMBRA_UI_POWER_PROMPTER_HANDOFF_EVENT,
  type UmbraUiPowerPrompterHandoff,
} from '@/lib/umbraUiPowerPrompterHandoff';
import { stageUmbraUiGenerationControlsHandoff } from '@/lib/umbraUiGenerationControlsHandoff';
import { listUmbraUiPipelineFamilies, resolveUmbraUiPipeline, resolveUmbraUiPipelineFamily, supportsUmbraUiEditWorkspace } from '@/lib/umbraUiPipelines';
import {
  advanceUmbraUiSeed,
  normalizeUmbraUiSeedIncrement,
  normalizeUmbraUiSeedMode,
  resolveUmbraUiQueueSeed,
} from '@/lib/umbraUiSeed';
import {
  inferUmbraImageAspectRatio,
  inferUmbraImageBaseResolution,
  type UmbraImageAspectPresetId,
} from '@/lib/umbraUiImageResolution';
import {
  getUmbraUiImageControlsFingerprint,
  hasUmbraUiImageControls,
  normalizeUmbraUiImageControlsSnapshot,
  type UmbraUiImageControlsSnapshot,
  type UmbraUiPipelineModelSelections,
} from '@/lib/umbraUiImageControlsPersistence';
import {
  applyUmbraPromptWeightToTextarea,
  isUmbraPromptWeightShortcut,
  isUmbraQueueShortcut,
} from '@/lib/umbraUiPromptShortcuts';
import {
  filterUmbraUiDetailerStages,
  matchUmbraUiResourceCatalog,
  normalizeUmbraUiDetailerStageName,
  normalizeUmbraUiModelFamilyKey,
  normalizeUmbraUiPipelineCapabilities,
  normalizeUmbraUiInpaintCanvasCapabilities,
  normalizeUmbraUiPipelineReadiness,
  resolveUmbraUiHiresResizeMode,
} from '../../../../shared/umbra-ui/pipelineTypes';
import { UMBRA_UI_EXTRAS_TOOL_EVENT } from '@/lib/umbraUiExtrasNavigation';
import { useSavedGenerationPreview } from '@/hooks/useSavedGenerationPreview';
import { selectUmbraUiImagePreviewState } from '@/lib/umbraUiImagePreviewState';
import { resolveUmbraUiImageHandoffCheckpoint, selectUmbraUiImageCheckpoint } from '@/lib/umbraUiImageCheckpointSelection';
import {
  readImg2ImgReplacementIntents,
  writeImg2ImgReplacementIntents,
} from '@/lib/umbraImg2ImgReplacementIntents';

// Each mode gets its own boundary. A pending import must leave the other
// mounted modes (including queue processing and unsaved drafts) untouched.
const UmbraExtrasWorkspace = lazyWorkspace('extras', async () => ({
  default: (await import('@/components/umbra-ui/UmbraExtrasWorkspace')).UmbraExtrasWorkspace,
}));
const UmbraInpaintWorkspace = lazyWorkspace('inpaint', async () => ({
  default: (await import('@/components/umbra-ui/UmbraInpaintWorkspace')).UmbraInpaintWorkspace,
}));
const UmbraCanvasWorkspace = lazyWorkspace('canvas', async () => ({
  default: (await import('@/features/canvas/UmbraCanvasWorkspace')).UmbraCanvasWorkspace,
}));
const PowerPrompter = lazyWorkspace('power-prompter', async () => ({
  default: (await import('@/components/layout/PowerPrompter')).PowerPrompter,
}));

type UmbraGenerationMode = 'prompter' | 'queue' | 'image' | 'img2img' | 'inpaint' | 'canvas' | 'edit' | 'video' | 'extras' | 'comfyui';

const UMBRA_UI_ACTIVE_MODE_STORAGE_KEY = 'umbra-ui:active-mode';
const UMBRA_UI_GENERATION_MODES: UmbraGenerationMode[] = ['prompter', 'queue', 'image', 'img2img', 'inpaint', 'canvas', 'edit', 'video', 'extras', 'comfyui'];

function snapshotUmbraImageGenerationInfo(
  workflowName: string,
  options: UmbraImageQueueOptions,
): UmbraImageGenerationInfo {
  return {
    workflowName: String(workflowName || options.modelFamily || '').trim(),
    options: {
      ...options,
      promptSegments: options.promptSegments?.map((segment) => ({ ...segment })),
      workflowResources: { ...options.workflowResources },
      hiresFix: { ...options.hiresFix },
      detailerPipeline: options.detailerPipeline.map((stage) => ({ ...stage })),
      outputUpscale: { ...options.outputUpscale },
      tiledVae: { ...options.tiledVae },
      loras: options.loras.map((lora) => ({
        ...lora,
        trainedTags: [...lora.trainedTags],
        triggerWords: [...(lora.triggerWords || [])],
      })),
    },
  };
}

interface UmbraUiDeviceResume {
  imagePipeline?: ImagePipelineSettings;
  activeMode?: UmbraGenerationMode;
  txt2imgOutputFolder?: string;
  promptSegments?: UmbraUiPromptSegment[];
  activePromptSegmentId?: string;
  imageAgentModeEnabled?: boolean;
  imageAgentPrompt?: string;
  negativePrompt?: string;
  modelType?: PowerPrompterModelType;
  modelFamily?: string;
  checkpointName?: string;
  pipelineModelSelections?: UmbraUiPipelineModelSelections;
  workflowResourceValues?: Record<string, string>;
  loras?: UmbraUiLoraEntry[];
  clipSkip?: string;
  seed?: string;
  seedMode?: PowerPrompterSeedControlMode;
  seedIncrement?: PowerPrompterSeedIncrement;
  steps?: string;
  cfg?: string;
  width?: string;
  height?: string;
  imageAspectRatio?: UmbraImageAspectPresetId;
  imageBaseResolution?: number;
  batchSize?: number;
  img2imgVariant?: 'img2img' | 'ref2img';
  referenceSource?: UmbraImg2ImgSourceValue;
  img2imgSource?: UmbraImg2ImgSourceValue;
  img2imgDenoise?: number;
  replaceImg2ImgSourceOnComplete?: boolean;
  samplerName?: string;
  scheduler?: string;
  hiresEnabled?: boolean;
  hiresUpscaler?: string;
  hiresResizeMode?: 'scale' | 'dimensions';
  hiresScaleBy?: number;
  hiresTargetWidth?: string;
  hiresTargetHeight?: string;
  hiresSteps?: string;
  hiresDenoise?: number;
  hiresCfg?: string;
  hiresSamplerName?: string;
  hiresScheduler?: string;
  detailerPipeline?: PowerPrompterDetailerStage[];
  outputUpscale?: PowerPrompterOutputUpscaleControls;
  tiledVae?: PowerPrompterTiledVaeControls;
}

function normalizeUmbraGenerationMode(value: unknown): UmbraGenerationMode {
  return UMBRA_UI_GENERATION_MODES.includes(value as UmbraGenerationMode)
    ? value as UmbraGenerationMode
    : 'image';
}

function readPersistedUmbraGenerationMode(): UmbraGenerationMode {
  if (typeof window === 'undefined') return 'image';
  try {
    const stored = window.localStorage.getItem(UMBRA_UI_ACTIVE_MODE_STORAGE_KEY);
    return normalizeUmbraGenerationMode(stored);
  } catch {
    return 'image';
  }
}

function getUmbraUiPipelineModelSelectionKey(
  feature: 'txt2img' | 'img2img' | 'ref2img' | 'inpainting',
  modelFamily: string,
  modelType: PowerPrompterModelType,
): string {
  // TXT2IMG and IMG2IMG intentionally share a model selection. Inpaint uses
  // distinct compatible models, even when it has the same family label.
  const scope = feature === 'inpainting' ? 'inpaint' : feature === 'ref2img' ? 'reference' : 'image';
  const family = normalizeUmbraUiModelFamilyKey(modelFamily) || 'unknown';
  return `${scope}:${family}:${modelType}`;
}

const inputClass = 'w-full rounded-md border border-white/10 bg-black/35 px-2.5 py-2 text-xs text-zinc-100 outline-none transition-colors placeholder:text-zinc-600 focus:border-cyan-300/45';
const labelClass = 'text-[11px] font-black uppercase tracking-[0.12em] text-zinc-400';

const PRIMARY_MODEL_TYPE_OPTIONS: Array<{ value: PowerPrompterModelType; label: string }> = [
  { value: 'checkpoint', label: 'Checkpoint' },
  { value: 'diffusers', label: 'Diffusers' },
  { value: 'diffusion_model', label: 'Diffusion' },
  { value: 'unet', label: 'UNet' },
  { value: 'gguf', label: 'GGUF' },
];

function uniqueCatalogItems(...groups: Array<string[] | undefined>): string[] {
  return Array.from(new Set(groups
    .flatMap((group) => group || [])
    .map((entry) => String(entry || '').trim().replace(/\\/g, '/'))
    .filter(Boolean)));
}

function resolveCatalogMatch(value: string, catalog: string[]): string {
  const normalized = String(value || '').trim().replace(/\\/g, '/');
  if (!normalized) return '';
  const match = matchUmbraUiResourceCatalog(normalized, catalog);
  return match.status === 'available' ? match.match : '';
}

function resolveLoraCatalogMatch(value: string, catalog: string[]): string {
  const normalized = String(value || '').trim().replace(/\\/g, '/');
  if (!normalized) return '';
  const direct = resolveCatalogMatch(normalized, catalog);
  if (direct) return direct;

  const withoutModelExtension = (entry: string) => entry
    .toLowerCase()
    .replace(/\.(?:safetensors|ckpt|pt|pth|bin)$/i, '');
  const expected = withoutModelExtension(normalized);
  const matches = catalog
    .map((entry) => String(entry || '').trim().replace(/\\/g, '/'))
    .filter(Boolean)
    .filter((entry) => withoutModelExtension(entry) === expected);
  return matches.length === 1 ? matches[0] : normalized;
}

function getPrimaryModelItems(catalog: UmbraModelCatalog, modelType: PowerPrompterModelType): string[] {
  if (modelType === 'diffusers') return catalog.diffusersModels;
  if (modelType === 'diffusion_model') return catalog.diffusionModels;
  if (modelType === 'unet') return uniqueCatalogItems(catalog.unetModels, catalog.diffusionModels);
  if (modelType === 'gguf') return catalog.ggufModels;
  return catalog.checkpoints;
}

function getPrimaryModelPickerItems(
  catalog: UmbraModelCatalog,
  sources: PowerPrompterModelType[],
): UmbraModelPickerCatalogItem[] {
  return sources.flatMap((source) => (
    getPrimaryModelItems(catalog, source).map((path) => ({ path, source }))
  ));
}

function getWorkflowResourceItems(
  resource: UmbraWorkflowResourceSelector,
  catalog: UmbraModelCatalog,
): string[] {
  const declared = Array.isArray(resource.options) ? resource.options : [];
  if (resource.kind === 'checkpoint') return uniqueCatalogItems(declared, catalog.checkpoints);
  if (resource.kind === 'diffusers') return uniqueCatalogItems(declared, catalog.diffusersModels);
  if (resource.kind === 'diffusion_model') return uniqueCatalogItems(declared, catalog.diffusionModels);
  if (resource.kind === 'unet') return uniqueCatalogItems(declared, catalog.unetModels, catalog.diffusionModels);
  if (resource.kind === 'gguf') return uniqueCatalogItems(declared, catalog.ggufModels);
  if (resource.kind === 'vae') return uniqueCatalogItems(declared, catalog.vaes);
  if (resource.kind === 'text_encoder') return uniqueCatalogItems(declared, catalog.textEncoders);
  if (resource.kind === 'clip_vision') return uniqueCatalogItems(declared, catalog.clipVision);
  if (resource.kind === 'controlnet') return uniqueCatalogItems(declared, catalog.controlnets);
  if (resource.kind === 'model') return uniqueCatalogItems(declared, catalog.modelPatches);
  if (resource.kind === 'upscale_model') return uniqueCatalogItems(declared, catalog.upscaleModels);
  return uniqueCatalogItems(declared);
}

function getInstalledWorkflowResourceItems(
  resource: UmbraWorkflowResourceSelector,
  catalog: UmbraModelCatalog,
): string[] {
  if (resource.kind === 'checkpoint') return catalog.checkpoints;
  if (resource.kind === 'diffusers') return catalog.diffusersModels;
  if (resource.kind === 'diffusion_model') return catalog.diffusionModels;
  if (resource.kind === 'unet') return uniqueCatalogItems(catalog.unetModels, catalog.diffusionModels);
  if (resource.kind === 'gguf') return catalog.ggufModels;
  if (resource.kind === 'vae') return catalog.vaes;
  if (resource.kind === 'text_encoder') return catalog.textEncoders;
  if (resource.kind === 'clip_vision') return catalog.clipVision;
  if (resource.kind === 'controlnet') return catalog.controlnets;
  if (resource.kind === 'model') return catalog.modelPatches;
  if (resource.kind === 'upscale_model') return catalog.upscaleModels;
  return [];
}

function getUmbraUiLoraVisualMeta(info: UmbraModelPickerInfo | null): UmbraUiLoraVisualMeta {
  if (!info || !('loraName' in info) || !info.civitai || typeof info.civitai !== 'object') return {};
  const civitai = info.civitai as Record<string, unknown>;
  const model = civitai.model && typeof civitai.model === 'object'
    ? civitai.model as Record<string, unknown>
    : {};
  const imageRecords = [
    ...(Array.isArray(civitai.images) ? civitai.images : []),
    ...(Array.isArray(model.images) ? model.images : []),
  ];
  const thumbnailUrls = Array.from(new Set(imageRecords
    .map((image) => image && typeof image === 'object' ? String((image as Record<string, unknown>).url || '').trim() : '')
    .filter((url) => /^https?:\/\//i.test(url))))
    .slice(0, 4);
  const parseId = (value: unknown) => {
    const numeric = Number(value);
    return Number.isInteger(numeric) && numeric > 0 ? numeric : 0;
  };
  const modelId = parseId(civitai.modelId ?? model.id ?? info.metadata.modelId ?? info.metadata.civitaiModelId);
  const versionId = parseId(civitai.modelVersionId ?? civitai.id ?? info.metadata.modelVersionId ?? info.metadata.civitaiVersionId);
  const civitaiUrl = modelId > 0
    ? `https://civitai.com/models/${modelId}${versionId > 0 ? `?modelVersionId=${versionId}` : ''}`
    : '';
  return {
    ...(thumbnailUrls.length > 0 ? { thumbnailUrl: thumbnailUrls[0], thumbnailUrls } : {}),
    ...(civitaiUrl ? { civitaiUrl } : {}),
  };
}

interface PipelineControlsProps {
  queueSummary: UmbraQueueSummary;
  onQueueImage: (placement: UmbraQueuePlacement) => void;
  placement: UmbraQueuePlacement;
  onPlacementChange: (placement: UmbraQueuePlacement) => void;
  effectivePlacement: UmbraQueuePlacement;
  onSendControlsToPowerPrompter?: () => void;
  sendControlsDisabled?: boolean;
  sendControlsTitle?: string;
  isQueueing: boolean;
  queueDisabled: boolean;
  queueTitle: string;
  queueLabel?: string;
  showGenerateButton?: boolean;
  flushTop?: boolean;
}

function PipelineControls({
  queueSummary,
  onQueueImage,
  placement,
  onPlacementChange,
  effectivePlacement,
  onSendControlsToPowerPrompter,
  sendControlsDisabled = false,
  sendControlsTitle = 'Apply these TXT2IMG generation controls to the active PPCard file',
  isQueueing,
  queueDisabled,
  queueTitle,
  queueLabel = 'Generate Image',
  showGenerateButton = true,
  flushTop = false,
}: PipelineControlsProps) {
  return (
    <div className={cn(flushTop ? 'mt-0' : 'mt-4 border-t border-white/10 pt-3')}>
      <div className="mb-3 flex items-center gap-2">
        <ListPlus size={13} className="text-emerald-300" />
        <h2 className="text-xs font-black uppercase tracking-[0.14em] text-zinc-200">Queue</h2>
      </div>

      <div className="mb-3 border border-cyan-300/20 bg-cyan-500/[0.045] p-2.5">
        <div className="flex items-center gap-2">
          <Radio size={12} className={queueSummary.running > 0 ? 'text-cyan-300' : 'text-zinc-600'} />
          <span className="text-[10px] font-black uppercase tracking-[0.12em] text-zinc-200">Batch Queue</span>
          <span className="ml-auto font-mono text-[10px] text-zinc-400">{queueSummary.remaining} remaining</span>
        </div>
        <div className="mt-2 grid grid-cols-3 gap-1.5 text-center">
          <div className="border border-white/10 bg-black/20 px-1 py-1.5">
            <div className="font-mono text-[11px] text-zinc-200">{queueSummary.groups}</div>
            <div className="text-[9px] font-black uppercase tracking-[0.1em] text-zinc-500">Groups</div>
          </div>
          <div className="border border-white/10 bg-black/20 px-1 py-1.5">
            <div className="font-mono text-[11px] text-cyan-200">{queueSummary.running}</div>
            <div className="text-[9px] font-black uppercase tracking-[0.1em] text-zinc-500">Running</div>
          </div>
          <div className="border border-white/10 bg-black/20 px-1 py-1.5">
            <div className="font-mono text-[11px] text-emerald-200">{queueSummary.completed}</div>
            <div className="text-[9px] font-black uppercase tracking-[0.1em] text-zinc-500">Done</div>
          </div>
        </div>
        <div className="mt-2 h-1 overflow-hidden bg-white/10">
          <div className="h-full bg-emerald-400 transition-[width] duration-200" style={{ width: `${queueSummary.progress * 100}%` }} />
        </div>
      </div>

      <div className="space-y-2">
        <UmbraQueuePlacementControls
          queueSummary={queueSummary}
          value={placement}
          onChange={onPlacementChange}
          subject="image"
        />
        {showGenerateButton ? (
          <button
            type="button"
            onClick={() => onQueueImage(effectivePlacement)}
            disabled={queueDisabled}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-md border border-emerald-300/30 bg-emerald-500/[0.1] text-[11px] font-black uppercase tracking-[0.13em] text-emerald-100 transition-colors hover:bg-emerald-500/[0.16] disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/[0.03] disabled:text-zinc-600"
            title={queueTitle}
          >
            {isQueueing ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
            {queueLabel}
          </button>
        ) : null}
        {onSendControlsToPowerPrompter ? (
          <button
            type="button"
            onClick={onSendControlsToPowerPrompter}
            disabled={sendControlsDisabled}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md border border-cyan-300/25 bg-cyan-500/[0.07] text-[10px] font-black uppercase tracking-[0.12em] text-cyan-100 transition-colors hover:border-cyan-200/45 hover:bg-cyan-500/[0.12] disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/[0.025] disabled:text-zinc-600"
            title={sendControlsTitle}
          >
            <SlidersHorizontal size={13} />
            Send Controls to Power Prompter
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function UmbraUIWorkspace({ renderComfyWorkspace }: { renderComfyWorkspace: (active: boolean) => React.ReactNode }) {
  const { language, t } = useI18n();
  const workspaceRootRef = React.useRef<HTMLDivElement>(null);
  const [tabletPanels, toggleTabletPanel] = React.useReducer(reduceTabletPanels, INITIAL_TABLET_PANELS);
  const lastCatalogTargetRef = React.useRef<HTMLTextAreaElement | null>(null);
  const lastCatalogSelectionRef = React.useRef<{ target: HTMLTextAreaElement; start: number; end: number } | null>(null);
  const catalogSettingsRef = React.useRef<Record<string, unknown>>({});
  const activeWorkspace = useStore((state) => state.activeWorkspace);
  const appSidebarCollapsed = useStore((state) => state.ui.isAppBarCollapsed);
  const comfyConnected = useStore((state) => state.connections.comfyui === 'connected');
  const videoRoutePolicy = useStore((state) => normalizeVideoRoutePolicy(state.appSettings['video.routePolicy']));
  const setActiveWorkspace = useStore((state) => state.setActiveWorkspace);
  const showToast = useStore((state) => state.showToast);
  const [img2imgOutputFolder, setImg2imgOutputFolder] = usePinnedOutputFolder('img2img');
  const pinnedFolderSetting = useStore((state) => state.appSettings['library.pinnedFolders']);
  const [remoteMode, setRemoteMode] = React.useState(() => (
    typeof document === 'undefined' ? 'desktop' : document.documentElement.dataset.umbraRemoteMode || 'desktop'
  ));
  const {
    connected: queueConnected,
    workflows,
    modelCatalog,
    videoModelCatalog,
    refreshModelCatalog,
    loraCatalog,
    loraCatalogLoading,
    refreshLoraCatalog,
    requestLoraInfo,
    requestModelInfo,
    inheritedGeneration,
    queueSummary,
    queueActivities,
    videoJobs,
    videoJobsLoading,
    videoJobsError,
    refreshVideoJobs,
    clearVideoJobs,
    generationPreview,
    imagePreviewPrompt,
    displayedImage,
    recentSavedImages,
    skipActiveUmbraJob,
    stopAllUmbraJobs,
    queueImage,
    queueVideo,
    queueOfficialVideo,
  } = useUmbraPowerPrompterBridge(comfyConnected, true);
  useUmbraQueueNotificationAudio(queueActivities);
  const imageQueuePlacement = useUmbraQueuePlacement(queueSummary);
  const [queueControlBusy, setQueueControlBusy] = React.useState<'skip' | 'stop' | ''>('');
  const [initialDeviceResume] = React.useState(() => readDeviceUiResume<UmbraUiDeviceResume>('umbra-ui'));
  const pinnedOutputFolders = React.useMemo(() => {
    const seen = new Set<string>();
    return (Array.isArray(pinnedFolderSetting) ? pinnedFolderSetting : [])
      .map(normalizeUmbraUiPinnedFolder)
      .filter((folder) => {
        const key = folder.toLowerCase();
        if (!folder || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }, [pinnedFolderSetting]);
  const [txt2imgOutputFolder, setTxt2imgOutputFolder] = React.useState(
    normalizeUmbraUiPinnedFolder(initialDeviceResume?.txt2imgOutputFolder),
  );
  const activeTxt2imgOutputFolder = React.useMemo(() => {
    const selectedKey = txt2imgOutputFolder.toLowerCase();
    return pinnedOutputFolders.find((folder) => folder.toLowerCase() === selectedKey) || txt2imgOutputFolder;
  }, [pinnedOutputFolders, txt2imgOutputFolder]);
  const canvasEnabled = remoteMode !== 'phone'; // Precision Canvas editing requires a desktop or tablet viewport.
  const [activeMode, setActiveMode] = React.useState<UmbraGenerationMode>(() => (
    initialDeviceResume?.activeMode
      ? normalizeUmbraGenerationMode(initialDeviceResume.activeMode)
      : readPersistedUmbraGenerationMode()
  ));
  const modeNavigationRef = React.useRef<HTMLDivElement>(null);
  const [mountedModes, setMountedModes] = React.useState<Set<UmbraGenerationMode>>(
    () => new Set([activeMode]),
  );
  const previousShellWorkspaceRef = React.useRef<typeof activeWorkspace | null>(null);
  const shellModeSyncPendingRef = React.useRef<'prompter' | 'comfyui' | null>(null);
  const activeModeRef = React.useRef(activeMode);
  activeModeRef.current = activeMode;
  const openQueueManager = React.useCallback(() => setActiveMode('queue'), []);
  const openPrompter = React.useCallback(() => setActiveMode('prompter'), []);
  const prompterSurfaceActive = activeMode === 'prompter' || activeMode === 'queue';

  React.useEffect(() => {
    const previousWorkspace = previousShellWorkspaceRef.current;
    previousShellWorkspaceRef.current = activeWorkspace;
    if (previousWorkspace === activeWorkspace) return;
    const requestedMode = activeWorkspace === 'powerprompter' ? 'prompter' : activeWorkspace === 'comfyui' ? 'comfyui' : null;
    if (requestedMode && activeModeRef.current !== requestedMode) {
      shellModeSyncPendingRef.current = requestedMode;
      setActiveMode(requestedMode);
    }
  }, [activeWorkspace]);

  React.useEffect(() => {
    if (shellModeSyncPendingRef.current) {
      if (activeMode !== shellModeSyncPendingRef.current) return;
      shellModeSyncPendingRef.current = null;
      return;
    }
    const targetWorkspace = activeMode === 'prompter' ? 'powerprompter' : activeMode === 'comfyui' ? 'comfyui' : 'umbraui';
    const currentWorkspace = useStore.getState().activeWorkspace;
    if (currentWorkspace !== 'umbraui' && currentWorkspace !== 'powerprompter' && currentWorkspace !== 'comfyui') return;
    if (currentWorkspace === targetWorkspace) return;
    setActiveWorkspace(targetWorkspace);
    // A shell update received from another tab must not publish this tab's
    // stale inner mode back to the shared session. Only a mode change owns it.
  }, [activeMode, setActiveWorkspace]);

  React.useEffect(() => {
    const root = document.documentElement;
    const syncRemoteMode = () => setRemoteMode(root.dataset.umbraRemoteMode || 'desktop');
    syncRemoteMode();
    const observer = new MutationObserver(syncRemoteMode);
    observer.observe(root, { attributes: true, attributeFilter: ['data-umbra-remote-mode'] });
    return () => observer.disconnect();
  }, []);

  React.useLayoutEffect(() => {
    const navigation = modeNavigationRef.current;
    const activeButton = navigation?.querySelector<HTMLElement>(`[data-umbra-ui-mode="${activeMode}"]`);
    if (!navigation || !activeButton) return;
    const frame = window.requestAnimationFrame(() => {
      const navigationRect = navigation.getBoundingClientRect();
      const buttonRect = activeButton.getBoundingClientRect();
      if (buttonRect.left < navigationRect.left) {
        navigation.scrollLeft -= navigationRect.left - buttonRect.left;
      } else if (buttonRect.right > navigationRect.right) {
        navigation.scrollLeft += buttonRect.right - navigationRect.right;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeMode, canvasEnabled, remoteMode]);
  const [promptSegments, setPromptSegments] = React.useState<UmbraUiPromptSegment[]>(() => migrateLegacyUmbraUiAgentPrompt(
    Array.isArray(initialDeviceResume?.promptSegments) && initialDeviceResume.promptSegments.length > 0
      ? initialDeviceResume.promptSegments
      : [createUmbraUiPromptSegment()],
    initialDeviceResume?.imageAgentModeEnabled === true,
    initialDeviceResume?.imageAgentPrompt || '',
  ));
  const [activePromptSegmentId, setActivePromptSegmentId] = React.useState(initialDeviceResume?.activePromptSegmentId || '');
  const [promptHistory, setPromptHistory] = React.useState<UmbraUiPromptHistoryEntry[]>([]);
  const promptHistoryLoadedRef = React.useRef(false);
  const promptHistoryPendingEditsRef = React.useRef({ cleared: false, removed: new Set<string>() });
  const promptHistoryDirtyRef = React.useRef(false);
  const promptHistoryRevisionRef = React.useRef(0);
  const promptHistoryWriteQueueRef = React.useRef<Promise<void>>(Promise.resolve());
  const activeImagePromptSegments = promptSegments;
  const [negativePrompt, setNegativePrompt] = React.useState(initialDeviceResume?.negativePrompt || '');
  const [catalogEnabledCSVs, setCatalogEnabledCSVs] = React.useState<string[]>([]);
  const [canvasCatalogTriggerContainer, setCanvasCatalogTriggerContainer] = React.useState<HTMLDivElement | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    void fetch('/api/powerprompter/settings', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load tag catalog settings.');
        return response.json() as Promise<Record<string, unknown>>;
      })
      .then((settings) => {
        if (cancelled) return;
        catalogSettingsRef.current = settings;
        setCatalogEnabledCSVs(Array.isArray(settings.enabledCSVs)
          ? settings.enabledCSVs.map((entry) => String(entry || '').trim()).filter(Boolean)
          : []);
      })
      .catch((error) => {
        if (!cancelled) console.error('Failed to load Umbra tag catalog settings', error);
      });
    return () => { cancelled = true; };
  }, []);

  React.useEffect(() => {
    lastCatalogTargetRef.current = null;
  }, [activeMode]);

  const handleCatalogFocusCapture = React.useCallback((event: React.FocusEvent<HTMLDivElement>) => {
    const target = event.target;
    if (target instanceof HTMLTextAreaElement && !target.closest('[data-umbra-tag-catalog-drawer]')) {
      lastCatalogTargetRef.current = target;
      lastCatalogSelectionRef.current = {
        target,
        start: target.selectionStart ?? target.value.length,
        end: target.selectionEnd ?? target.selectionStart ?? target.value.length,
      };
    }
  }, []);

  const handleToggleCatalogCSV = React.useCallback(async (name: string) => {
    const sourceName = String(name || '').trim();
    if (!sourceName) return;
    const legacyName = sourceName.includes(':') ? sourceName.slice(sourceName.indexOf(':') + 1).trim() : sourceName;
    const aliases = new Set([sourceName, legacyName].filter(Boolean));
    const nextEnabled = catalogEnabledCSVs.some((entry) => aliases.has(entry))
      ? catalogEnabledCSVs.filter((entry) => !aliases.has(entry))
      : [...catalogEnabledCSVs.filter((entry) => entry !== legacyName), sourceName];
    const nextSettings = { ...catalogSettingsRef.current, enabledCSVs: nextEnabled, editorMode: 'cards' };
    setCatalogEnabledCSVs(nextEnabled);
    catalogSettingsRef.current = nextSettings;
    try {
      const response = await fetch('/api/powerprompter/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changes: { enabledCSVs: nextEnabled, editorMode: 'cards' } }),
      });
      if (!response.ok) throw new Error('Could not save tag catalog sources.');
      const payload = await response.json() as { settings?: Record<string, unknown> };
      if (!payload?.settings) throw new Error('The settings response was incomplete.');
      catalogSettingsRef.current = payload.settings;
      setCatalogEnabledCSVs(Array.isArray(payload.settings.enabledCSVs) ? payload.settings.enabledCSVs.map(String) : nextEnabled);
      try {
        const channel = new BroadcastChannel('umbra-powerprompter-settings-sync');
        channel.postMessage({ settings: payload.settings });
        channel.close();
      } catch {
        // BroadcastChannel may be unavailable in an embedded browser.
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not save tag catalog sources.', 'error');
    }
  }, [catalogEnabledCSVs, showToast]);

  const handleCatalogInsert = React.useCallback((
    text: string,
    options: { preserveExistingText?: boolean; appendComma?: boolean } = {},
  ) => {
    const cleanText = String(text || '').trim();
    if (!cleanText) return;
    const root = workspaceRootRef.current;
    let target = lastCatalogTargetRef.current;
    if (!target?.isConnected || target.disabled || target.getClientRects().length === 0) {
      target = root
        ? Array.from(root.querySelectorAll<HTMLTextAreaElement>('textarea'))
          .find((entry) => !entry.disabled && entry.getClientRects().length > 0 && !entry.closest('[data-umbra-tag-catalog-drawer]')) || null
        : null;
    }
    if (target) {
      const current = target.value;
      const savedSelection = lastCatalogSelectionRef.current?.target === target ? lastCatalogSelectionRef.current : null;
      const selectionStart = savedSelection?.start ?? current.length;
      const selectionEnd = savedSelection?.end ?? selectionStart;
      const insertion = insertCatalogTagsAtCursor(current, cleanText, selectionStart, selectionEnd, options.appendComma !== false);
      if (!insertion) return;
      const nextValue = insertion.nextValue;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(target, nextValue);
      target.dispatchEvent(new Event('input', { bubbles: true }));
      const caret = insertion.selectionStart;
      lastCatalogSelectionRef.current = { target, start: caret, end: caret };
      window.requestAnimationFrame(() => {
        target?.focus({ preventScroll: true });
        target?.setSelectionRange(caret, caret);
      });
      return;
    }
    if (activeMode === 'image' || activeMode === 'img2img' || activeMode === 'inpaint') {
      setPromptSegments((current) => {
        const targetId = current.some((segment) => segment.id === activePromptSegmentId)
          ? activePromptSegmentId
          : current[0]?.id;
        return current.map((segment) => segment.id === targetId ? {
          ...segment,
          text: insertCatalogTagsAtCursor(segment.text, cleanText, segment.text.length, segment.text.length, options.appendComma !== false)?.nextValue ?? segment.text,
        } : segment);
      });
      return;
    }
    showToast('Select a prompt field, then insert the catalog tags.', 'error');
  }, [activeMode, activePromptSegmentId, showToast]);
  const [modelType, setModelType] = React.useState<PowerPrompterModelType>(initialDeviceResume?.modelType || 'checkpoint');
  const [modelFamily, setModelFamily] = React.useState(() => {
    if (initialDeviceResume?.modelFamily) return initialDeviceResume.modelFamily;
    if (typeof window === 'undefined') return 'Anima';
    try { return window.localStorage.getItem('umbra-ui:model-pipeline') || 'Anima'; } catch { return 'Anima'; }
  });
  const [checkpointName, setCheckpointName] = React.useState(initialDeviceResume?.checkpointName || 'anima_baseV10.safetensors');
  const [pipelineModelSelections, setPipelineModelSelections] = React.useState<UmbraUiPipelineModelSelections>(
    initialDeviceResume?.pipelineModelSelections || {},
  );
  const [workflowResourceValues, setWorkflowResourceValues] = React.useState<Record<string, string>>(
    initialDeviceResume?.workflowResourceValues || {},
  );
  const [loras, setLoras] = React.useState<UmbraUiLoraEntry[]>(
    Array.isArray(initialDeviceResume?.loras) ? initialDeviceResume.loras : [],
  );
  const activeLoraFamilyKey = React.useMemo(
    () => normalizeUmbraUiModelFamilyKey(modelFamily),
    [modelFamily],
  );
  const activeLoras = React.useMemo(
    () => getUmbraUiLorasForFamily(loras, activeLoraFamilyKey),
    [activeLoraFamilyKey, loras],
  );
  const replaceActiveLoras = React.useCallback((nextLoras: UmbraUiLoraEntry[], targetFamily = modelFamily) => {
    const targetFamilyKey = normalizeUmbraUiModelFamilyKey(targetFamily);
    setLoras((current) => replaceUmbraUiLorasForFamily(current, targetFamilyKey, nextLoras));
  }, [modelFamily]);
  const [modelPickerKind, setModelPickerKind] = React.useState<UmbraModelPickerKind | null>(null);
  const [resourcePickerId, setResourcePickerId] = React.useState<string | null>(null);
  const [clipSkip, setClipSkip] = React.useState(initialDeviceResume?.clipSkip || '1');
  const [seed, setSeed] = React.useState(initialDeviceResume?.seed || '0');
  const [seedMode, setSeedMode] = React.useState<PowerPrompterSeedControlMode>(initialDeviceResume?.seedMode || 'fixed');
  const [seedIncrement, setSeedIncrement] = React.useState<PowerPrompterSeedIncrement>(initialDeviceResume?.seedIncrement || 1);
  const [steps, setSteps] = React.useState(initialDeviceResume?.steps || '35');
  const [imagePipeline, setImagePipeline] = React.useState(() => normalizeImagePipelineSettings(initialDeviceResume?.imagePipeline));
  const [cfg, setCfg] = React.useState(initialDeviceResume?.cfg || '4');
  const [width, setWidth] = React.useState(initialDeviceResume?.width || '896');
  const [height, setHeight] = React.useState(initialDeviceResume?.height || '1152');
  const mossJsonEnabled = normalizeUmbraUiModelFamilyKey(modelFamily) === 'mossimage' && promptSegments.some(segment => segment.moss?.enabled);
  const prompt = React.useMemo(() => mossJsonEnabled
    ? compileMossPromptFields(promptSegments)
    : compileUmbraUiPromptSegments(promptSegments), [mossJsonEnabled, promptSegments]);
  const workflowImagePrompt = prompt;
  const [imageAspectRatio, setImageAspectRatio] = React.useState<UmbraImageAspectPresetId>(() => (
    initialDeviceResume?.imageAspectRatio
      || inferUmbraImageAspectRatio(Number(initialDeviceResume?.width || 896), Number(initialDeviceResume?.height || 1152))
  ));
  const [imageBaseResolution, setImageBaseResolution] = React.useState(
    initialDeviceResume?.imageBaseResolution
      || inferUmbraImageBaseResolution(Number(initialDeviceResume?.width || 896), Number(initialDeviceResume?.height || 1152)),
  );
  const [batchSize, setBatchSize] = React.useState(
    Math.max(1, Math.min(64, Math.round(initialDeviceResume?.batchSize || 1))),
  );
  const [standardImg2imgSource, setStandardImg2imgSource] = React.useState<UmbraImg2ImgSourceValue>(() => restoreUmbraImg2ImgSource({
    path: '',
    originalPath: '',
    name: '',
    imageUrl: '',
    width: 0,
    height: 0,
    ...(initialDeviceResume?.img2imgSource || {}),
  }));
  const [img2imgVariant, setImg2imgVariant] = React.useState<'img2img' | 'ref2img'>(initialDeviceResume?.img2imgVariant === 'ref2img' ? 'ref2img' : 'img2img');
  const [referenceSource, setReferenceSource] = React.useState<UmbraImg2ImgSourceValue>(() => restoreUmbraImg2ImgSource({
    path: '', originalPath: '', name: '', imageUrl: '', width: 0, height: 0, ...(initialDeviceResume?.referenceSource || {}),
  }));
  const referenceMode = activeMode === 'img2img' && img2imgVariant === 'ref2img';
  const activeImageDraftKey = resolveImageWorkspaceDraftKey(activeMode, img2imgVariant);
  const activeImageDraftKeyRef = React.useRef(activeImageDraftKey);
  activeImageDraftKeyRef.current = activeImageDraftKey;
  const img2imgSource = img2imgVariant === 'ref2img' ? referenceSource : standardImg2imgSource;
  const setImg2imgSource = img2imgVariant === 'ref2img' ? setReferenceSource : setStandardImg2imgSource;
  const [img2imgDenoise, setImg2imgDenoise] = React.useState(initialDeviceResume?.img2imgDenoise ?? 0.3);
  const [replaceImg2ImgSourceOnComplete, setReplaceImg2ImgSourceOnComplete] = React.useState(
    initialDeviceResume?.replaceImg2ImgSourceOnComplete === true,
  );
  const [samplerName, setSamplerName] = React.useState(initialDeviceResume?.samplerName || 'er_sde');
  const [scheduler, setScheduler] = React.useState(initialDeviceResume?.scheduler || 'simple');
  const [hiresEnabled, setHiresEnabled] = React.useState(initialDeviceResume?.hiresEnabled === true);
  const [hiresUpscaler, setHiresUpscaler] = React.useState(initialDeviceResume?.hiresUpscaler || 'Latent');
  const [hiresResizeMode, setHiresResizeMode] = React.useState<'scale' | 'dimensions'>(
    initialDeviceResume?.hiresResizeMode === 'dimensions' ? 'dimensions' : 'scale',
  );
  const [hiresScaleBy, setHiresScaleBy] = React.useState(initialDeviceResume?.hiresScaleBy ?? 2);
  const [hiresTargetWidth, setHiresTargetWidth] = React.useState(initialDeviceResume?.hiresTargetWidth || '0');
  const [hiresTargetHeight, setHiresTargetHeight] = React.useState(initialDeviceResume?.hiresTargetHeight || '0');
  const [hiresSteps, setHiresSteps] = React.useState(initialDeviceResume?.hiresSteps || '0');
  const [hiresDenoise, setHiresDenoise] = React.useState(initialDeviceResume?.hiresDenoise ?? 0.35);
  const [hiresCfg, setHiresCfg] = React.useState(initialDeviceResume?.hiresCfg || '0');
  const [hiresSamplerName, setHiresSamplerName] = React.useState(initialDeviceResume?.hiresSamplerName || 'use_same');
  const [hiresScheduler, setHiresScheduler] = React.useState(initialDeviceResume?.hiresScheduler || 'use_same');
  const [detailerPipeline, setDetailerPipeline] = React.useState<PowerPrompterDetailerStage[]>(
    () => Array.isArray(initialDeviceResume?.detailerPipeline)
      ? initialDeviceResume.detailerPipeline.map((stage) => ({ ...stage }))
      : DEFAULT_POWER_PROMPTER_DETAILER_PIPELINE.map((stage) => ({ ...stage })),
  );
  const [outputUpscale, setOutputUpscale] = React.useState<PowerPrompterOutputUpscaleControls>({
    enabled: false,
    modelName: 'RealESRGAN_x4plus.safetensors',
    maxDimension: 3840,
    ...(initialDeviceResume?.outputUpscale || {}),
  });
  const [tiledVae, setTiledVae] = React.useState<PowerPrompterTiledVaeControls>({
    enabled: false,
    tileSize: 512,
    overlap: 64,
    ...(initialDeviceResume?.tiledVae || {}),
  });
  const [isQueueing, setIsQueueing] = React.useState(false);
  const imageQueueInFlightRef = React.useRef(false);
  const [imageGenerationInfoOpen, setImageGenerationInfoOpen] = React.useState(false);
  const [queuedImageGenerationInfo, setQueuedImageGenerationInfo] = React.useState<Record<string, UmbraImageGenerationInfo>>({});
  const [lastImageGenerationInfo, setLastImageGenerationInfo] = React.useState<UmbraImageGenerationInfo | null>(null);
  const [videoProjectView, setVideoProjectView] = React.useState(false);
  const [videoPreviewJobId, setVideoPreviewJobId] = React.useState<string | null>(null);
  const [videoPreviewRevision, setVideoPreviewRevision] = React.useState(0);
  const videoPreviewJob = videoJobs.find((job) => job.id === videoPreviewJobId)
    || videoJobs.find((job) => job.outputs.length > 0) || videoJobs[0];
  const [videoEditorDraft, setVideoEditorDraft] = React.useState<UmbraVideoEditorDraft | null>(null);
  const inheritedControlsAppliedRef = React.useRef(false);
  const attemptedLoraInfoRef = React.useRef(new Set<string>());
  const mediaHandoffAppliedAtRef = React.useRef(0);
  const pendingMediaHandoffRef = React.useRef<UmbraUiMediaHandoff | null>(null);
  const pendingPowerPrompterHandoffRef = React.useRef<UmbraUiPowerPrompterHandoff | null>(null);
  const [canvasMediaHandoff, setCanvasMediaHandoff] = React.useState<UmbraUiMediaHandoff | null>(null);
  const clearCanvasMediaHandoff = React.useCallback((handoff: UmbraUiMediaHandoff) => {
    clearPendingUmbraUiMediaHandoff(handoff);
    setCanvasMediaHandoff((current) => isSameUmbraCanvasImportHandoff(current, handoff) ? null : current);
  }, []);
  const [initialImg2ImgReplacementIntents] = React.useState(readImg2ImgReplacementIntents);
  const img2imgSourceReplacementRequestsRef = React.useRef(initialImg2ImgReplacementIntents);
  const img2imgReplacementReceiptWarningIdsRef = React.useRef(new Set<string>());
  const [img2imgReplacementIntentRevision, setImg2imgReplacementIntentRevision] = React.useState(0);
  React.useEffect(() => {
    writeImg2ImgReplacementIntents(img2imgSourceReplacementRequestsRef.current);
  }, []);
  const appliedImagePipelineDefaultsRef = React.useRef('');
  const appliedImageCheckpointScopeRef = React.useRef('');
  const imagePipelineDefaultsInitializedRef = React.useRef(
    hasUmbraUiImageControls(initialDeviceResume),
  );
  const [imageControlsHydrated, setImageControlsHydrated] = React.useState(false);
  const imageControlsSaveEnabledRef = React.useRef(false);
  const imageControlsPreserveHydratedBaselineRef = React.useRef(
    hasUmbraUiImageControls(initialDeviceResume),
  );
  const imageControlsBaselineExistsRef = React.useRef(
    hasUmbraUiImageControls(initialDeviceResume),
  );
  const imageControlsPersistedFingerprintRef = React.useRef('');
  const imageControlsWriteQueueRef = React.useRef<Promise<void>>(Promise.resolve());
  const [initialWorkspaceDrafts] = React.useState(() => normalizeImageWorkspaceDrafts(readDeviceUiResume('umbra-ui-workspace-drafts')));
  const workspaceDraftsRef = React.useRef(initialWorkspaceDrafts);

  const syncImageDimensions = React.useCallback((nextWidth: number, nextHeight: number) => {
    if (!Number.isFinite(nextWidth) || !Number.isFinite(nextHeight) || nextWidth <= 0 || nextHeight <= 0) return;
    setWidth(String(Math.round(nextWidth)));
    setHeight(String(Math.round(nextHeight)));
    setImageAspectRatio(inferUmbraImageAspectRatio(nextWidth, nextHeight));
    setImageBaseResolution(inferUmbraImageBaseResolution(nextWidth, nextHeight));
  }, []);

  const applyPersistedImageControls = React.useCallback((snapshot: UmbraUiImageControlsSnapshot) => {
    const { generation } = snapshot;
    // Do not let a newly packaged pipeline default replace a saved baseline.
    imageControlsPreserveHydratedBaselineRef.current = true;
    imageControlsBaselineExistsRef.current = true;
    imagePipelineDefaultsInitializedRef.current = true;
    appliedImagePipelineDefaultsRef.current = '';
    if (snapshot.modelFamily) setModelFamily(snapshot.modelFamily);
    setModelType(generation.modelType);
    setCheckpointName(generation.checkpointName);
    setPipelineModelSelections({ ...snapshot.pipelineModelSelections });
    setWorkflowResourceValues({ ...snapshot.workflowResourceValues });
    setLoras(snapshot.loras.map((lora) => ({
      ...lora,
      trainedTags: [...lora.trainedTags],
      triggerWords: [...(lora.triggerWords || [])],
    })));
    setNegativePrompt(generation.negativePrompt);
    setSeed(String(generation.seed));
    setSeedMode(generation.seedMode);
    setSeedIncrement(generation.seedIncrement);
    setSteps(String(generation.steps));
    setImagePipeline(normalizeImagePipelineSettings(generation.imagePipeline));
    setCfg(String(generation.cfg));
    setClipSkip(String(generation.clipSkip));
    syncImageDimensions(generation.width, generation.height);
    setImageAspectRatio(snapshot.imageAspectRatio);
    setImageBaseResolution(snapshot.imageBaseResolution);
    setBatchSize(generation.batchSize);
    setImg2imgDenoise(generation.img2imgDenoise);
    setSamplerName(generation.samplerName);
    setScheduler(generation.scheduler);
    setHiresEnabled(generation.hiresFix.enabled);
    setHiresUpscaler(generation.hiresFix.upscaler);
    setHiresResizeMode(generation.hiresFix.resizeMode);
    setHiresScaleBy(generation.hiresFix.scaleBy);
    setHiresTargetWidth(String(generation.hiresFix.targetWidth));
    setHiresTargetHeight(String(generation.hiresFix.targetHeight));
    setHiresSteps(String(generation.hiresFix.steps));
    setHiresDenoise(generation.hiresFix.denoise);
    setHiresCfg(String(generation.hiresFix.cfg));
    setHiresSamplerName(generation.hiresFix.samplerName);
    setHiresScheduler(generation.hiresFix.scheduler);
    setDetailerPipeline(generation.detailerPipeline.map((stage) => ({ ...stage })));
    setOutputUpscale({ ...generation.outputUpscale });
    setTiledVae({ ...generation.tiledVae });
  }, [syncImageDimensions]);

  const handleDetailerPipelineChange = React.useCallback((stages: PowerPrompterDetailerStage[]) => {
    setDetailerPipeline(stages.map((stage) => ({ ...stage })));
  }, []);

  const restoreWorkspaceDraft = React.useCallback((draft: ImageWorkspaceDraft) => {
    applyPersistedImageControls(draft.controls);
    setPromptSegments(structuredClone(draft.promptSegments));
    setActivePromptSegmentId(draft.activePromptSegmentId);
  }, [applyPersistedImageControls]);

  React.useEffect(() => {
    let canceled = false;
    imageControlsSaveEnabledRef.current = false;
    void readUserConfigStrict<unknown>('umbra-ui-image-controls', null)
      .then((storedValue) => {
        if (canceled) return;
        const snapshot = normalizeUmbraUiImageControlsSnapshot(storedValue);
        if (storedValue !== null && !snapshot) throw new Error('Invalid saved image controls');
        if (snapshot) {
          imageControlsPersistedFingerprintRef.current = getUmbraUiImageControlsFingerprint(snapshot);
          applyPersistedImageControls(snapshot);
        }
        const mode = activeImageDraftKeyRef.current;
        const draft = isImageWorkspace(mode) ? workspaceDraftsRef.current[mode] : undefined;
        if (draft) restoreWorkspaceDraft(draft);
        imageControlsSaveEnabledRef.current = true;
        setImageControlsHydrated(true);
      })
      .catch((error) => {
        console.warn('[Umbra UI] Failed to restore saved image controls:', error);
        if (!canceled) {
          setImageControlsHydrated(true);
          showToast('Saved image controls could not be loaded. Changes will not be saved; reload Umbra to retry.', 'error');
        }
      });
    return () => {
      canceled = true;
    };
  }, [applyPersistedImageControls, restoreWorkspaceDraft, showToast]);

  React.useEffect(() => {
    setMountedModes((current) => {
      if (current.has(activeMode)) return current;
      const next = new Set(current);
      next.add(activeMode);
      return next;
    });
    try { window.localStorage.setItem(UMBRA_UI_ACTIVE_MODE_STORAGE_KEY, activeMode); } catch { /* best effort */ }
  }, [activeMode]);

  React.useEffect(() => {
    const prepareNativeVideo = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.background !== true || (detail.officialWorkflowId !== 'h3-26' && detail.officialWorkflowId !== 'h3-vsa' && detail.officialWorkflowId !== 'ltx23-50')) return;
      setMountedModes(current => current.has('comfyui') ? current : new Set([...current, 'comfyui']));
    };
    window.addEventListener('umbra:comfyui-load-workflow', prepareNativeVideo);
    return () => window.removeEventListener('umbra:comfyui-load-workflow', prepareNativeVideo);
  }, []);

  React.useEffect(() => {
    const controller = new AbortController();
    void readUserConfigWithRetry<unknown>('umbra-ui-prompt-history', [], controller.signal,
      (error) => console.warn('[Umbra UI] Retrying prompt history load:', error))
      .then((storedHistory) => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(storedHistory)) throw new Error('Invalid saved prompt history');
        const pending = promptHistoryPendingEditsRef.current;
        const restored = pending.cleared ? [] : normalizeUmbraUiPromptHistory(storedHistory)
          .filter((entry) => !pending.removed.has(entry.id));
        promptHistoryLoadedRef.current = true;
        setPromptHistory((current) => mergeUmbraUiPromptHistories(
          restored,
          current,
        ));
      })
      .catch((error) => {
        if (!controller.signal.aborted) console.warn('[Umbra UI] Failed to restore prompt history:', error);
      });
    return () => {
      controller.abort();
    };
  }, []);

  React.useEffect(() => {
    if (!promptHistoryLoadedRef.current || !promptHistoryDirtyRef.current) return;
    const revision = promptHistoryRevisionRef.current;
    promptHistoryWriteQueueRef.current = promptHistoryWriteQueueRef.current
      .catch(() => undefined)
      .then(() => writeUserConfig('umbra-ui-prompt-history', promptHistory))
      .then(() => {
        if (promptHistoryRevisionRef.current === revision) {
          promptHistoryDirtyRef.current = false;
        }
      })
      .catch((error) => {
        console.warn('[Umbra UI] Failed to persist prompt history:', error);
      });
  }, [promptHistory]);

  const lastDeviceResumeModeRef = React.useRef(activeImageDraftKey);
  React.useEffect(() => {
    const save = () => {
      writeDeviceUiResume<UmbraUiDeviceResume>('umbra-ui', {
        activeMode,
        txt2imgOutputFolder,
        promptSegments,
        activePromptSegmentId,
        negativePrompt,
        modelType,
        modelFamily,
        checkpointName,
        pipelineModelSelections,
        workflowResourceValues,
        imagePipeline,
        loras,
        clipSkip,
        seed,
        seedMode,
        seedIncrement,
        steps,
        cfg,
        width,
        height,
        imageAspectRatio,
        imageBaseResolution,
        batchSize,
        img2imgSource: standardImg2imgSource,
        referenceSource,
        img2imgVariant,
        img2imgDenoise,
        replaceImg2ImgSourceOnComplete,
        samplerName,
        scheduler,
        hiresEnabled,
        hiresUpscaler,
        hiresResizeMode,
        hiresScaleBy,
        hiresTargetWidth,
        hiresTargetHeight,
        hiresSteps,
        hiresDenoise,
        hiresCfg,
        hiresSamplerName,
        hiresScheduler,
        detailerPipeline,
        outputUpscale,
        tiledVae,
      });
    };
    if (lastDeviceResumeModeRef.current !== activeImageDraftKey) {
      lastDeviceResumeModeRef.current = activeImageDraftKey;
      save();
      return;
    }
    const timer = window.setTimeout(save, 250);
    return () => window.clearTimeout(timer);
  }, [
    activeMode,
    activeImageDraftKey,
    activePromptSegmentId,
    batchSize,
    cfg,
    checkpointName,
    clipSkip,
    detailerPipeline,
    height,
    imageAspectRatio,
    imageBaseResolution,
    hiresCfg,
    hiresDenoise,
    hiresEnabled,
    hiresResizeMode,
    hiresSamplerName,
    hiresScaleBy,
    hiresScheduler,
    hiresSteps,
    hiresTargetHeight,
    hiresTargetWidth,
    hiresUpscaler,
    img2imgDenoise,
    img2imgSource,
    standardImg2imgSource,
    referenceSource,
    img2imgVariant,
    loras,
    modelFamily,
    modelType,
    negativePrompt,
    outputUpscale,
    tiledVae,
    txt2imgOutputFolder,
    pipelineModelSelections,
    promptSegments,
    replaceImg2ImgSourceOnComplete,
    samplerName,
    scheduler,
    seed,
    seedIncrement,
    seedMode,
    steps,
    width,
    workflowResourceValues,
    imagePipeline,
  ]);

  const imageControlsSnapshot = React.useMemo(() => normalizeUmbraUiImageControlsSnapshot({
    version: 1,
    updatedAt: 0,
    modelFamily,
    pipelineModelSelections,
    workflowResourceValues,
    loras,
    imageAspectRatio,
    imageBaseResolution,
    generation: {
      outputOwner: 'umbra_ui',
      outputMode: 'txt2img',
      negativePrompt,
      seed: Number(seed),
      controlAfterGenerate: seedMode,
      seedIncrement,
      steps: Number(steps),
      cfg: Number(cfg),
      clipSkip: Number(clipSkip),
      samplerName,
      scheduler,
      modelType,
      checkpointName,
      workflowResources: workflowResourceValues,
      imagePipeline,
      width: Number(width),
      height: Number(height),
      batchSize,
      img2img: { denoise: img2imgDenoise },
      hiresFix: {
        enabled: hiresEnabled,
        upscaler: hiresUpscaler,
        resizeMode: hiresResizeMode,
        scaleBy: hiresScaleBy,
        targetWidth: Number(hiresTargetWidth),
        targetHeight: Number(hiresTargetHeight),
        steps: Number(hiresSteps),
        denoise: hiresDenoise,
        cfg: Number(hiresCfg),
        samplerName: hiresSamplerName,
        scheduler: hiresScheduler,
      },
      detailerPipeline,
      outputUpscale,
      tiledVae,
    },
  }), [
    batchSize,
    cfg,
    checkpointName,
    clipSkip,
    detailerPipeline,
    height,
    hiresCfg,
    hiresDenoise,
    hiresEnabled,
    hiresResizeMode,
    hiresSamplerName,
    hiresScaleBy,
    hiresScheduler,
    hiresSteps,
    hiresTargetHeight,
    hiresTargetWidth,
    hiresUpscaler,
    imageAspectRatio,
    imageBaseResolution,
    img2imgDenoise,
    loras,
    modelFamily,
    modelType,
    negativePrompt,
    outputUpscale,
    tiledVae,
    pipelineModelSelections,
    samplerName,
    scheduler,
    seed,
    seedIncrement,
    seedMode,
    steps,
    width,
    workflowResourceValues,
    imagePipeline,
  ]);

  React.useEffect(() => {
    if (!imageControlsHydrated || !imageControlsSaveEnabledRef.current || !imageControlsSnapshot) return;
    const fingerprint = getUmbraUiImageControlsFingerprint(imageControlsSnapshot);
    if (fingerprint === imageControlsPersistedFingerprintRef.current) return;
    const timer = window.setTimeout(() => {
      const payload: UmbraUiImageControlsSnapshot = {
        ...imageControlsSnapshot,
        updatedAt: Date.now(),
      };
      imageControlsWriteQueueRef.current = imageControlsWriteQueueRef.current
        .catch(() => undefined)
        .then(() => writeUserConfig('umbra-ui-image-controls', payload))
        .then(() => {
          imageControlsPersistedFingerprintRef.current = fingerprint;
          imageControlsBaselineExistsRef.current = true;
        })
        .catch((error) => {
          console.warn('[Umbra UI] Failed to persist image controls:', error);
        });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [imageControlsHydrated, imageControlsSnapshot]);

  const currentWorkspaceDraft = React.useMemo<ImageWorkspaceDraft | null>(() => imageControlsSnapshot ? ({
    controls: imageControlsSnapshot,
    promptSegments,
    activePromptSegmentId,
  }) : null, [imageControlsSnapshot, promptSegments, activePromptSegmentId]);

  const lastWorkspaceDraftModeRef = React.useRef(activeImageDraftKey);
  React.useEffect(() => {
    const modeChanged = lastWorkspaceDraftModeRef.current !== activeImageDraftKey;
    lastWorkspaceDraftModeRef.current = activeImageDraftKey;
    if (!imageControlsHydrated) return;
    if (isImageWorkspace(activeImageDraftKey) && currentWorkspaceDraft) {
      workspaceDraftsRef.current[activeImageDraftKey] = structuredClone(currentWorkspaceDraft);
    }
    if (modeChanged) {
      writeDeviceUiResume('umbra-ui-workspace-drafts', workspaceDraftsRef.current);
      return;
    }
    if (!isImageWorkspace(activeImageDraftKey) || !currentWorkspaceDraft) return;
    const timer = window.setTimeout(() => {
      writeDeviceUiResume('umbra-ui-workspace-drafts', workspaceDraftsRef.current);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [activeImageDraftKey, currentWorkspaceDraft, imageControlsHydrated]);

  // Navigation restores a destination draft. Explicit media handoffs continue
  // to use setActiveMode and apply the settings the user chose to transfer.
  const navigateWorkspace = React.useCallback((mode: UmbraGenerationMode, variant = img2imgVariant) => {
    const destinationKey = resolveImageWorkspaceDraftKey(mode, variant);
    if (destinationKey === activeImageDraftKey) return;
    // Extras, video and the native editor do not depend on image draft loading.
    // Keep them usable even while that separate configuration request is pending.
    if (!imageControlsHydrated) {
      if (!isImageWorkspace(destinationKey)) setActiveMode(mode);
      return;
    }
    const destinationDraft = stageImageWorkspaceNavigation(
      workspaceDraftsRef.current,
      activeImageDraftKey,
      currentWorkspaceDraft,
      destinationKey,
    );
    if (destinationDraft) restoreWorkspaceDraft(destinationDraft);
    writeDeviceUiResume('umbra-ui-workspace-drafts', workspaceDraftsRef.current);
    if (mode === 'img2img') setImg2imgVariant(variant);
    setActiveMode(mode);
  }, [activeImageDraftKey, img2imgVariant, currentWorkspaceDraft, imageControlsHydrated, restoreWorkspaceDraft]);

  React.useEffect(() => {
    if (canvasEnabled || (activeMode !== 'canvas' && activeMode !== 'edit')) return;
    if (imageControlsHydrated) navigateWorkspace('image');
    else setActiveMode('image');
  }, [activeMode, canvasEnabled, imageControlsHydrated, navigateWorkspace]);

  const modeIsMounted = React.useCallback(
    (mode: UmbraGenerationMode) => activeMode === mode || mountedModes.has(mode),
    [activeMode, mountedModes],
  );
  const activeImageFeature = activeMode === 'img2img' ? img2imgVariant : 'txt2img';
  const inpaintWorkspaceActive = activeMode === 'inpaint';
  const inpaintModelControlsActive = usesInpaintWorkspacePipeline(activeMode);
  const imageModelFamilies = React.useMemo(
    () => listUmbraUiPipelineFamilies(workflows, activeImageFeature),
    [activeImageFeature, workflows],
  );
  const inpaintModelFamilies = React.useMemo(
    () => listUmbraUiPipelineFamilies(workflows, 'inpainting').filter((family) => activeMode !== 'edit' || supportsUmbraUiEditWorkspace(workflows, family)),
    [activeMode, workflows],
  );
  const editWorkspaceAvailable = supportsUmbraUiEditWorkspace(workflows, modelFamily, modelType);
  const mossLayoutWorkspace = normalizeUmbraUiModelFamilyKey(modelFamily) === 'mossimage';
  const selectedFamilyPipelines = React.useMemo(() => workflows.flatMap((workflow) => (
    (workflow.umbraUiPipelines || [])
      .filter((pipeline) => pipeline.feature === activeImageFeature
        && pipeline.modelFamilyKey === normalizeUmbraUiModelFamilyKey(modelFamily))
      .map((pipeline) => ({ workflow, pipeline }))
  )), [activeImageFeature, modelFamily, workflows]);
  const imageModelTypeOptions = React.useMemo(() => {
    const supportedSources = new Set(selectedFamilyPipelines.flatMap(({ pipeline }) => pipeline.modelSources));
    return PRIMARY_MODEL_TYPE_OPTIONS.filter((option) => supportedSources.has(option.value));
  }, [selectedFamilyPipelines]);
  const selectedInpaintFamilyPipelines = React.useMemo(() => workflows.flatMap((workflow) => (
    (workflow.umbraUiPipelines || [])
      .filter((pipeline) => pipeline.feature === 'inpainting'
        && pipeline.modelFamilyKey === normalizeUmbraUiModelFamilyKey(modelFamily))
      .map((pipeline) => ({ workflow, pipeline }))
  )), [modelFamily, workflows]);
  const inpaintModelTypeOptions = React.useMemo(() => {
    const supportedSources = new Set(selectedInpaintFamilyPipelines.flatMap(({ pipeline }) => pipeline.modelSources));
    return PRIMARY_MODEL_TYPE_OPTIONS.filter((option) => supportedSources.has(option.value));
  }, [selectedInpaintFamilyPipelines]);
  const imagePipelineMatch = React.useMemo(
    () => resolveUmbraUiPipeline(workflows, activeImageFeature, modelFamily, modelType),
    [activeImageFeature, modelFamily, modelType, workflows],
  );
  const inpaintPipelineMatch = React.useMemo(
    () => resolveUmbraUiPipeline(workflows, 'inpainting', modelFamily, modelType),
    [modelFamily, modelType, workflows],
  );
  const selectedImageWorkflow = imagePipelineMatch.workflow;
  const selectedImagePipeline = imagePipelineMatch.pipeline;
  const imageCapabilities = React.useMemo(
    () => normalizeUmbraUiPipelineCapabilities(
      selectedImagePipeline?.capabilities,
      selectedImagePipeline?.modelSources || [],
    ),
    [selectedImagePipeline],
  );
  const inpaintCapabilities = React.useMemo(
    () => normalizeUmbraUiPipelineCapabilities(
      inpaintPipelineMatch.pipeline?.capabilities,
      inpaintPipelineMatch.pipeline?.modelSources || [],
    ),
    [inpaintPipelineMatch.pipeline],
  );
  const inpaintCanvasCapabilities = React.useMemo(
    () => normalizeUmbraUiInpaintCanvasCapabilities(inpaintPipelineMatch.pipeline?.inpaintCanvas),
    [inpaintPipelineMatch.pipeline],
  );
  const compatibleIpAdapterModels = React.useMemo(
    () => filterUmbraUiCompatibleIpAdapterModels(modelCatalog.ipAdapterModels, modelFamily, checkpointName),
    [checkpointName, modelCatalog.ipAdapterModels, modelFamily],
  );
  const inpaintResourceCatalog = React.useMemo(() => ({
    controlModels: modelCatalog.controlnets,
    animaLlliteAvailable: modelCatalog.animaLlliteAvailable,
    animaLlliteModels: modelCatalog.animaLlliteModels,
    modelPatchModels: modelCatalog.modelPatches,
    styleModels: modelCatalog.styleModels,
    ipAdapterModels: compatibleIpAdapterModels,
    visionModels: modelCatalog.clipVision,
  }), [compatibleIpAdapterModels, modelCatalog]);
  const inpaintControlAvailability = React.useMemo(
    () => resolveUmbraUiInpaintControlAvailability(
      inpaintCanvasCapabilities.controlLayers.adapterTypes,
      inpaintResourceCatalog,
    ),
    [inpaintCanvasCapabilities.controlLayers.adapterTypes, inpaintResourceCatalog],
  );
  const inpaintReferenceAvailability = React.useMemo(
    () => resolveUmbraUiInpaintReferenceAvailability(
      inpaintCanvasCapabilities.referenceLayers.methods,
      inpaintResourceCatalog,
    ),
    [inpaintCanvasCapabilities.referenceLayers.methods, inpaintResourceCatalog],
  );
  const inpaintControlAdapterTypes = inpaintControlAvailability.methods;
  const inpaintControlLayersAvailable = inpaintCanvasCapabilities.controlLayers.support !== 'unsupported'
    && inpaintControlAdapterTypes.length > 0
    && inpaintCanvasCapabilities.controlLayers.modes.length > 0;
  const inpaintControlLayersReason = modelCatalog.loading
    ? 'Checking installed ComfyUI control resources.'
    : inpaintControlAdapterTypes.length <= 0
      ? inpaintControlAvailability.reason || 'The locked pipeline does not declare a compatible control adapter.'
      : inpaintCanvasCapabilities.controlLayers.modes.length <= 0
        ? 'The locked pipeline does not declare a compatible control conditioning mode.'
        : inpaintCanvasCapabilities.controlLayers.reason;
  const inpaintReferenceLayersAvailable = inpaintCanvasCapabilities.referenceLayers.support !== 'unsupported'
    && inpaintReferenceAvailability.methods.length > 0;
  const inpaintReferenceLayersReason = modelCatalog.loading
    ? 'Checking installed ComfyUI reference resources.'
    : inpaintReferenceAvailability.methods.length <= 0
      ? inpaintReferenceAvailability.reason || 'The locked pipeline does not declare a compatible reference-image method.'
      : inpaintCanvasCapabilities.referenceLayers.reason;
  const imageReadiness = React.useMemo(
    () => normalizeUmbraUiPipelineReadiness(
      selectedImagePipeline?.readiness,
      imageCapabilities,
      selectedImagePipeline?.modelSources || [],
    ),
    [imageCapabilities, selectedImagePipeline],
  );
  const selectedWorkflowResources = React.useMemo(
    () => [...(selectedImageWorkflow?.resources || [])].sort((left, right) => left.order - right.order),
    [selectedImageWorkflow],
  );
  const activePipelineModelSelectionKey = React.useMemo(() => getUmbraUiPipelineModelSelectionKey(
    inpaintModelControlsActive ? 'inpainting' : activeImageFeature,
    modelFamily,
    modelType,
  ), [activeImageFeature, inpaintModelControlsActive, modelFamily, modelType]);
  const primaryModelItems = React.useMemo(
    () => getPrimaryModelItems(modelCatalog, modelType),
    [modelCatalog, modelType],
  );
  const inpaintPrimaryModelItems = React.useMemo(
    () => filterUmbraUiInpaintPrimaryModels(
      primaryModelItems,
      inpaintPipelineMatch.pipeline?.inpaintAdapter || 'native_edit',
    ),
    [inpaintPipelineMatch.pipeline?.inpaintAdapter, primaryModelItems],
  );
  const primaryModelPickerItems = React.useMemo(() => {
    const sourceOptions = inpaintModelControlsActive ? inpaintModelTypeOptions : imageModelTypeOptions;
    const entries = getPrimaryModelPickerItems(modelCatalog, sourceOptions.map((option) => option.value));
    if (!inpaintModelControlsActive) return entries;
    return entries.filter((entry) => {
      const source = entry.source || 'checkpoint';
      const pipeline = [...selectedInpaintFamilyPipelines]
        .filter(({ pipeline: candidate }) => candidate.modelSources.includes(source))
        .sort((left, right) => right.pipeline.priority - left.pipeline.priority)[0]?.pipeline;
      return filterUmbraUiInpaintPrimaryModels(
        [entry.path],
        pipeline?.inpaintAdapter || 'native_edit',
      ).length > 0;
    });
  }, [imageModelTypeOptions, inpaintModelTypeOptions, inpaintModelControlsActive, modelCatalog, selectedInpaintFamilyPipelines]);
  const primaryModelRuntimeIssue = React.useMemo(() => {
    if (!checkpointName || primaryModelItems.length <= 0) return '';
    const match = matchUmbraUiResourceCatalog(checkpointName, primaryModelItems);
    if (match.status === 'ambiguous') return t('generation.ambiguousResource', { resource: translateLegacyUiText(language, 'Model'), files: match.matches.join(', ') });
    if (match.status === 'missing') return t('generation.missingResource', { resource: translateLegacyUiText(language, 'Model'), file: checkpointName });
    return '';
  }, [checkpointName, primaryModelItems, language, t]);
  const workflowResourceRuntimeIssue = React.useMemo(() => {
    for (const resource of selectedWorkflowResources) {
      const value = String(workflowResourceValues[resource.id] || resource.defaultValue || '').trim().replace(/\\/g, '/');
      const resourceLabel = translateLegacyUiText(language, resource.label);
      if (resource.required && !value) return t('generation.selectResource', { resource: resourceLabel });
      if (!value) continue;
      const installed = getInstalledWorkflowResourceItems(resource, modelCatalog);
      if (installed.length > 0) {
        const match = matchUmbraUiResourceCatalog(value, installed);
        if (match.status === 'ambiguous') return t('generation.ambiguousResource', { resource: resourceLabel, files: match.matches.join(', ') });
        if (match.status === 'missing') return t('generation.missingResource', { resource: resourceLabel, file: value });
        continue;
      }
      const readinessItem = imageReadiness.runtime.resources.items.find((item) => item.id === resource.id);
      if (!readinessItem || readinessItem.value.toLowerCase() !== value.toLowerCase()) continue;
      if (readinessItem.status === 'selection_required') return t('generation.selectResource', { resource: resourceLabel });
      if (readinessItem.status === 'ambiguous') return t('generation.ambiguousResource', { resource: resourceLabel, files: value });
      if (readinessItem.status === 'missing') return t('generation.missingResource', { resource: resourceLabel, file: value });
    }
    return '';
  }, [imageReadiness.runtime.resources.items, modelCatalog, selectedWorkflowResources, workflowResourceValues, language, t]);
  const outputUpscaleRuntimeIssue = React.useMemo(() => {
    if (!outputUpscale.enabled || imageCapabilities.finalModelUpscale.support !== 'adjustable') return '';
    const value = imageCapabilities.finalModelUpscale.modelSelection
      ? outputUpscale.modelName
      : typeof imageCapabilities.finalModelUpscale.value === 'string'
        ? imageCapabilities.finalModelUpscale.value
        : '';
    if (!value) return imageCapabilities.finalModelUpscale.modelSelection
      ? 'Select an output upscale model'
      : '';
    if (modelCatalog.upscaleModels.length <= 0) return '';
    const match = matchUmbraUiResourceCatalog(value, modelCatalog.upscaleModels);
    if (match.status === 'ambiguous') return t('generation.ambiguousResource', { resource: translateLegacyUiText(language, 'Upscale model'), files: match.matches.join(', ') });
    if (match.status === 'missing') return t('generation.missingResource', { resource: translateLegacyUiText(language, 'Upscale model'), file: value });
    return '';
  }, [imageCapabilities.finalModelUpscale, modelCatalog.upscaleModels, outputUpscale, language, t]);
  const imagePipelineRuntimeIssue = imageReadiness.runtime.nodes.status === 'missing'
    ? formatMissingUmbraUiNodes(imageReadiness.runtime.nodes.missing)
    : primaryModelRuntimeIssue
      || workflowResourceRuntimeIssue
      || outputUpscaleRuntimeIssue;
  const activeResourcePicker = React.useMemo(
    () => selectedWorkflowResources.find((resource) => resource.id === resourcePickerId) || null,
    [resourcePickerId, selectedWorkflowResources],
  );
  const missingWorkflowResource = React.useMemo(
    () => selectedWorkflowResources.find((resource) => (
      resource.required
      && !String(workflowResourceValues[resource.id] || resource.defaultValue || '').trim()
    )) || null,
    [selectedWorkflowResources, workflowResourceValues],
  );

  React.useEffect(() => {
    if (!imageControlsHydrated) return;
    if (activeMode !== 'image' && activeMode !== 'img2img' && !inpaintModelControlsActive) return;
    const activeFamilyPipelines = inpaintModelControlsActive
      ? selectedInpaintFamilyPipelines
      : selectedFamilyPipelines;
    if (activeFamilyPipelines.length <= 0) return;
    const supportsCurrentSource = activeFamilyPipelines.some(({ pipeline }) => pipeline.modelSources.includes(modelType));
    const nextModelType = supportsCurrentSource
      ? modelType
      : activeFamilyPipelines[0]?.pipeline.modelSources[0] || modelType;
    const selected = [...activeFamilyPipelines]
      .filter(({ pipeline }) => pipeline.modelSources.includes(nextModelType))
      .sort((left, right) => right.pipeline.priority - left.pipeline.priority)[0];
    if (!selected) return;

    if (nextModelType !== modelType) setModelType(nextModelType);
    const defaults = selected.pipeline.defaults;
    const discoveredModelItems = getPrimaryModelItems(modelCatalog, nextModelType);
    const modelItems = inpaintModelControlsActive
      ? filterUmbraUiInpaintPrimaryModels(discoveredModelItems, selected.pipeline.inpaintAdapter || 'native_edit')
      : discoveredModelItems;
    const preferredModelName = defaults?.modelNamesBySource?.[nextModelType]
      || (nextModelType === selected.pipeline.modelSources[0] ? defaults?.modelName : '') || '';
    const modelSelectionKey = getUmbraUiPipelineModelSelectionKey(
      inpaintModelControlsActive ? 'inpainting' : activeImageFeature,
      modelFamily,
      nextModelType,
    );
    const checkpointScope = [selected.workflow.id, selected.pipeline.feature, selected.pipeline.modelFamilyKey, nextModelType].join(':');
    const defaultsKey = [
      selected.workflow.id,
      selected.pipeline.feature,
      selected.pipeline.modelFamilyKey,
      nextModelType,
      JSON.stringify(defaults || {}),
      JSON.stringify(modelItems),
      String(modelCatalog.loading),
    ].join(':');
    if (appliedImagePipelineDefaultsRef.current === defaultsKey) return;

    const preserveCurrentCheckpoint = imageControlsPreserveHydratedBaselineRef.current
      || appliedImageCheckpointScopeRef.current === checkpointScope;
    appliedImageCheckpointScopeRef.current = checkpointScope;
    setCheckpointName((current) => selectUmbraUiImageCheckpoint({
      current,
      remembered: pipelineModelSelections[modelSelectionKey] || '',
      preferred: preferredModelName,
      installed: modelItems,
      preserveCurrent: preserveCurrentCheckpoint,
      catalogLoading: modelCatalog.loading,
    }));
    const shouldApplyPipelineDefaults = !imagePipelineDefaultsInitializedRef.current
      && !preserveCurrentCheckpoint;
    if (modelItems.length > 0) imageControlsPreserveHydratedBaselineRef.current = false;
    if (!defaults) {
      appliedImagePipelineDefaultsRef.current = defaultsKey;
      imagePipelineDefaultsInitializedRef.current = true;
      return;
    }
    appliedImagePipelineDefaultsRef.current = defaultsKey;
    if (!shouldApplyPipelineDefaults) return;
    imagePipelineDefaultsInitializedRef.current = true;
    const capabilities = normalizeUmbraUiPipelineCapabilities(selected.pipeline.capabilities, selected.pipeline.modelSources);
    const stepDefault = typeof capabilities.steps.value === 'number' ? capabilities.steps.value : defaults.steps;
    const guidanceDefault = typeof capabilities.guidance.value === 'number' ? capabilities.guidance.value : defaults.cfg;
    const samplerDefault = typeof capabilities.sampler.value === 'string' ? capabilities.sampler.value : defaults.samplerName;
    const schedulerDefault = typeof capabilities.scheduler.value === 'string' ? capabilities.scheduler.value : defaults.scheduler;
    const clipSkipDefault = typeof capabilities.clipSkip.value === 'number' ? Math.abs(capabilities.clipSkip.value) : defaults.clipSkip;
    const widthDefault = capabilities.resolution.defaultWidth ?? defaults.width;
    const heightDefault = capabilities.resolution.defaultHeight ?? defaults.height;
    const denoiseDefault = typeof capabilities.denoise.value === 'number'
      ? capabilities.denoise.value
      : defaults.denoise;
    if (typeof stepDefault === 'number' && Number.isFinite(stepDefault)) setSteps(String(stepDefault));
    setImagePipeline(previous => ({ ...previous, flowShift: null }));
    if (typeof guidanceDefault === 'number' && Number.isFinite(guidanceDefault)) setCfg(String(guidanceDefault));
    if (samplerDefault) setSamplerName(samplerDefault);
    if (schedulerDefault) setScheduler(schedulerDefault);
    if (typeof widthDefault === 'number' && Number.isFinite(widthDefault)
      && typeof heightDefault === 'number' && Number.isFinite(heightDefault)) {
      syncImageDimensions(widthDefault, heightDefault);
    } else {
      if (typeof widthDefault === 'number' && Number.isFinite(widthDefault)) setWidth(String(widthDefault));
      if (typeof heightDefault === 'number' && Number.isFinite(heightDefault)) setHeight(String(heightDefault));
    }
    if (typeof clipSkipDefault === 'number' && Number.isFinite(clipSkipDefault)) setClipSkip(String(clipSkipDefault));
    if (activeMode === 'img2img' && typeof denoiseDefault === 'number' && Number.isFinite(denoiseDefault)) {
      setImg2imgDenoise(Math.max(0.01, Math.min(1, denoiseDefault)));
    }
  }, [activeImageFeature, activeMode, imageControlsHydrated, inpaintModelControlsActive, modelCatalog, modelFamily, modelType, pipelineModelSelections, selectedFamilyPipelines, selectedInpaintFamilyPipelines, syncImageDimensions]);

  React.useEffect(() => {
    if (!inpaintModelControlsActive || inpaintModelFamilies.length <= 0) return;
    const supportedSources = selectedInpaintFamilyPipelines.flatMap(({ pipeline }) => pipeline.modelSources);
    if (supportedSources.length <= 0 || supportedSources.includes(modelType)) return;
    const nextModelType = supportedSources[0];
    setModelType(nextModelType);
    const selectedPipeline = [...selectedInpaintFamilyPipelines]
      .filter(({ pipeline }) => pipeline.modelSources.includes(nextModelType))
      .sort((left, right) => right.pipeline.priority - left.pipeline.priority)[0]?.pipeline;
    const modelItems = filterUmbraUiInpaintPrimaryModels(
      getPrimaryModelItems(modelCatalog, nextModelType),
      selectedPipeline?.inpaintAdapter || 'native_edit',
    );
    setCheckpointName((current) => modelItems.includes(current) ? current : modelItems[0] || '');
  }, [inpaintModelControlsActive, inpaintModelFamilies, modelCatalog, modelFamily, modelType, selectedInpaintFamilyPipelines]);

  React.useEffect(() => {
    setWorkflowResourceValues((current) => {
      const next = { ...current };
      let changed = false;
      for (const resource of selectedWorkflowResources) {
        const value = String(current[resource.id] || '').trim().replace(/\\/g, '/');
        if (!value && resource.defaultValue) {
          next[resource.id] = String(resource.defaultValue).trim().replace(/\\/g, '/');
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [selectedWorkflowResources]);

  const applyPowerPrompterGenerationControls = React.useCallback((
    source: Record<string, unknown>,
    options: { replace?: boolean; modelFamily?: string } = {},
  ) => {
    imageControlsBaselineExistsRef.current = true;
    imageControlsPreserveHydratedBaselineRef.current = true;
    imagePipelineDefaultsInitializedRef.current = true;
    appliedImagePipelineDefaultsRef.current = '';
    const generation = source && typeof source === 'object' ? source : {};
    const replace = options.replace === true;
    const readString = (key: string) => String(generation[key] || '').trim();
    const readNumber = (key: string) => {
      const value = Number(generation[key]);
      return Number.isFinite(value) ? String(value) : '';
    };
    const inheritedModelType = readString('modelType').toLowerCase().replace(/[\s-]+/g, '_');
    if (PRIMARY_MODEL_TYPE_OPTIONS.some((option) => option.value === inheritedModelType)) {
      setModelType(inheritedModelType as PowerPrompterModelType);
    }
    const inheritedModelFamily = String(options.modelFamily || readString('modelFamily')).trim();
    if (inheritedModelFamily) setModelFamily(inheritedModelFamily);
    const inheritedModelFamilyKey = normalizeUmbraUiModelFamilyKey(inheritedModelFamily);
    const targetLoraFamilyKey = inheritedModelFamilyKey || activeLoraFamilyKey;
    const inheritedCheckpoint = readString('checkpointName');
    if (inheritedCheckpoint) setCheckpointName(inheritedCheckpoint);
    const inheritedResources = generation.workflowResources;
    if (inheritedResources && typeof inheritedResources === 'object' && !Array.isArray(inheritedResources)) {
      setWorkflowResourceValues(Object.fromEntries(Object.entries(inheritedResources as Record<string, unknown>)
        .map(([id, value]) => [String(id || '').trim(), String(value || '').trim().replace(/\\/g, '/')])
        .filter(([id, value]) => id.length > 0 && value.length > 0)));
    } else if (replace) {
      setWorkflowResourceValues({});
    }
    if (Array.isArray(generation.loras)) {
      const inheritedLoras = (generation.loras as Array<Record<string, unknown>>)
        .map((entry) => {
          const name = String(entry?.name || '').trim();
          if (!name) return null;
          const trainedTags = Array.isArray(entry.trainedTags)
            ? entry.trainedTags.map((tag) => String(tag || '').trim()).filter(Boolean)
            : [];
          const baseEntry = createUmbraUiLoraEntry(name, trainedTags, targetLoraFamilyKey);
          return {
            ...baseEntry,
            id: String(entry.id || '').trim() || baseEntry.id,
            enabled: entry.enabled !== false,
            strengthModel: Number.isFinite(Number(entry.strengthModel)) ? Number(entry.strengthModel) : 1,
            strengthClip: Number.isFinite(Number(entry.strengthClip)) ? Number(entry.strengthClip) : 1,
          } satisfies UmbraUiLoraEntry;
        })
        .filter((entry): entry is UmbraUiLoraEntry => !!entry);
      if (replace || inheritedLoras.length > 0) {
        setLoras((current) => replaceUmbraUiLorasForFamily(current, targetLoraFamilyKey, inheritedLoras));
      }
    } else if (replace) {
      setLoras((current) => replaceUmbraUiLorasForFamily(current, targetLoraFamilyKey, []));
    }
    const inheritedNegative = readString('negativePrompt');
    if (replace || inheritedNegative) setNegativePrompt(inheritedNegative);
    const inheritedSeed = readNumber('seed');
    if (inheritedSeed) setSeed(inheritedSeed);
    const inheritedSeedMode = readString('controlAfterGenerate');
    if (replace || inheritedSeedMode) setSeedMode(normalizeUmbraUiSeedMode(inheritedSeedMode));
    const inheritedSeedIncrement = generation.seedIncrement;
    if (replace || inheritedSeedIncrement !== undefined) {
      setSeedIncrement(normalizeUmbraUiSeedIncrement(inheritedSeedIncrement));
    }
    const inheritedSteps = readNumber('steps');
    if (inheritedSteps) setSteps(inheritedSteps);
    const inheritedCfg = readNumber('cfg');
    if (inheritedCfg) setCfg(inheritedCfg);
    if (replace || generation.imagePipeline !== undefined) setImagePipeline(normalizeImagePipelineSettings(generation.imagePipeline));
    const inheritedClipSkip = readNumber('clipSkip') || readNumber('clip_skip');
    if (inheritedClipSkip) setClipSkip(inheritedClipSkip);
    const inheritedWidth = readNumber('width');
    const inheritedHeight = readNumber('height');
    if (inheritedWidth && inheritedHeight) {
      syncImageDimensions(Number(inheritedWidth), Number(inheritedHeight));
    } else {
      if (inheritedWidth) setWidth(inheritedWidth);
      if (inheritedHeight) setHeight(inheritedHeight);
    }
    const inheritedBatchSize = Number(generation.batchSize);
    if (replace || Number.isFinite(inheritedBatchSize)) {
      setBatchSize(Math.max(1, Math.min(64, Math.round(inheritedBatchSize) || 1)));
    }
    const inheritedSampler = readString('samplerName');
    if (inheritedSampler) setSamplerName(inheritedSampler);
    const inheritedScheduler = readString('scheduler');
    if (inheritedScheduler) setScheduler(inheritedScheduler);
    const inheritedHiresFix = generation.hiresFix;
    if (generation.tiledVae && typeof generation.tiledVae === 'object') {
      setTiledVae(normalizePowerPrompterGenerationControls({ tiledVae: generation.tiledVae }).tiledVae!);
    }
    if (inheritedHiresFix && typeof inheritedHiresFix === 'object') {
      const hiresFix = inheritedHiresFix as Record<string, unknown>;
      const rawDenoise = hiresFix.denoise;
      const numericDenoise = rawDenoise === null || rawDenoise === undefined || String(rawDenoise).trim() === ''
        ? NaN : Number(rawDenoise);
      setHiresEnabled(hiresFix.enabled === true);
      setHiresUpscaler(String(hiresFix.upscaler || 'Latent'));
      setHiresResizeMode(String(hiresFix.resizeMode || '').toLowerCase() === 'dimensions' ? 'dimensions' : 'scale');
      setHiresScaleBy(Math.max(1, Math.min(8, Number(hiresFix.scaleBy) || 2)));
      setHiresTargetWidth(String(Math.max(0, Number(hiresFix.targetWidth) || 0)));
      setHiresTargetHeight(String(Math.max(0, Number(hiresFix.targetHeight) || 0)));
      setHiresSteps(String(Math.max(0, Number(hiresFix.steps) || 0)));
      setHiresDenoise(Number.isFinite(numericDenoise) ? Math.max(0, Math.min(1, numericDenoise)) : 0.35);
      setHiresCfg(String(Math.max(0, Number(hiresFix.cfg) || 0)));
      setHiresSamplerName(String(hiresFix.samplerName || 'use_same'));
      setHiresScheduler(String(hiresFix.scheduler || 'use_same'));
    }
    if (Array.isArray(generation.detailerPipeline)) {
      setDetailerPipeline((generation.detailerPipeline as PowerPrompterDetailerStage[]).map((stage) => ({ ...stage })));
    }
    const inheritedOutputUpscale = generation.outputUpscale;
    if (inheritedOutputUpscale && typeof inheritedOutputUpscale === 'object') {
      const upscale = inheritedOutputUpscale as Record<string, unknown>;
      setOutputUpscale({
        enabled: upscale.enabled === true,
        modelName: String(upscale.modelName || 'RealESRGAN_x4plus.safetensors'),
        maxDimension: Math.max(512, Math.min(16384, Number(upscale.maxDimension) || 3840)),
      });
    }
    const inheritedImg2Img = generation.img2img;
    if (inheritedImg2Img && typeof inheritedImg2Img === 'object') {
      const img2img = inheritedImg2Img as Record<string, unknown>;
      const sourceImagePath = String(img2img.sourceImagePath || '').trim().replace(/\\/g, '/');
      const sourceImageName = String(img2img.sourceImageName || '').trim().replace(/\\/g, '/');
      if (sourceImagePath || sourceImageName || replace) {
        const setSource = generation.outputMode === 'ref2img' ? setReferenceSource : setStandardImg2imgSource;
        setSource({
          path: sourceImagePath,
          originalPath: '',
          name: sourceImageName,
          imageUrl: '',
          width: 0,
          height: 0,
        });
      }
      if (generation.outputMode === 'ref2img' || generation.outputMode === 'img2img') setImg2imgVariant(generation.outputMode);
      const denoise = Number(img2img.denoise);
      if (generation.outputMode !== 'ref2img' && Number.isFinite(denoise)) setImg2imgDenoise(Math.max(0.01, Math.min(1, denoise)));
    }
  }, [activeLoraFamilyKey, syncImageDimensions]);

  React.useEffect(() => {
    if (!imageControlsHydrated || !inheritedGeneration || inheritedControlsAppliedRef.current) return;
    inheritedControlsAppliedRef.current = true;
    if (imageControlsBaselineExistsRef.current) return;
    applyPowerPrompterGenerationControls(inheritedGeneration);
    imageControlsBaselineExistsRef.current = true;
  }, [applyPowerPrompterGenerationControls, imageControlsHydrated, inheritedGeneration]);

  React.useEffect(() => {
    const applyHandoff = (handoff: UmbraUiPowerPrompterHandoff | null) => {
      if (!handoff) return;
      if (handoff.target === 'img2img') setImg2imgVariant('img2img');
      setActiveMode(handoff.target === 'inpaint'
        ? 'inpaint'
        : handoff.target === 'img2img'
          ? 'img2img'
          : 'image');
      const nextSegments = createUmbraUiPowerPrompterPromptSegments(handoff);
      setPromptSegments(nextSegments);
      setActivePromptSegmentId(nextSegments[0]?.id || '');
      applyPowerPrompterGenerationControls(handoff.generation, {
        replace: true,
        modelFamily: handoff.modelFamily,
      });
    };

    const onHandoff = (event: Event) => {
      const handoff = normalizeUmbraUiPowerPrompterHandoff(
        (event as CustomEvent<UmbraUiPowerPrompterHandoff>).detail,
      );
      if (!handoff) return;
      if (!imageControlsHydrated) {
        pendingPowerPrompterHandoffRef.current = handoff;
        return;
      }
      clearPendingUmbraUiPowerPrompterHandoff();
      applyHandoff(handoff);
    };
    window.addEventListener(UMBRA_UI_POWER_PROMPTER_HANDOFF_EVENT, onHandoff);
    if (imageControlsHydrated) {
      const buffered = pendingPowerPrompterHandoffRef.current;
      pendingPowerPrompterHandoffRef.current = null;
      const stored = takePendingUmbraUiPowerPrompterHandoff();
      applyHandoff(buffered && (!stored || buffered.createdAt >= stored.createdAt) ? buffered : stored);
    }
    return () => window.removeEventListener(UMBRA_UI_POWER_PROMPTER_HANDOFF_EVENT, onHandoff);
  }, [applyPowerPrompterGenerationControls, imageControlsHydrated]);

  React.useEffect(() => {
    const families = inpaintModelControlsActive ? inpaintModelFamilies : imageModelFamilies;
    const resolvedFamily = resolveUmbraUiPipelineFamily(families, modelFamily);
    if (resolvedFamily && resolvedFamily !== modelFamily) setModelFamily(resolvedFamily);
  }, [imageModelFamilies, inpaintModelFamilies, inpaintModelControlsActive, modelFamily]);

  React.useEffect(() => {
    if (!modelFamily) return;
    try { window.localStorage.setItem('umbra-ui:model-pipeline', modelFamily); } catch { /* best effort */ }
  }, [modelFamily]);

  React.useEffect(() => {
    if (activeMode !== 'img2img' || !img2imgSource.path || img2imgSource.name) return;
    const controller = new AbortController();
    const sourcePath = img2imgSource.path;
    const timer = window.setTimeout(() => {
      void fetch('/api/comfy/copy-media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourcePath, kind: 'image' }),
        signal: controller.signal,
      }).then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload?.success === false || !payload?.filename) {
          throw new Error(String(payload?.error || 'Failed to stage the IMG2IMG source in ComfyUI.'));
        }
        if (controller.signal.aborted) return;
        setImg2imgSource((current) => current.path === sourcePath
          ? { ...current, name: String(payload.filename) }
          : current);
      }).catch((error) => {
        if (!controller.signal.aborted) showToast(error instanceof Error ? error.message : 'Failed to stage the IMG2IMG source.', 'error');
      });
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeMode, img2imgVariant, img2imgSource.name, img2imgSource.path, setImg2imgSource, showToast]);

  React.useEffect(() => {
    if (promptSegments.some((segment) => segment.id === activePromptSegmentId)) return;
    setActivePromptSegmentId(promptSegments[0]?.id || '');
  }, [activePromptSegmentId, promptSegments]);

  const rememberCurrentPrompt = React.useCallback(() => {
    if (!prompt) {
      showToast('Enter a positive prompt before saving it to history.', 'error');
      return;
    }
    promptHistoryDirtyRef.current = true;
    promptHistoryRevisionRef.current += 1;
    setPromptHistory((current) => recordUmbraUiPromptHistory(
      current,
      promptSegments,
      negativePrompt,
    ));
    showToast('Prompt saved to history.', 'success');
  }, [negativePrompt, prompt, promptSegments, showToast]);

  const restorePromptHistoryEntry = React.useCallback((entry: UmbraUiPromptHistoryEntry) => {
    const restoredSegments = entry.promptSegments.map((segment) => ({ ...segment }));
    if (restoredSegments.length <= 0) return;
    setPromptSegments(restoredSegments);
    setActivePromptSegmentId(restoredSegments[0].id);
    setNegativePrompt(entry.negativePrompt);
    showToast(`Restored ${restoredSegments.length} prompt field${restoredSegments.length === 1 ? '' : 's'}.`, 'success');
  }, [showToast]);

  const removePromptHistoryEntry = React.useCallback((entryId: string) => {
    if (!promptHistoryLoadedRef.current) promptHistoryPendingEditsRef.current.removed.add(entryId);
    promptHistoryDirtyRef.current = true;
    promptHistoryRevisionRef.current += 1;
    setPromptHistory((current) => current.filter((entry) => entry.id !== entryId));
  }, []);

  const clearPromptHistory = React.useCallback(() => {
    if (!promptHistoryLoadedRef.current) promptHistoryPendingEditsRef.current.cleared = true;
    promptHistoryDirtyRef.current = true;
    promptHistoryRevisionRef.current += 1;
    setPromptHistory([]);
    showToast('Prompt history cleared.', 'success');
  }, [showToast]);

  const rememberCurrentPipelineModelSelection = React.useCallback(() => {
    const modelName = String(checkpointName || '').trim().replace(/\\/g, '/');
    if (!modelName) return;
    setPipelineModelSelections((current) => current[activePipelineModelSelectionKey] === modelName
      ? current
      : { ...current, [activePipelineModelSelectionKey]: modelName });
  }, [activePipelineModelSelectionKey, checkpointName]);

  const handleModelFamilyChange = React.useCallback((nextFamily: string) => {
    if (!nextFamily || nextFamily === modelFamily) return;
    rememberCurrentPipelineModelSelection();
    setModelFamily(nextFamily);
  }, [modelFamily, rememberCurrentPipelineModelSelection]);

  const handleModelTypeChange = React.useCallback((nextType: PowerPrompterModelType) => {
    if (nextType === modelType) return;
    rememberCurrentPipelineModelSelection();
    // The pipeline effect restores a remembered compatible model first, then
    // falls back to its declared default only when the user has none saved.
    setModelType(nextType);
  }, [modelType, rememberCurrentPipelineModelSelection]);

  const updateWorkflowResource = React.useCallback((resourceId: string, value: string) => {
    const normalizedId = String(resourceId || '').trim();
    if (!normalizedId) return;
    const normalizedValue = String(value || '').trim().replace(/\\/g, '/');
    setWorkflowResourceValues((current) => {
      if (!normalizedValue) {
        if (!Object.prototype.hasOwnProperty.call(current, normalizedId)) return current;
        const next = { ...current };
        delete next[normalizedId];
        return next;
      }
      if (current[normalizedId] === normalizedValue) return current;
      return { ...current, [normalizedId]: normalizedValue };
    });
  }, []);

  const openPrimaryModelPicker = React.useCallback(() => {
    setResourcePickerId(null);
    setModelPickerKind('checkpoint');
  }, []);

  const openLoraPicker = React.useCallback(() => {
    setResourcePickerId(null);
    setModelPickerKind('lora');
  }, []);

  const openWorkflowResourcePicker = React.useCallback((resource: UmbraWorkflowResourceSelector) => {
    setModelPickerKind(null);
    setResourcePickerId(resource.id);
  }, []);

  const closeModelPicker = React.useCallback(() => {
    setModelPickerKind(null);
    setResourcePickerId(null);
  }, []);

  const handleModelPickerConfirm = React.useCallback(async (
    name: string,
    info: UmbraModelPickerInfo | null,
    source?: PowerPrompterModelType,
  ) => {
    const normalizedName = String(name || '').trim().replace(/\\/g, '/');
    if (!normalizedName) return;
    if (activeResourcePicker) {
      updateWorkflowResource(activeResourcePicker.id, normalizedName);
      closeModelPicker();
      return;
    }
    if (modelPickerKind === 'checkpoint') {
      const selectedSource = source || modelType;
      if (selectedSource !== modelType) rememberCurrentPipelineModelSelection();
      const selectionKey = getUmbraUiPipelineModelSelectionKey(
        inpaintModelControlsActive ? 'inpainting' : activeImageFeature,
        modelFamily,
        selectedSource,
      );
      setModelType(selectedSource);
      setCheckpointName(normalizedName);
      setPipelineModelSelections((current) => current[selectionKey] === normalizedName
        ? current
        : { ...current, [selectionKey]: normalizedName });
      closeModelPicker();
      return;
    }
    try {
      const loraInfo = info && 'loraName' in info
        ? info
        : await requestLoraInfo(normalizedName);
      const visualMeta = getUmbraUiLoraVisualMeta(loraInfo);
      const triggerWords = extractUmbraUiLoraTriggerWords(loraInfo);
      const trainingTags = Array.isArray(loraInfo.trainingTags) && loraInfo.trainingTags.length > 0
        ? loraInfo.trainingTags
        : loraInfo.trainedTags;
      setLoras((current) => {
        const existing = current.find((entry) => (
          String(entry.modelFamilyKey || '').toLowerCase() === activeLoraFamilyKey
          && entry.name.toLowerCase() === normalizedName.toLowerCase()
        ));
        if (existing) {
          return current.map((entry) => entry.id === existing.id
            ? { ...entry, enabled: true, trainedTags: trainingTags, triggerWords, ...visualMeta }
            : entry);
        }
        return [...current, createUmbraUiLoraEntry(
          normalizedName,
          trainingTags,
          activeLoraFamilyKey,
          visualMeta,
          triggerWords,
        )];
      });
      closeModelPicker();
    } catch (error) {
      setLoras((current) => current.some((entry) => (
        String(entry.modelFamilyKey || '').toLowerCase() === activeLoraFamilyKey
        && entry.name.toLowerCase() === normalizedName.toLowerCase()
      )) ? current : [...current, createUmbraUiLoraEntry(normalizedName, [], activeLoraFamilyKey)]);
      closeModelPicker();
      showToast(error instanceof Error ? `${error.message} Added without trained tokens.` : 'LoRA added without trained tokens.', 'error');
    }
  }, [activeImageFeature, activeLoraFamilyKey, activeResourcePicker, closeModelPicker, inpaintModelControlsActive, modelFamily, modelPickerKind, modelType, rememberCurrentPipelineModelSelection, requestLoraInfo, showToast, updateWorkflowResource]);

  React.useEffect(() => {
    const unresolved = loras.filter((lora) => {
      const key = lora.name.toLowerCase();
      return (lora.trainedTags.length <= 0 || (lora.triggerWords || []).length <= 0 || !lora.thumbnailUrl)
        && !attemptedLoraInfoRef.current.has(key);
    });
    if (unresolved.length <= 0) return;
    for (const lora of unresolved) {
      const key = lora.name.toLowerCase();
      attemptedLoraInfoRef.current.add(key);
      void requestLoraInfo(lora.name)
        .then((info) => {
          const visualMeta = getUmbraUiLoraVisualMeta(info);
          const triggerWords = extractUmbraUiLoraTriggerWords(info);
          const trainingTags = Array.isArray(info.trainingTags) && info.trainingTags.length > 0
            ? info.trainingTags
            : info.trainedTags;
          if (trainingTags.length <= 0 && triggerWords.length <= 0 && !visualMeta.thumbnailUrl) return;
          setLoras((current) => current.map((entry) => entry.name.toLowerCase() === key
            ? { ...entry, trainedTags: trainingTags, triggerWords, ...visualMeta }
            : entry));
        })
        .catch(() => {
          attemptedLoraInfoRef.current.delete(key);
        });
    }
  }, [loras, requestLoraInfo]);

  const buildPowerPrompterGenerationControls = React.useCallback((): PowerPrompterGenerationControls => {
    const controlNumber = (
      value: string,
      capabilityValue: string | number | boolean | undefined,
      fallback: number,
    ) => {
      if (typeof capabilityValue === 'number' && Number.isFinite(capabilityValue)) return capabilityValue;
      const numeric = Number(value);
      return Number.isFinite(numeric) ? numeric : fallback;
    };
    const effectiveSampler = imageCapabilities.sampler.support === 'adjustable'
      ? samplerName
      : typeof imageCapabilities.sampler.value === 'string'
        ? imageCapabilities.sampler.value
        : samplerName;
    const effectiveScheduler = imageCapabilities.scheduler.support === 'adjustable'
      ? scheduler
      : typeof imageCapabilities.scheduler.value === 'string'
        ? imageCapabilities.scheduler.value
        : scheduler;
    const effectiveHiresResizeMode = resolveUmbraUiHiresResizeMode(
      imageCapabilities.hiresFix,
      hiresResizeMode,
    );
    const effectiveDetailerPipeline = filterUmbraUiDetailerStages(
      imageCapabilities.detailerStages,
      detailerPipeline,
    );
    const outputUpscaleModel = imageCapabilities.finalModelUpscale.modelSelection
      ? outputUpscale.modelName
      : typeof imageCapabilities.finalModelUpscale.value === 'string'
        ? imageCapabilities.finalModelUpscale.value
        : outputUpscale.modelName;
    const seedIsAdjustable = imageCapabilities.seed.support === 'adjustable';

    return normalizePowerPrompterGenerationControls({
      mediaType: 'image',
      outputOwner: 'power_prompter',
      outputMode: 'txt2img',
      negativePrompt: imageCapabilities.negativePrompt.support === 'adjustable' ? negativePrompt : '',
      seed: controlNumber(seed, seedIsAdjustable ? undefined : imageCapabilities.seed.value, 0),
      controlAfterGenerate: seedIsAdjustable ? seedMode : 'fixed',
      seedIncrement: seedIsAdjustable ? seedIncrement : 1,
      steps: controlNumber(
        steps,
        imageCapabilities.steps.support === 'adjustable' ? undefined : imageCapabilities.steps.value,
        35,
      ),
      cfg: controlNumber(
        cfg,
        imageCapabilities.guidance.support === 'adjustable' ? undefined : imageCapabilities.guidance.value,
        4,
      ),
      clipSkip: imageCapabilities.clipSkip.support === 'adjustable'
        ? Number(clipSkip)
        : controlNumber('1', imageCapabilities.clipSkip.value, 1),
      samplerName: effectiveSampler,
      scheduler: effectiveScheduler,
      modelType,
      checkpointName,
      workflowResources: workflowResourceValues,
      imagePipeline,
      aspectRatio: 'custom',
      swapDimensions: false,
      width: imageCapabilities.resolution.support === 'adjustable'
        ? Number(width)
        : imageCapabilities.resolution.defaultWidth || Number(width),
      height: imageCapabilities.resolution.support === 'adjustable'
        ? Number(height)
        : imageCapabilities.resolution.defaultHeight || Number(height),
      batchSize,
      loras: imageCapabilities.loras.support === 'adjustable' ? activeLoras : [],
      hiresFix: {
        enabled: imageCapabilities.hiresFix.support === 'adjustable' && !!effectiveHiresResizeMode && hiresEnabled,
        upscaler: imageCapabilities.hiresFix.controls.upscaler ? hiresUpscaler : 'Latent',
        resizeMode: effectiveHiresResizeMode || 'scale',
        scaleBy: hiresScaleBy,
        targetWidth: Number(hiresTargetWidth),
        targetHeight: Number(hiresTargetHeight),
        steps: imageCapabilities.hiresFix.controls.steps ? Number(hiresSteps) : 0,
        denoise: imageCapabilities.hiresFix.controls.denoise ? hiresDenoise : 0.35,
        cfg: imageCapabilities.hiresFix.controls.cfg ? Number(hiresCfg) : 0,
        samplerName: imageCapabilities.hiresFix.controls.sampler ? hiresSamplerName : 'use_same',
        scheduler: imageCapabilities.hiresFix.controls.scheduler ? hiresScheduler : 'use_same',
      },
      detailerPipeline: effectiveDetailerPipeline,
      outputUpscale: {
        enabled: imageCapabilities.finalModelUpscale.support === 'adjustable' && outputUpscale.enabled,
        modelName: outputUpscaleModel,
        maxDimension: imageCapabilities.finalModelUpscale.maxDimension
          ? outputUpscale.maxDimension
          : 3840,
      },
      tiledVae,
    });
  }, [
    activeLoras,
    batchSize,
    cfg,
    checkpointName,
    clipSkip,
    detailerPipeline,
    height,
    hiresCfg,
    hiresDenoise,
    hiresEnabled,
    hiresResizeMode,
    hiresSamplerName,
    hiresScaleBy,
    hiresScheduler,
    hiresSteps,
    hiresTargetHeight,
    hiresTargetWidth,
    hiresUpscaler,
    imageCapabilities,
    modelType,
    negativePrompt,
    outputUpscale,
    tiledVae,
    samplerName,
    scheduler,
    seed,
    seedIncrement,
    seedMode,
    steps,
    width,
    workflowResourceValues,
    imagePipeline,
  ]);

  const handleSendGenerationControlsToPowerPrompter = React.useCallback(() => {
    try {
      if (!selectedImagePipeline || !modelFamily.trim()) {
        throw new Error('Select a TXT2IMG model pipeline before sending its controls.');
      }
      stageUmbraUiGenerationControlsHandoff({
        modelFamily,
        pipelineName: selectedImageWorkflow?.name || `${modelFamily} TXT2IMG`,
        generation: buildPowerPrompterGenerationControls(),
      });
      setActiveWorkspace('powerprompter');
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Failed to send generation controls to Power Prompter.',
        'error',
      );
    }
  }, [
    buildPowerPrompterGenerationControls,
    modelFamily,
    selectedImagePipeline,
    selectedImageWorkflow?.name,
    setActiveWorkspace,
    showToast,
  ]);

  const imageSeedContext = JSON.stringify([seed, seedMode, seedIncrement, batchSize, activeImageFeature, modelFamily, modelType, checkpointName, workflowResourceValues, img2imgSource.path]);
  const imageSeedContextRef = React.useRef({ key: imageSeedContext, revision: 0 });
  if (imageSeedContextRef.current.key !== imageSeedContext) {
    imageSeedContextRef.current = { key: imageSeedContext, revision: imageSeedContextRef.current.revision + 1 };
  }
  const activeImageOutputFolder = activeImageFeature === 'txt2img' ? activeTxt2imgOutputFolder : img2imgOutputFolder;
  const imageOutputFolderUnavailable = !!activeImageOutputFolder
    && !pinnedOutputFolders.some((folder) => folder.toLowerCase() === activeImageOutputFolder.toLowerCase());
  const imageWidthMin = Math.max(64, imageCapabilities.resolution.minimumWidth ?? 64);
  const imageWidthMax = Math.min(8192, imageCapabilities.resolution.maximumWidth ?? 8192);
  const imageHeightMin = Math.max(64, imageCapabilities.resolution.minimumHeight ?? 64);
  const imageHeightMax = Math.min(8192, imageCapabilities.resolution.maximumHeight ?? 8192);
  const imageQueueBlockReason = !imageControlsHydrated
    ? 'Loading saved image controls'
    : !queueConnected
      ? 'Connecting to the shared queue'
      : !comfyConnected
        ? 'ComfyUI is disconnected'
        : !selectedImageWorkflow
          ? imagePipelineMatch.error || 'Select an image pipeline'
          : !checkpointName
            ? 'Select a model first'
            : missingWorkflowResource
              ? t('generation.selectResource', { resource: translateLegacyUiText(language, missingWorkflowResource.label) })
              : imagePipelineRuntimeIssue
                ? imagePipelineRuntimeIssue
                : imageOutputFolderUnavailable
                  ? 'The selected output folder is no longer pinned. Choose a pinned folder or Default output.'
                : activeMode === 'img2img' && !img2imgSource.path && !img2imgSource.name
                  ? referenceMode ? 'Choose a reference image for Reference2IMG' : 'Choose a source image for IMG2IMG'
                  : !workflowImagePrompt.trim() || (mossJsonEnabled && !promptSegments.some(segment => segment.text.trim() || segment.moss?.text.trim()))
                    ? 'Enter a positive prompt first'
                    : imageCapabilities.resolution.support === 'adjustable'
                      && (!Number.isInteger(Number(width)) || Number(width) < imageWidthMin || Number(width) > imageWidthMax)
                      ? `Enter a whole-number width from ${imageWidthMin} to ${imageWidthMax} pixels.`
                      : imageCapabilities.resolution.support === 'adjustable'
                        && (!Number.isInteger(Number(height)) || Number(height) < imageHeightMin || Number(height) > imageHeightMax)
                        ? `Enter a whole-number height from ${imageHeightMin} to ${imageHeightMax} pixels.`
                        : imageCapabilities.steps.support === 'adjustable'
                          && (!Number.isInteger(Number(steps)) || Number(steps) < 1 || Number(steps) > 10000)
                          ? 'Enter whole-number Steps from 1 to 10000.'
                          : '';
  const handleQueueImage = React.useCallback(async (placement: UmbraQueuePlacement = 'end') => {
    if (imageQueueInFlightRef.current || isQueueing) return;
    if (imageQueueBlockReason) {
      showToast(imageQueueBlockReason, 'error');
      return;
    }
    const effectivePlacement = queueSummary.powerPrompterActive ? placement : 'end';
    if (effectivePlacement === 'interrupt' && !window.confirm(
      'Stop the current Power Prompter image and run this Umbra UI image next?',
    )) return;
    imageQueueInFlightRef.current = true;
    setIsQueueing(true);
    const submittedSeedRevision = imageSeedContextRef.current.revision;
    try {
      const controlNumber = (value: string, capabilityValue: string | number | boolean | undefined) => (
        typeof capabilityValue === 'number' && Number.isFinite(capabilityValue)
          ? capabilityValue
          : Number(value)
      );
      const effectiveSampler = imageCapabilities.sampler.support === 'adjustable'
        ? samplerName
        : typeof imageCapabilities.sampler.value === 'string' ? imageCapabilities.sampler.value : samplerName;
      const effectiveScheduler = imageCapabilities.scheduler.support === 'adjustable'
        ? scheduler
        : typeof imageCapabilities.scheduler.value === 'string' ? imageCapabilities.scheduler.value : scheduler;
      const effectiveHiresResizeMode = resolveUmbraUiHiresResizeMode(
        imageCapabilities.hiresFix,
        hiresResizeMode,
      );
      const effectiveDetailerPipeline = filterUmbraUiDetailerStages(
        imageCapabilities.detailerStages,
        detailerPipeline,
      );
      const seedIsAdjustable = imageCapabilities.seed.support === 'adjustable';
      const queuedSeed = seedIsAdjustable
        ? resolveUmbraUiQueueSeed(seed, seedMode)
        : controlNumber(seed, imageCapabilities.seed.value);
      const queueOptions: UmbraImageQueueOptions = {
        prompt: workflowImagePrompt,
        promptSegments: activeImagePromptSegments,
        negativePrompt: imageCapabilities.negativePrompt.support === 'adjustable' ? negativePrompt : '',
        modelFamily,
        modelType,
        checkpointName,
        workflowResources: workflowResourceValues,
        imagePipeline,
        clipSkip: imageCapabilities.clipSkip.support === 'adjustable'
          ? Number(clipSkip)
          : controlNumber('1', imageCapabilities.clipSkip.value),
        seed: queuedSeed,
        seedMode: seedIsAdjustable ? seedMode : 'fixed',
        seedIncrement: seedIsAdjustable ? seedIncrement : 1,
        steps: controlNumber(steps, imageCapabilities.steps.support === 'adjustable' ? undefined : imageCapabilities.steps.value),
        cfg: controlNumber(cfg, imageCapabilities.guidance.support === 'adjustable' ? undefined : imageCapabilities.guidance.value),
        samplerName: effectiveSampler,
        scheduler: effectiveScheduler,
        width: imageCapabilities.resolution.support === 'adjustable'
          ? Number(width)
          : imageCapabilities.resolution.defaultWidth || Number(width),
        height: imageCapabilities.resolution.support === 'adjustable'
          ? Number(height)
          : imageCapabilities.resolution.defaultHeight || Number(height),
        batchSize,
        outputMode: activeImageFeature,
        outputFolder: activeImageOutputFolder,
        sourceImagePath: activeMode === 'img2img' ? img2imgSource.path : '',
        sourceImageName: activeMode === 'img2img' ? img2imgSource.name : '',
        denoise: referenceMode ? 1 : img2imgDenoise,
        hiresFix: {
          enabled: imageCapabilities.hiresFix.support === 'adjustable' && !!effectiveHiresResizeMode && hiresEnabled,
          upscaler: imageCapabilities.hiresFix.controls.upscaler ? hiresUpscaler : 'Latent',
          resizeMode: effectiveHiresResizeMode || 'scale',
          scaleBy: hiresScaleBy,
          targetWidth: Number(hiresTargetWidth),
          targetHeight: Number(hiresTargetHeight),
          steps: imageCapabilities.hiresFix.controls.steps ? Number(hiresSteps) : 0,
          denoise: imageCapabilities.hiresFix.controls.denoise ? hiresDenoise : 0.35,
          cfg: imageCapabilities.hiresFix.controls.cfg ? Number(hiresCfg) : 0,
          samplerName: imageCapabilities.hiresFix.controls.sampler ? hiresSamplerName : 'use_same',
          scheduler: imageCapabilities.hiresFix.controls.scheduler ? hiresScheduler : 'use_same',
        },
        detailerPipeline: effectiveDetailerPipeline,
        outputUpscale: {
          ...outputUpscale,
          enabled: imageCapabilities.finalModelUpscale.support === 'adjustable' && outputUpscale.enabled,
          modelName: imageCapabilities.finalModelUpscale.modelSelection
            ? outputUpscale.modelName
            : typeof imageCapabilities.finalModelUpscale.value === 'string'
              ? imageCapabilities.finalModelUpscale.value
              : outputUpscale.modelName,
          maxDimension: imageCapabilities.finalModelUpscale.maxDimension
            ? outputUpscale.maxDimension
            : 3840,
        },
        tiledVae,
        loras: imageCapabilities.loras.support === 'adjustable' ? activeLoras : [],
        queuePlacement: effectivePlacement,
      };
      const requestId = await queueImage(queueOptions);
      const generationInfo = snapshotUmbraImageGenerationInfo(
        selectedImageWorkflow?.name || `${modelFamily} ${activeImageFeature === 'ref2img' ? 'Reference2IMG' : activeImageFeature === 'img2img' ? 'IMG2IMG' : 'TXT2IMG'}`,
        queueOptions,
      );
      setLastImageGenerationInfo(generationInfo);
      if (requestId) {
        setQueuedImageGenerationInfo((current) => {
          const entries = [...Object.entries(current), [requestId, generationInfo] as const].slice(-20);
          return Object.fromEntries(entries);
        });
      }
      promptHistoryDirtyRef.current = true;
      promptHistoryRevisionRef.current += 1;
      setPromptHistory((current) => recordUmbraUiPromptHistory(
        current,
        activeImagePromptSegments,
        negativePrompt,
      ));
      if (activeImageFeature === 'img2img' && replaceImg2ImgSourceOnComplete && requestId
        && img2imgSource.imageUrl.startsWith('/api/fs/image?')) {
        const originalPath = String(img2imgSource.originalPath || '').trim();
        if (originalPath) {
          img2imgSourceReplacementRequestsRef.current.set(requestId, { originalPath, queuedAt: Date.now() });
          if (!writeImg2ImgReplacementIntents(img2imgSourceReplacementRequestsRef.current)) {
            img2imgSourceReplacementRequestsRef.current.delete(requestId);
            showToast('Replace original could not be saved. This job will finish without replacing the original.', 'error');
          } else {
            setImg2imgReplacementIntentRevision((current) => current + 1);
          }
        }
      }
      if (seedIsAdjustable && imageSeedContextRef.current.revision === submittedSeedRevision) {
        setSeed((current) => current === seed
          ? String(advanceUmbraUiSeed(queuedSeed, seedMode, seedIncrement, batchSize))
          : current);
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to queue image.', 'error');
    } finally {
      imageQueueInFlightRef.current = false;
      setIsQueueing(false);
    }
  }, [
    activeImageFeature,
    referenceMode,
    batchSize,
    cfg,
    checkpointName,
    clipSkip,
    detailerPipeline,
    height,
    hiresCfg,
    hiresDenoise,
    hiresEnabled,
    hiresResizeMode,
    hiresSamplerName,
    hiresScaleBy,
    hiresScheduler,
    hiresSteps,
    hiresTargetHeight,
    hiresTargetWidth,
    hiresUpscaler,
    imageCapabilities,
    img2imgDenoise,
    img2imgSource,
    imageQueueBlockReason,
    isQueueing,
    activeLoras,
    activeImageOutputFolder,
    modelFamily,
    modelType,
    negativePrompt,
    outputUpscale,
    tiledVae,
    activeImagePromptSegments,
    queueImage,
    queueSummary.powerPrompterActive,
    replaceImg2ImgSourceOnComplete,
    samplerName,
    scheduler,
    seed,
    seedIncrement,
    seedMode,
    selectedImageWorkflow?.name,
    showToast,
    steps,
    width,
    workflowImagePrompt,
    workflowResourceValues,
    imagePipeline,
  ]);

  const handleImagePromptKeyDown = React.useCallback((
    event: React.KeyboardEvent<HTMLTextAreaElement>,
    onValueChange: (value: string) => void,
  ) => {
    if (isUmbraPromptWeightShortcut(event.nativeEvent)) {
      const textarea = event.currentTarget;
      const weighted = applyUmbraPromptWeightToTextarea(
        textarea,
        event.key === 'ArrowUp' ? 0.1 : -0.1,
      );
      if (!weighted) return;
      event.preventDefault();
      onValueChange(weighted.nextValue);
      window.requestAnimationFrame(() => {
        textarea.focus({ preventScroll: true });
        textarea.setSelectionRange(weighted.selectionStart, weighted.selectionEnd);
      });
      return;
    }
    if (isUmbraQueueShortcut(event.nativeEvent)) {
      event.preventDefault();
      void handleQueueImage();
    }
  }, [handleQueueImage]);

  const replaceQueuedImg2ImgSource = React.useCallback(async (requestId: string, resultPath: string) => {
    const intent = img2imgSourceReplacementRequestsRef.current.get(requestId);
    if (!intent || !resultPath) return;
    // Claim before the destructive request so a reload cannot replay it.
    img2imgSourceReplacementRequestsRef.current.delete(requestId);
    if (!writeImg2ImgReplacementIntents(img2imgSourceReplacementRequestsRef.current)) {
      img2imgSourceReplacementRequestsRef.current.set(requestId, intent);
      showToast('Could not safely clear the IMG2IMG replacement intent. The original file was not changed.', 'error');
      return;
    }
    const originalPath = intent.originalPath;
    try {
      const response = await fetch('/api/umbra-ui/image/replace-source', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ originalPath, resultPath }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.success === false) {
        throw new Error(String(payload?.error || 'Failed to replace the original image.'));
      }
      const replacedPath = String(payload?.path || originalPath).trim() || originalPath;
      const revision = String(payload?.revision || Date.now()).trim();
      const replacedFolderPath = replacedPath.replace(/[\\/][^\\/]+$/, '');
      setStandardImg2imgSource((current) => {
        const currentPath = String(current.originalPath || current.path || '').replace(/\\/g, '/');
        if (currentPath !== originalPath.replace(/\\/g, '/')) return current;
        return {
          path: replacedPath,
          originalPath: replacedPath,
          name: '',
          imageUrl: `/api/fs/image?${new URLSearchParams({ path: replacedPath, rev: revision }).toString()}`,
          width: 0,
          height: 0,
        };
      });
      window.dispatchEvent(new CustomEvent('umbra:gallery-content-changed', {
        detail: {
          path: replacedPath,
          mediaPath: replacedPath,
          folderPath: replacedFolderPath,
          reason: 'replace-source',
          source: 'umbra-ui',
          revision,
          modifiedMs: Number(payload?.modifiedMs || Date.now()),
          size: Number(payload?.size || 0),
        },
      }));
      window.dispatchEvent(new CustomEvent('umbra:umbra-ui-output-refresh'));
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to replace the original image.', 'error');
    }
  }, [showToast]);

  React.useEffect(() => {
    if (!queueConnected || img2imgSourceReplacementRequestsRef.current.size <= 0) return;
    const controller = new AbortController();
    const requestIds = [...img2imgSourceReplacementRequestsRef.current.keys()];
    for (const requestId of requestIds) {
      void fetch(`/api/umbra-ui/image/completion-receipt?${new URLSearchParams({ requestId }).toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      }).then(async (response) => {
        if (response.status === 404) return null;
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload?.success === false) {
          throw new Error(String(payload?.error || 'Failed to load the IMG2IMG completion receipt.'));
        }
        return payload?.receipt && typeof payload.receipt === 'object'
          ? payload.receipt as Record<string, unknown> : null;
      }).then((receipt) => {
        if (controller.signal.aborted || !receipt || String(receipt.requestId || '').trim() !== requestId
          || Number(receipt.promptIndex) !== 0) return;
        const status = String(receipt.status || '').trim();
        if (status === 'completed') {
          img2imgReplacementReceiptWarningIdsRef.current.delete(requestId);
          const resultPath = String(receipt.outputPath || '').trim();
          if (resultPath) void replaceQueuedImg2ImgSource(requestId, resultPath);
          else {
            img2imgSourceReplacementRequestsRef.current.delete(requestId);
            writeImg2ImgReplacementIntents(img2imgSourceReplacementRequestsRef.current);
            showToast('The IMG2IMG job finished without a saved image to replace the original.', 'error');
          }
        } else if (status === 'failed' || status === 'canceled' || status === 'interrupted') {
          img2imgReplacementReceiptWarningIdsRef.current.delete(requestId);
          img2imgSourceReplacementRequestsRef.current.delete(requestId);
          writeImg2ImgReplacementIntents(img2imgSourceReplacementRequestsRef.current);
        }
      }).catch((error) => {
        if (controller.signal.aborted) return;
        console.warn('[Umbra UI] Failed to recover IMG2IMG replacement intent:', error);
        if (img2imgReplacementReceiptWarningIdsRef.current.has(requestId)) return;
        img2imgReplacementReceiptWarningIdsRef.current.add(requestId);
        showToast('IMG2IMG replacement status could not be checked. The original image was preserved; reopen Umbra UI to retry recovery.', 'error');
      });
    }
    return () => controller.abort();
  }, [queueConnected, img2imgReplacementIntentRevision, recentSavedImages, queueSummary.completed, queueSummary.failed, queueSummary.canceled, replaceQueuedImg2ImgSource, showToast]);

  const previewProgress = generationPreview?.maxStep
    ? Math.max(0, Math.min(1, generationPreview.step / generationPreview.maxStep))
    : 0;
  const { live, showingLivePreview, saved: selectedOutput } = selectUmbraUiImagePreviewState(
    imagePreviewPrompt,
    generationPreview,
    displayedImage,
  );
  const outputFile = useSavedGenerationPreview(selectedOutput, activeWorkspace === 'umbraui' && (activeMode === 'image' || activeMode === 'img2img'));
  const verifyOutputFile = outputFile.verify;
  const imagePreviewUrl = showingLivePreview ? live!.imageDataUrl : outputFile.src;
  const latestSavedImage = outputFile.src ? outputFile.image : null;
  const imagePreviewIsNsfw = (showingLivePreview ? live : outputFile.image)?.privacyClass === 'nsfw';
  const outputUnavailable = !!selectedOutput && (outputFile.state === 'missing' || outputFile.state === 'unreadable');
  const previewMessage = outputUnavailable
    ? (outputFile.state === 'missing' ? 'Output is no longer at this location' : 'Could not load this output')
    : selectedOutput ? 'Loading output'
      : imagePreviewPrompt?.status === 'submitting' || imagePreviewPrompt?.status === 'running' ? 'Waiting for first preview' : 'Waiting for output';
  const previewOwner = showingLivePreview ? live : outputFile.image ?? selectedOutput;
  const imagePreviewKey = previewOwner && `${previewOwner.requestId}:${previewOwner.promptIndex}:${previewOwner.promptId}`;
  const samplerOptions = modelCatalog.samplers.length > 0
    ? modelCatalog.samplers
    : ['er_sde', 'euler', 'dpmpp_2m_sde'];
  const schedulerOptions = Array.from(new Set([scheduler, ...(activeLoraFamilyKey === 'iris3b' ? ['iris'] : []), ...(modelCatalog.schedulers.length > 0
    ? modelCatalog.schedulers
    : ['simple', 'normal', 'karras'])]));

  React.useEffect(() => {
    const applyMediaHandoff = (handoff: UmbraUiMediaHandoff | null) => {
      if (!handoff) return;
      if (handoff.createdAt <= mediaHandoffAppliedAtRef.current) return;
      mediaHandoffAppliedAtRef.current = handoff.createdAt;
      // Child consumers acknowledge after mounting, not after an arbitrary timeout.
      if (handoff.mode !== 'inpaint' && handoff.mode !== 'video' && handoff.mode !== 'canvas') {
        clearPendingUmbraUiMediaHandoff(handoff);
      }
      if (handoff.mode === 'video') {
        if (handoff.videoProject) setVideoProjectView(true);
        setActiveMode('video');
        return;
      }
      if (handoff.mode === 'txt2img') setActiveMode('image');
      if (handoff.mode === 'img2img') {
        setImg2imgVariant('img2img');
        setActiveMode('img2img');
        setReplaceImg2ImgSourceOnComplete(false);
        setStandardImg2imgSource({
          path: handoff.path,
          originalPath: handoff.originalSourcePath || handoff.path,
          name: '',
          imageUrl: handoff.imageUrl,
          width: 0,
          height: 0,
        });
        if (typeof handoff.generation?.denoise === 'number') {
          setImg2imgDenoise(Math.max(0.01, Math.min(1, handoff.generation.denoise)));
        }
      }
      if (handoff.mode === 'inpaint') setActiveMode('inpaint');
      if (handoff.mode === 'canvas') {
        setActiveMode('canvas');
        setCanvasMediaHandoff(handoff);
      }
      const snapshot = handoff.generation;
      if (!snapshot) return;

      if (snapshot.positivePromptSegments?.length) {
        const segments = snapshot.positivePromptSegments.map((segment) => createUmbraUiPromptSegment(
          segment.text,
          {
            label: segment.label,
            slotType: segment.slotType,
            variantId: segment.variantId,
            variantName: segment.variantName,
            preserveRepeatedTerms: segment.preserveRepeatedTerms,
            moss: segment.moss,
          },
        ));
        setPromptSegments(segments);
        setActivePromptSegmentId(segments[0]?.id || '');
      } else if (snapshot.positivePrompt) {
        const segment = createUmbraUiPromptSegment(snapshot.positivePrompt);
        setPromptSegments([segment]);
        setActivePromptSegmentId(segment.id);
      }
      const hasGenerationControls = Boolean(
        snapshot.checkpointName || snapshot.modelFamily || snapshot.vaeName
        || snapshot.seed !== undefined || snapshot.steps !== undefined || snapshot.cfg !== undefined
        || snapshot.clipSkip !== undefined || snapshot.samplerName || snapshot.scheduler
        || snapshot.denoise !== undefined
        || snapshot.controlAfterGenerate !== undefined || snapshot.seedIncrement !== undefined
        || snapshot.hiresFix || snapshot.detailerPipeline || snapshot.outputUpscale || snapshot.tiledVae
        || Object.keys(snapshot.workflowResources || {}).length > 0 || snapshot.loras.length,
      );
      if (!hasGenerationControls) {
        if (snapshot.negativePrompt) setNegativePrompt(snapshot.negativePrompt);
        return;
      }
      const requestedModelType = snapshot.checkpointName
        ? PRIMARY_MODEL_TYPE_OPTIONS.some((option) => option.value === snapshot.modelType)
          ? snapshot.modelType as PowerPrompterModelType
          : 'checkpoint'
        : '';
      const modelItems = requestedModelType ? getPrimaryModelItems(modelCatalog, requestedModelType) : [];
      const checkpoint = resolveUmbraUiImageHandoffCheckpoint(
        snapshot.checkpointName,
        modelItems,
        modelCatalog.loading,
      );
      const inheritedLoras = snapshot.loras.map((entry) => ({
        ...entry,
        name: resolveLoraCatalogMatch(entry.name, loraCatalog),
      }));
      applyPowerPrompterGenerationControls({
        modelType: requestedModelType,
        modelFamily: snapshot.modelFamily,
        checkpointName: checkpoint,
        negativePrompt: snapshot.negativePrompt,
        seed: snapshot.seed,
        controlAfterGenerate: snapshot.controlAfterGenerate,
        seedIncrement: snapshot.seedIncrement,
        steps: snapshot.steps,
        cfg: snapshot.cfg,
        clipSkip: snapshot.clipSkip,
        samplerName: snapshot.samplerName,
        scheduler: snapshot.scheduler,
        width: snapshot.width,
        height: snapshot.height,
        imagePipeline: snapshot.imagePipeline,
        workflowResources: snapshot.workflowResources,
        loras: inheritedLoras,
        hiresFix: snapshot.hiresFix,
        detailerPipeline: snapshot.detailerPipeline,
        outputUpscale: snapshot.outputUpscale,
        tiledVae: snapshot.tiledVae,
      }, { replace: Boolean(snapshot.checkpointName), modelFamily: snapshot.modelFamily });

      if (snapshot.vaeName) {
        const vaeResource = selectedWorkflowResources.find((resource) => resource.kind === 'vae');
        if (vaeResource) {
          const vaeName = resolveCatalogMatch(snapshot.vaeName, modelCatalog.vaes);
          setWorkflowResourceValues((current) => ({ ...current, [vaeResource.id]: vaeName }));
        }
      }
    };

    const onHandoff = (event: Event) => {
      const handoff = normalizeUmbraUiMediaHandoff((event as CustomEvent).detail);
      if (!handoff) return;
      if (!imageControlsHydrated) {
        pendingMediaHandoffRef.current = handoff;
        return;
      }
      applyMediaHandoff(handoff);
    };
    const onUpscaleHandoff = () => setActiveMode('extras');
    const onMediaToolsHandoff = () => setActiveMode('extras');
    const onExtrasToolRequest = () => setActiveMode('extras');
    const target = window as typeof window & { __umbraPendingUmbraUiMediaHandoff?: unknown };
    let storedHandoff: UmbraUiMediaHandoff | null = null;
    try {
      storedHandoff = normalizeUmbraUiMediaHandoff(JSON.parse(window.sessionStorage.getItem(UMBRA_UI_MEDIA_HANDOFF_KEY) || 'null'));
    } catch { /* best effort */ }
    window.addEventListener(UMBRA_UI_MEDIA_HANDOFF_EVENT, onHandoff);
    if (imageControlsHydrated) {
      const buffered = pendingMediaHandoffRef.current;
      pendingMediaHandoffRef.current = null;
      const pending = normalizeUmbraUiMediaHandoff(target.__umbraPendingUmbraUiMediaHandoff) || storedHandoff;
      applyMediaHandoff(buffered && (!pending || buffered.createdAt >= pending.createdAt) ? buffered : pending);
    }
    window.addEventListener('umbra:umbra-ui-upscale-handoff', onUpscaleHandoff);
    window.addEventListener('umbra:umbra-ui-media-tools-handoff', onMediaToolsHandoff);
    window.addEventListener(UMBRA_UI_EXTRAS_TOOL_EVENT, onExtrasToolRequest);
    return () => {
      window.removeEventListener(UMBRA_UI_MEDIA_HANDOFF_EVENT, onHandoff);
      window.removeEventListener('umbra:umbra-ui-upscale-handoff', onUpscaleHandoff);
      window.removeEventListener('umbra:umbra-ui-media-tools-handoff', onMediaToolsHandoff);
      window.removeEventListener(UMBRA_UI_EXTRAS_TOOL_EVENT, onExtrasToolRequest);
    };
  }, [applyPowerPrompterGenerationControls, imageControlsHydrated, loraCatalog, modelCatalog, selectedWorkflowResources]);

  const [outputHandoffPending, setOutputHandoffPending] = React.useState(false);
  const outputHandoffBusyRef = React.useRef(false);

  const sendPreviewOutput = React.useCallback(async (destination: 'img2img' | 'inpaint' | 'batch' | 'upscale') => {
    if (outputHandoffBusyRef.current || !latestSavedImage) return;
    outputHandoffBusyRef.current = true;
    setOutputHandoffPending(true);
    try {
      if (!await verifyOutputFile()) return;
      const { path, name } = latestSavedImage;
      const imageUrl = imagePreviewUrl;
      if (destination === 'batch' || destination === 'upscale') {
        stageUmbraUiUpscaleHandoff({ path, name, imageUrl, autoStart: destination === 'upscale' });
        setActiveMode('extras');
      } else {
        await stageUmbraUiMediaHandoff({
          mode: destination, path, originalSourcePath: path, name, imageUrl,
          source: 'umbra-ui-latest-output',
        });
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to open the image.', 'error');
    } finally {
      outputHandoffBusyRef.current = false;
      setOutputHandoffPending(false);
    }
  }, [latestSavedImage, imagePreviewUrl, verifyOutputFile, showToast]);

  const modelPickerOpen = modelPickerKind !== null || activeResourcePicker !== null;
  const activePickerItems = activeResourcePicker
    ? getWorkflowResourceItems(activeResourcePicker, modelCatalog)
    : modelPickerKind === 'lora'
      ? loraCatalog
      : primaryModelPickerItems;
  const activePickerSelection = activeResourcePicker
    ? String(workflowResourceValues[activeResourcePicker.id] || activeResourcePicker.defaultValue || '')
    : modelPickerKind === 'checkpoint'
      ? checkpointName
      : '';
  const primaryModelLabel = 'Model';
  const activePickerTitle = activeResourcePicker
    ? `${activeResourcePicker.label} Browser`
    : modelPickerKind === 'checkpoint'
      ? 'Model Browser'
      : undefined;
  const activePickerSearchPlaceholder = activeResourcePicker
    ? `Search ${activeResourcePicker.label.toLowerCase()} files...`
    : modelPickerKind === 'checkpoint'
      ? 'Search models by name or folder...'
      : undefined;
  const activePickerConfirmLabel = activeResourcePicker
    ? `Use ${activeResourcePicker.label}`
    : modelPickerKind === 'checkpoint'
      ? 'Use Model'
      : undefined;
  const activeImageModelFamilies = imageModelFamilies;
  const handleSkipUmbraJob = React.useCallback(async () => {
    if (queueControlBusy) return;
    setQueueControlBusy('skip');
    try {
      await skipActiveUmbraJob();
      showToast('Skipped the current Umbra UI generation.', 'success', 'generation');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to skip the current generation.', 'error');
    } finally {
      setQueueControlBusy('');
    }
  }, [queueControlBusy, showToast, skipActiveUmbraJob]);
  const handleStopAllUmbraJobs = React.useCallback(async () => {
    if (queueControlBusy) return;
    setQueueControlBusy('stop');
    try {
      await stopAllUmbraJobs();
      showToast('Stop requested for Umbra UI generations.', 'success', 'generation');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Failed to stop Umbra UI generations.', 'error');
    } finally {
      setQueueControlBusy('');
    }
  }, [queueControlBusy, showToast, stopAllUmbraJobs]);

  const phoneImageGeneration = remoteMode === 'phone' && (activeMode === 'image' || activeMode === 'img2img');
  const imageQueueDisabled = isQueueing || !!imageQueueBlockReason;
  const imageQueueTitle = imageQueueBlockReason || (activeMode === 'img2img'
    ? referenceMode ? 'Generate a new image using this visual reference' : 'Queue this source through the locked Umbra UI IMG2IMG pipeline'
    : 'Queue this image through the locked Umbra UI pipeline');
  const mobilePromptCatalogAction = remoteMode === 'phone' ? (
    <UmbraMobilePromptCatalog
      enabledCSVs={catalogEnabledCSVs}
      onToggleCSV={handleToggleCatalogCSV}
      onInsert={handleCatalogInsert}
      onBeforeOpen={(trigger) => {
        const editor = trigger.closest('[data-umbra-positive-prompt-editor]');
        if (lastCatalogTargetRef.current && editor?.contains(lastCatalogTargetRef.current)) return;
        const target = editor?.querySelector('textarea');
        if (!target) return;
        lastCatalogTargetRef.current = target;
        lastCatalogSelectionRef.current = { target, start: target.selectionStart, end: target.selectionEnd };
      }}
    />
  ) : undefined;
  const imagePromptControls = (
    <div className={phoneImageGeneration ? 'relative space-y-3' : 'relative'}>
      <>
        <UmbraPositivePromptEditor
        mossSupported={normalizeUmbraUiModelFamilyKey(modelFamily) === 'mossimage'}
        singleField={phoneImageGeneration && !mossJsonEnabled}
        segments={promptSegments}
        activeSegmentId={activePromptSegmentId}
        onChange={setPromptSegments}
        onActiveSegmentChange={setActivePromptSegmentId}
        heading="Positive Prompt"
        headerAction={mobilePromptCatalogAction}
        history={promptHistory}
        onRememberCurrent={rememberCurrentPrompt}
        onRestoreHistory={restorePromptHistoryEntry}
        onRemoveHistory={removePromptHistoryEntry}
        onClearHistory={clearPromptHistory}
        onSubmit={() => { void handleQueueImage(imageQueuePlacement.effectivePlacement); }}
      />

      {imageCapabilities.negativePrompt.support === 'adjustable' ? (
        <UmbraMobileSettingsSection enabled={phoneImageGeneration} title="Negative prompt" summary={negativePrompt.trim() ? 'Configured' : 'None'}>
        <label className="block space-y-1.5">
          <span className={labelClass}>Negative Prompt</span>
          <AutoSizePromptTextarea
            value={negativePrompt}
            onChange={(event) => setNegativePrompt(event.target.value)}
            onKeyDown={(event) => handleImagePromptKeyDown(event, setNegativePrompt)}
            placeholder="Negative prompt"
            className={`${inputClass} min-h-20 resize-y leading-relaxed`}
          />
        </label>
        </UmbraMobileSettingsSection>
      ) : null}

      </>
    </div>
  );

  const img2imgSourceControls = (
    <UmbraImg2ImgSourceControls
      key={img2imgVariant}
      source={img2imgSource}
      referenceOnly={referenceMode}
      referenceSettingsDisabled={!imageControlsHydrated}
      referenceSettings={imagePipeline.mossReference}
      onReferenceSettingsChange={(mossReference) => setImagePipeline(current => ({ ...current, mossReference }))}
      denoise={img2imgDenoise}
      replaceSourceOnComplete={replaceImg2ImgSourceOnComplete}
      onSourceChange={setImg2imgSource}
      onDenoiseChange={setImg2imgDenoise}
      onReplaceSourceOnCompleteChange={setReplaceImg2ImgSourceOnComplete}
      onUseSourceSize={(sourceWidth, sourceHeight) => {
        if (sourceWidth <= 0 || sourceHeight <= 0) return;
        syncImageDimensions(
          Math.max(64, Math.round(sourceWidth / 8) * 8),
          Math.max(64, Math.round(sourceHeight / 8) * 8),
        );
      }}
      showToast={showToast}
    />
  );

  const imageQueueControls = (
    <PipelineControls
      queueSummary={queueSummary}
      onQueueImage={(placement) => void handleQueueImage(placement)}
      placement={imageQueuePlacement.placement}
      onPlacementChange={imageQueuePlacement.setPlacement}
      effectivePlacement={imageQueuePlacement.effectivePlacement}
      onSendControlsToPowerPrompter={activeMode === 'image'
        ? handleSendGenerationControlsToPowerPrompter
        : undefined}
      sendControlsDisabled={!imageControlsHydrated || !selectedImagePipeline || !checkpointName}
      sendControlsTitle={!imageControlsHydrated
        ? 'Loading saved image controls'
        : !selectedImagePipeline
          ? 'Select a TXT2IMG model pipeline first'
          : !checkpointName
            ? 'Select a model first'
            : 'Apply this TXT2IMG pipeline, model, LoRAs, seed, resolution, hires fix, detailers, and upscale settings to the active PPCard'}
      isQueueing={isQueueing}
      queueLabel={activeMode === 'img2img' ? referenceMode ? 'Generate Reference2IMG' : 'Generate IMG2IMG' : 'Generate Image'}
      queueDisabled={imageQueueDisabled}
      queueTitle={imageQueueTitle}
      showGenerateButton={false}
      flushTop={activeMode === 'image'}
    />
  );
  const activeImageGenerationInfo = (
    queueSummary.umbraUiRunning > 0 && queueSummary.umbraUiActiveRequestId
      ? queuedImageGenerationInfo[queueSummary.umbraUiActiveRequestId]
      : null
  ) || (queueSummary.running > 0 ? null : lastImageGenerationInfo);

  const videoReviewPanel = <div className="flex h-full min-h-0 flex-col">
    <UmbraQueueEmergencyControls
      queueSummary={queueSummary}
      queueConnected={queueConnected}
      busyAction={queueControlBusy}
      onSkip={() => void handleSkipUmbraJob()}
      onStopAll={() => void handleStopAllUmbraJobs()}
    />
    <UmbraVideoQueuePanel
      previewJobId={videoPreviewJob?.id || null}
      onPreviewJob={(id) => { setVideoPreviewJobId(id); setVideoPreviewRevision((revision) => revision + 1); }}
      jobs={videoJobs}
      loading={videoJobsLoading}
      error={videoJobsError}
      queueVideo={queueVideo}
      queueOfficialVideo={queueOfficialVideo}
      onLoadIntoEditor={(draft) => {
        setVideoEditorDraft(draft);
        if (videoRoutePolicy === 'dasiwa-only') showToast('Adapted draft held. Restore All video routes to edit it.', 'info');
      }}
      onRefresh={refreshVideoJobs}
      onClear={clearVideoJobs}
    />
  </div>;

  return (
    <div
      ref={workspaceRootRef}
      onFocusCapture={handleCatalogFocusCapture}
      onSelectCapture={handleCatalogFocusCapture}
      data-umbra-ui-workspace=""
      data-appbar-collapsed={appSidebarCollapsed ? '1' : '0'}
      className="relative flex h-full min-h-0 flex-col bg-[var(--umbra-bg)] text-zinc-100"
    >
      <header data-umbra-ui-header="" className="flex min-h-14 flex-wrap items-center gap-3 border-b border-white/10 bg-black/30 px-4 py-1.5 max-[1140px]:gap-2 max-[1140px]:px-3">
        <PanelsTopLeft size={16} className="text-[var(--umbra-accent)] max-[1140px]:hidden" />
        <div className="text-xs font-black uppercase tracking-[0.18em] max-[1140px]:hidden">Umbra UI</div>
        <div className="h-4 w-px bg-white/10 max-[1140px]:hidden" />
        {remoteMode === 'phone' ? (
          <div data-umbra-ui-mobile-mode-picker="" className="min-w-0 flex-1">
            <UmbraSelect
              value={activeMode === 'img2img' ? img2imgVariant : activeMode}
              options={[
                { value: 'image', label: 'TXT2IMG', icon: <ImageIcon size={14} /> },
                { value: 'prompter', label: 'Prompter', icon: <Notebook size={14} /> },
                { value: 'img2img', label: 'IMG2IMG', icon: <Images size={14} /> },
                { value: 'ref2img', label: 'Reference2IMG', icon: <Images size={14} />, description: 'MOSS visual-reference generation' },
                { value: 'inpaint', label: 'Inpaint', icon: <Paintbrush size={14} /> },
                { value: 'video', label: 'Video', icon: <Clapperboard size={14} />, badge: 'BETA' },
                { value: 'extras', label: 'Extras', icon: <ImageUp size={14} /> },
                { value: 'comfyui', label: 'ComfyUI', icon: <img src={comfyLogo} alt="" className="h-4 w-4" /> },
                { value: 'queue', label: 'Queue Manager', icon: <ListOrdered size={14} /> },
              ]}
              onValueChange={(nextValue) => {
                if (nextValue === 'img2img' || nextValue === 'ref2img') {
                  navigateWorkspace('img2img', nextValue);
                } else navigateWorkspace(nextValue as UmbraGenerationMode);
              }}
              ariaLabel={t('nav.umbraUiWorkspace')}
              menuTitle="Umbra UI"
              menuSubtitle={t('nav.chooseWorkspace')}
              leadingIcon={<PanelsTopLeft size={15} />}
              buttonClassName="h-11 border-white/10 bg-black/30 px-3 font-black uppercase tracking-[0.08em] text-[var(--umbra-text)]"
            />
          </div>
        ) : (
          <div
            ref={modeNavigationRef}
            data-umbra-ui-mode-nav=""
            data-umbra-ui-canvas-enabled={canvasEnabled ? 'true' : 'false'}
            className="inline-flex h-9 min-w-0 max-w-full shrink overflow-x-auto rounded-md border border-white/10 bg-black/25 [&>button]:shrink-0"
          >
          <button
            type="button"
            data-umbra-ui-mode="image"
            onClick={() => navigateWorkspace('image')}
            className={cn(
              'inline-flex items-center gap-2 px-3 text-[10px] font-black uppercase tracking-[0.11em] transition-colors',
              activeMode === 'image' ? 'bg-cyan-500/[0.12] text-cyan-100' : 'text-zinc-600 hover:text-zinc-300',
            )}
          >
            <ImageIcon size={13} /> TXT2IMG
          </button>
          <button
            type="button"
            data-umbra-ui-mode="prompter"
            onClick={() => navigateWorkspace('prompter')}
            className={cn(
              'inline-flex items-center gap-2 border-l border-white/10 px-3 text-[10px] font-black uppercase tracking-[0.11em] transition-colors',
              activeMode === 'prompter' ? 'bg-emerald-500/[0.12] text-emerald-100' : 'text-zinc-600 hover:text-zinc-300',
            )}
          >
            <Notebook size={13} /> Prompter
          </button>
          <div data-umbra-ui-mode="img2img" className="self-stretch border-l border-white/10">
            <UmbraSelect
              ariaLabel="Image workspace" menuTitle="Image workspace"
              value={img2imgVariant} leadingIcon={<Images size={13} />}
              options={[
                { value: 'img2img', label: 'IMG2IMG', description: 'Transform a source image with adjustable denoise.' },
                { value: 'ref2img', label: 'Reference2IMG', description: 'Generate from a visual reference. MOSS support available.' },
              ]}
              onValueChange={(value) => {
                if (value === 'img2img' || value === 'ref2img') {
                  navigateWorkspace('img2img', value);
                }
              }}
              buttonClassName={cn('h-full min-h-8 rounded-none border-0 bg-transparent px-3 text-[10px] font-black uppercase tracking-[0.11em]',
                activeMode === 'img2img' ? 'bg-[color-mix(in_srgb,var(--umbra-accent)_12%,transparent)] text-[var(--umbra-accent)]' : 'text-zinc-500 hover:text-zinc-300')}
            />
          </div>
          <button
            type="button"
            data-umbra-ui-mode="inpaint"
            onClick={() => navigateWorkspace('inpaint')}
            className={cn(
              'inline-flex items-center gap-2 border-l border-white/10 px-3 text-[10px] font-black uppercase tracking-[0.11em] transition-colors',
              activeMode === 'inpaint' ? 'bg-rose-500/[0.12] text-rose-100' : 'text-zinc-600 hover:text-zinc-300',
            )}
          >
            <Paintbrush size={13} /> Inpaint
          </button>
          {canvasEnabled ? (
            <div data-umbra-ui-mode="canvas" className="self-stretch border-l border-white/10">
              <UmbraSelect
                ariaLabel="Canvas workspace" menuTitle="Canvas workspace"
                value={activeMode === 'edit' ? 'edit' : 'canvas'}
                leadingIcon={activeMode === 'edit' && !mossLayoutWorkspace ? <Paintbrush size={13} /> : <Layers3 size={13} />}
                options={[
                  { value: 'canvas', label: 'Canvas', icon: <Layers3 size={13} /> },
                  { value: 'edit', label: mossLayoutWorkspace ? 'MOSS Layout' : 'Edit', icon: mossLayoutWorkspace ? <Layers3 size={13} /> : <Paintbrush size={13} />, disabled: !editWorkspaceAvailable,
                    description: mossLayoutWorkspace ? 'Generate new compositions from prompts and layout boxes. Source images are not edited.'
                      : editWorkspaceAvailable ? 'Edit a source image with a supported instruction-editing model.' : 'Select a supported edit model to enable Edit.' },
                ]}
                onValueChange={(value) => {
                  if (value === 'canvas' || (value === 'edit' && editWorkspaceAvailable)) navigateWorkspace(value);
                }}
                buttonClassName={cn('h-full min-h-8 rounded-none border-0 bg-transparent px-3 text-[10px] font-black uppercase tracking-[0.11em]',
                  activeMode === 'canvas' || activeMode === 'edit' ? 'bg-cyan-500/[0.12] text-cyan-100' : 'text-zinc-600 hover:text-zinc-300')}
              />
            </div>
          ) : null}
          <button
            type="button"
            data-umbra-ui-mode="video"
            onClick={() => navigateWorkspace('video')}
            className={cn(
              'inline-flex items-center gap-2 border-l border-white/10 px-3 text-[10px] font-black uppercase tracking-[0.11em] transition-colors',
              activeMode === 'video' ? 'bg-fuchsia-500/[0.12] text-fuchsia-100' : 'text-zinc-600 hover:text-zinc-300',
            )}
          >
            <Clapperboard size={13} /> Video
            <span className="border border-fuchsia-300/35 bg-fuchsia-400/[0.10] px-1 py-px font-mono text-[7px] leading-3 text-fuchsia-200">BETA</span>
          </button>
          <button
            type="button"
            data-umbra-ui-mode="extras"
            onClick={() => navigateWorkspace('extras')}
            className={cn(
              'inline-flex items-center gap-2 border-l border-white/10 px-3 text-[10px] font-black uppercase tracking-[0.11em] transition-colors',
              activeMode === 'extras' ? 'bg-amber-500/[0.12] text-amber-100' : 'text-zinc-600 hover:text-zinc-300',
            )}
          >
            <ImageUp size={13} /> Extras
          </button>
          <button
            type="button"
            data-umbra-ui-mode="comfyui"
            onClick={() => navigateWorkspace('comfyui')}
            title="ComfyUI workspace"
            className={cn(
              'inline-flex items-center gap-2 border-l border-white/10 px-3 text-[10px] font-black uppercase transition-colors',
              activeMode === 'comfyui' ? 'bg-white/10 text-zinc-100' : 'text-zinc-500 hover:text-zinc-200',
            )}
          >
            <img src={comfyLogo} alt="" className="h-5 w-5 shrink-0" /> ComfyUI
          </button>
          </div>
        )}
        <div data-umbra-ui-header-actions="" className="ml-auto flex shrink-0 items-center gap-2">
          <UmbraQueueManagerButton remaining={queueSummary.remaining} active={activeMode === 'queue'} onClick={openQueueManager} />
          <UmbraQueueEmergencyControls
            queueSummary={queueSummary}
            queueConnected={queueConnected}
            busyAction={queueControlBusy}
            onSkip={() => void handleSkipUmbraJob()}
            onStopAll={() => void handleStopAllUmbraJobs()}
          />
          <span className={cn(
            'h-1.5 w-1.5 rounded-full shadow-[0_0_7px_currentColor]',
            comfyConnected ? 'bg-emerald-400 text-emerald-400' : 'bg-zinc-700 text-zinc-700',
          )} />
          <span data-umbra-ui-comfy-label="" className="text-[10px] font-black uppercase tracking-[0.12em] text-zinc-400">
            {comfyConnected ? 'ComfyUI Ready' : 'ComfyUI Offline'}
          </span>
        </div>
      </header>

      {remoteMode === 'tablet' && activeMode === 'image' ? (
        <UmbraTabletPanelNavigation panels={tabletPanels} onToggle={toggleTabletPanel} />
      ) : null}
      <div
        data-umbra-ui-body=""
        data-umbra-ui-active-mode={activeMode}
        data-tablet-generation={tabletPanels.generation ? 'shown' : 'hidden'}
        data-tablet-prompt={tabletPanels.prompt ? 'shown' : 'hidden'}
        className={cn(
          'grid min-h-0 flex-1',
          activeMode === 'video'
            ? 'grid-cols-[minmax(0,1fr)]'
            : activeMode === 'canvas' || activeMode === 'edit' || activeMode === 'comfyui' || prompterSurfaceActive
              ? 'grid-cols-[minmax(0,1fr)]'
            : activeMode === 'image'
              ? 'grid-cols-[clamp(300px,24vw,380px)_clamp(280px,22vw,360px)_minmax(300px,1fr)]'
            : activeMode === 'extras'
              ? 'grid-cols-2'
              : 'grid-cols-[minmax(360px,400px)_minmax(320px,1fr)]',
        )}
      >
        {modeIsMounted('comfyui') ? (
          <div className={activeMode === 'comfyui' ? 'relative h-full min-h-0 min-w-0' : activeMode === 'video' ? 'absolute inset-0 invisible pointer-events-none -z-10' : 'hidden'} aria-hidden={activeMode !== 'comfyui'}>
            {renderComfyWorkspace(activeMode === 'comfyui')}
          </div>
        ) : null}
        {modeIsMounted('prompter') || modeIsMounted('queue') ? (
          <div
            data-umbra-ui-power-prompter=""
            className={prompterSurfaceActive ? 'h-full min-h-0 min-w-0 flex-1 overflow-hidden' : 'hidden'}
            aria-hidden={!prompterSurfaceActive}
          >
            <React.Suspense fallback={null}>
            <PowerPrompter
              overlayMode={false}
              isActive={prompterSurfaceActive}
              queueManagerActive={activeMode === 'queue'}
              onOpenQueueManager={openQueueManager}
              onOpenPrompter={openPrompter}
            />
            </React.Suspense>
          </div>
        ) : null}
        {canvasEnabled && (modeIsMounted('canvas') || modeIsMounted('edit')) ? (
          <div className={activeMode === 'canvas' || activeMode === 'edit' ? 'contents' : 'hidden'} aria-hidden={activeMode !== 'canvas' && activeMode !== 'edit'}>
            <React.Suspense fallback={null}>
            <UmbraCanvasWorkspace
              onCatalogTriggerContainerChange={setCanvasCatalogTriggerContainer}
              active={activeMode === 'canvas' || activeMode === 'edit'}
              editingWorkspace={activeMode === 'edit'}
              workflowResourceControls={<UmbraWorkflowResourceControls
                workflowName={inpaintPipelineMatch.workflow?.name || 'Selected workflow'} modelFamily={modelFamily}
                resources={selectedWorkflowResources} values={workflowResourceValues}
                getOptions={(resource) => getWorkflowResourceItems(resource, modelCatalog)}
                onChoose={openWorkflowResourcePicker} onChange={updateWorkflowResource}
              />}
              capabilities={inpaintCapabilities}
              canvasCapabilities={inpaintCanvasCapabilities}
              controlLayersAvailable={inpaintControlLayersAvailable}
              controlLayersReason={inpaintControlLayersReason}
              controlAdapterTypes={inpaintControlAdapterTypes}
              controlModes={inpaintCanvasCapabilities.controlLayers.modes}
              controlModels={modelCatalog.controlnets}
              animaLlliteModels={modelCatalog.animaLlliteModels}
              modelPatchModels={modelCatalog.modelPatches}
              referenceLayersAvailable={inpaintReferenceLayersAvailable}
              referenceLayersReason={inpaintReferenceLayersReason}
              referenceMethods={inpaintReferenceAvailability.methods}
              styleModels={modelCatalog.styleModels}
              ipAdapterModels={compatibleIpAdapterModels}
              visionModels={modelCatalog.clipVision}
              inpaintAdapter={inpaintPipelineMatch.pipeline?.inpaintAdapter || 'native_edit'}
              modelFamily={modelFamily}
              modelFamilyOptions={inpaintModelFamilies}
              onModelFamilyChange={handleModelFamilyChange}
              modelSource={modelType}
              modelSourceOptions={inpaintModelTypeOptions}
              onModelSourceChange={handleModelTypeChange}
              modelLabel={primaryModelLabel}
              pipelineError={inpaintPipelineMatch.error}
              checkpointName={checkpointName}
              checkpointAvailableCount={primaryModelPickerItems.length}
              checkpointLoading={modelCatalog.loading}
              checkpointError={modelCatalog.error}
              onOpenCheckpointPicker={openPrimaryModelPicker}
              onRefreshModelCatalog={refreshModelCatalog}
              loras={activeLoras}
              onLorasChange={replaceActiveLoras}
              imagePipeline={imagePipeline}
              onImagePipelineChange={setImagePipeline}
              workflowResources={workflowResourceValues}
              loraAvailableCount={loraCatalog.length}
              onOpenLoraPicker={openLoraPicker}
              clipSkip={clipSkip}
              onClipSkipChange={setClipSkip}
              promptSegments={promptSegments}
              activePromptSegmentId={activePromptSegmentId}
              onPromptSegmentsChange={setPromptSegments}
              onActivePromptSegmentChange={setActivePromptSegmentId}
              negativePrompt={negativePrompt}
              onNegativePromptChange={setNegativePrompt}
              seed={seed}
              seedMode={seedMode}
              seedIncrement={seedIncrement}
              onSeedChange={setSeed}
              onSeedModeChange={setSeedMode}
              onSeedIncrementChange={setSeedIncrement}
              steps={steps}
              onStepsChange={setSteps}
              cfg={cfg}
              onCfgChange={setCfg}
              samplerName={samplerName}
              onSamplerNameChange={setSamplerName}
              scheduler={scheduler}
              onSchedulerChange={setScheduler}
              samplerOptions={samplerOptions}
              schedulerOptions={schedulerOptions}
              tiledVae={tiledVae}
              onTiledVaeChange={setTiledVae}
              hiresFix={{
                enabled: hiresEnabled,
                upscaler: hiresUpscaler,
                resizeMode: hiresResizeMode,
                scaleBy: hiresScaleBy,
                targetWidth: Number(hiresTargetWidth) || 0,
                targetHeight: Number(hiresTargetHeight) || 0,
                steps: Number(hiresSteps) || 0,
                denoise: hiresDenoise,
                cfg: Number(hiresCfg) || 0,
                samplerName: hiresSamplerName,
                scheduler: hiresScheduler,
              }}
              onHiresFixChange={(next) => {
                setHiresEnabled(next.enabled);
                setHiresUpscaler(next.upscaler);
                setHiresResizeMode(next.resizeMode);
                setHiresScaleBy(next.scaleBy);
                setHiresTargetWidth(String(next.targetWidth));
                setHiresTargetHeight(String(next.targetHeight));
                setHiresSteps(String(next.steps));
                setHiresDenoise(next.denoise);
                setHiresCfg(String(next.cfg));
                setHiresSamplerName(next.samplerName);
                setHiresScheduler(next.scheduler);
              }}
              upscaleModels={modelCatalog.upscaleModels}
              detailerPipeline={detailerPipeline}
              onDetailerPipelineChange={handleDetailerPipelineChange}
              detectorModels={modelCatalog.detectorModels}
              samModels={modelCatalog.samModels}
              outputUpscale={outputUpscale}
              onOutputUpscaleChange={setOutputUpscale}
              pinnedOutputFolders={pinnedOutputFolders}
              comfyConnected={comfyConnected}
              mediaHandoff={canvasMediaHandoff}
              onMediaHandoffConsumed={clearCanvasMediaHandoff}
              onRestoreGenerationSettings={(settings) => {
                const restoredSegments = settings.promptSegments.map((segment) => ({ ...segment }));
                if (restoredSegments.length > 0) {
                  setPromptSegments(restoredSegments);
                  setActivePromptSegmentId(restoredSegments[0].id);
                }
                applyPowerPrompterGenerationControls({
                  ...settings,
                  modelType: settings.modelSource,
                  controlAfterGenerate: settings.seedMode,
                }, { replace: true, modelFamily: settings.modelFamily });
                setTiledVae(settings.tiledVae as unknown as PowerPrompterTiledVaeControls);
              }}
            />
            </React.Suspense>
          </div>
        ) : null}
        {modeIsMounted('extras') ? (
          <div className={activeMode === 'extras' ? 'contents' : 'hidden'} aria-hidden={activeMode !== 'extras'}>
            <React.Suspense fallback={null}>
            <UmbraExtrasWorkspace
              active={activeMode === 'extras'}
              remoteMode={remoteMode}
              upscaleModels={modelCatalog.upscaleModels}
              modelName={outputUpscale.modelName}
              maxDimension={outputUpscale.maxDimension}
              onModelNameChange={(modelName) => setOutputUpscale((current) => ({ ...current, modelName }))}
              onMaxDimensionChange={(maxDimension) => setOutputUpscale((current) => ({ ...current, maxDimension }))}
              comfyConnected={comfyConnected}
              queueSummary={queueSummary}
            />
            </React.Suspense>
          </div>
        ) : null}
        {modeIsMounted('inpaint') ? (
          <div className={inpaintWorkspaceActive ? 'contents' : 'hidden'} aria-hidden={!inpaintWorkspaceActive}>
            <React.Suspense fallback={null}>
            <UmbraInpaintWorkspace
            active={inpaintWorkspaceActive}
            phoneMode={remoteMode === 'phone'}
            promptHeaderAction={mobilePromptCatalogAction}
            capabilities={inpaintCapabilities}
            inpaintAdapter={inpaintPipelineMatch.pipeline?.inpaintAdapter || 'native_edit'}
            modelFamily={modelFamily}
            modelFamilyOptions={inpaintModelFamilies}
            onModelFamilyChange={handleModelFamilyChange}
            modelSource={modelType}
            modelSourceOptions={inpaintModelTypeOptions}
            onModelSourceChange={handleModelTypeChange}
            modelLabel={primaryModelLabel}
            pipelineError={inpaintPipelineMatch.error}
            controlLayersAvailable={inpaintControlLayersAvailable}
            controlLayersReason={inpaintControlLayersReason}
            controlLayersMaxLayers={inpaintCanvasCapabilities.controlLayers.maxLayers}
            controlAdapterTypes={inpaintControlAdapterTypes}
            controlModes={inpaintCanvasCapabilities.controlLayers.modes}
            controlModels={modelCatalog.controlnets}
            animaLlliteModels={modelCatalog.animaLlliteModels}
            modelPatchModels={modelCatalog.modelPatches}
            controlPreprocessors={modelCatalog.controlPreprocessors}
            referenceLayersAvailable={inpaintReferenceLayersAvailable}
            referenceLayersReason={inpaintReferenceLayersReason}
            referenceLayersMaxLayers={inpaintCanvasCapabilities.referenceLayers.maxLayers}
            referenceMethods={inpaintReferenceAvailability.methods}
            styleModels={modelCatalog.styleModels}
            ipAdapterModels={compatibleIpAdapterModels}
            visionModels={modelCatalog.clipVision}
            seamlessAvailable={inpaintCanvasCapabilities.seamless.support !== 'unsupported'
              && inpaintCanvasCapabilities.seamless.axes.length > 0}
            seamlessReason={inpaintCanvasCapabilities.seamless.reason}
            seamlessAxes={inpaintCanvasCapabilities.seamless.axes}
            checkpointName={checkpointName}
            checkpointAvailableCount={primaryModelPickerItems.length}
            checkpointLoading={modelCatalog.loading}
            checkpointError={modelCatalog.error}
            onOpenCheckpointPicker={openPrimaryModelPicker}
            onRefreshModelCatalog={refreshModelCatalog}
            loras={activeLoras}
            onLorasChange={replaceActiveLoras}
            imagePipeline={imagePipeline}
              onImagePipelineChange={setImagePipeline}
              workflowResources={workflowResourceValues}
            loraAvailableCount={loraCatalog.length}
            onOpenLoraPicker={openLoraPicker}
            clipSkip={clipSkip}
            onClipSkipChange={setClipSkip}
            prompt={prompt}
            promptSegments={promptSegments}
            activePromptSegmentId={activePromptSegmentId}
            onPromptSegmentsChange={setPromptSegments}
            onActivePromptSegmentChange={setActivePromptSegmentId}
            negativePrompt={negativePrompt}
            onNegativePromptChange={setNegativePrompt}
            seed={seed}
            onSeedChange={setSeed}
            seedMode={seedMode}
            onSeedModeChange={setSeedMode}
            seedIncrement={seedIncrement}
            onSeedIncrementChange={setSeedIncrement}
            steps={steps}
            onStepsChange={setSteps}
            cfg={cfg}
            onCfgChange={setCfg}
            samplerName={samplerName}
            onSamplerNameChange={setSamplerName}
            scheduler={scheduler}
            onSchedulerChange={setScheduler}
            samplerOptions={samplerOptions}
            schedulerOptions={schedulerOptions}
            samModels={modelCatalog.samModels}
            upscaleModels={modelCatalog.upscaleModels}
            img2imgDetailerActiveCount={detailerPipeline.filter((stage) => stage.enabled).length}
            img2imgDetailerStageCount={detailerPipeline.length}
            detailerPipeline={detailerPipeline}
            onDetailerPipelineChange={handleDetailerPipelineChange}
            detectorModels={modelCatalog.detectorModels}
            hiresFix={{
              enabled: hiresEnabled,
              upscaler: hiresUpscaler,
              resizeMode: hiresResizeMode,
              scaleBy: hiresScaleBy,
              targetWidth: Number(hiresTargetWidth) || 0,
              targetHeight: Number(hiresTargetHeight) || 0,
              steps: Number(hiresSteps) || 0,
              denoise: hiresDenoise,
              cfg: Number(hiresCfg) || 0,
              samplerName: hiresSamplerName,
              scheduler: hiresScheduler,
            }}
            onHiresFixChange={(next) => {
              setHiresEnabled(next.enabled);
              setHiresUpscaler(next.upscaler);
              setHiresResizeMode(next.resizeMode);
              setHiresScaleBy(next.scaleBy);
              setHiresTargetWidth(String(next.targetWidth));
              setHiresTargetHeight(String(next.targetHeight));
              setHiresSteps(String(next.steps));
              setHiresDenoise(next.denoise);
              setHiresCfg(String(next.cfg));
              setHiresSamplerName(next.samplerName);
              setHiresScheduler(next.scheduler);
            }}
            tiledVae={tiledVae}
            onTiledVaeChange={setTiledVae}
            onImg2imgDetailersEnabledChange={(enabled) => {
              setDetailerPipeline((current) => current.map((stage) => ({ ...stage, enabled })));
            }}
            comfyConnected={comfyConnected}
              showToast={showToast}
            />
            </React.Suspense>
          </div>
        ) : null}
        {modeIsMounted('image') || modeIsMounted('img2img') ? (
          <div
            className={activeMode === 'image' || activeMode === 'img2img' ? 'contents' : 'hidden'}
            aria-hidden={activeMode !== 'image' && activeMode !== 'img2img'}
          >
          <section data-umbra-ui-generation-panel="" className="min-h-0 overflow-y-auto border-r border-white/10 bg-black/15 p-4 custom-scrollbar">
          {phoneImageGeneration ? <div data-umbra-mobile-image-prompt="" className="mb-3">
            {imagePromptControls}
            {imageQueueBlockReason ? <p role="status" className="mt-2 text-[11px] text-zinc-400">{imageQueueBlockReason}</p> : null}
          </div> : null}
          <div className={phoneImageGeneration ? 'hidden' : 'mb-3 flex items-center gap-2'}>
            <Sparkles size={14} className="text-cyan-300" />
            <h2 className="text-xs font-black uppercase tracking-[0.14em] text-zinc-200">Generation</h2>
          </div>

          <div className="space-y-3">
            {phoneImageGeneration && activeMode === 'img2img' ? (
              <UmbraMobileSettingsSection enabled title={referenceMode ? "Visual reference" : "Source image & strength"} summary={`${img2imgSource.name || img2imgSource.path.split(/[\\/]/).pop() || 'Choose an image'} · ${referenceMode ? 'Vision reference' : `Denoise ${img2imgDenoise.toFixed(2)}`}`}>
                {img2imgSourceControls}
              </UmbraMobileSettingsSection>
            ) : null}
            <UmbraMobileSettingsSection enabled={phoneImageGeneration} title="Model & LoRAs" summary={`${modelFamily} · ${activeLoras.filter((lora) => lora.enabled).length} LoRAs`}>
            <label className="block space-y-1.5">
              <span className={labelClass}>Model Pipeline</span>
              <UmbraSelectControl
                value={modelFamily}
                onChange={(event) => handleModelFamilyChange(event.target.value)}
                className={inputClass}
              >
                {activeImageModelFamilies.length <= 0 ? <option value="">No compatible image pipeline</option> : null}
                {activeImageModelFamilies.map((family) => <option key={family} value={family}>{family}</option>)}
              </UmbraSelectControl>
            </label>

            {imagePipelineMatch.error || imagePipelineRuntimeIssue ? (
              <div className="font-mono text-[9px] leading-relaxed text-red-300/80">
                {imagePipelineMatch.error || imagePipelineRuntimeIssue}
              </div>
            ) : null}

            {activeMode === 'img2img' && !phoneImageGeneration ? img2imgSourceControls : null}

            <UmbraCheckpointControls
              checkpointName={checkpointName}
              availableCount={primaryModelPickerItems.length}
              loading={modelCatalog.loading}
              clipSkip={clipSkip}
              onClipSkipChange={setClipSkip}
              onChoose={openPrimaryModelPicker}
              onRefresh={refreshModelCatalog}
              error={modelCatalog.error}
              heading="Primary Model"
              modelLabel={primaryModelLabel}
              emptyLabel={`Choose ${primaryModelLabel.toLowerCase()}`}
              modelType={modelType}
              modelTypeOptions={imageModelTypeOptions}
              onModelTypeChange={handleModelTypeChange}
              showClipSkip={imageCapabilities.clipSkip.support === 'adjustable'}
            />

            <UmbraWorkflowResourceControls
              workflowName={selectedImageWorkflow?.name || 'Selected workflow'}
              modelFamily={modelFamily}
              resources={selectedWorkflowResources}
              values={workflowResourceValues}
              getOptions={(resource) => getWorkflowResourceItems(resource, modelCatalog)}
              onChoose={openWorkflowResourcePicker}
              onChange={updateWorkflowResource}
            />

            {selectedImagePipeline?.modelFamilyKey === 'anima38b' ? (
              <label className="block space-y-1.5">
                <span className={labelClass}>Anima Text Encoders</span>
                <UmbraSelectControl
                  value={normalizeAnima38TextEncoderDevice(workflowResourceValues[ANIMA38_TEXT_ENCODER_DEVICE_RESOURCE])}
                  onChange={(event) => updateWorkflowResource(ANIMA38_TEXT_ENCODER_DEVICE_RESOURCE, event.target.value)}
                  className={inputClass}
                >
                  <option value="default">GPU (automatic)</option>
                  <option value="cpu">Encode on CPU (low VRAM)</option>
                </UmbraSelectControl>
                <p className="font-mono text-[9px] leading-relaxed text-zinc-500">
                  CPU encoding saves VRAM but takes longer. Encoder retention is configured in Settings &gt; ComfyUI.
                </p>
              </label>
            ) : null}

            {imageCapabilities.loras.support === 'adjustable' ? (
              <UmbraLoraStackControls
                loras={activeLoras}
                availableCount={loraCatalog.length}
                onChange={replaceActiveLoras}
                onOpenPicker={openLoraPicker}
                modelOnly={isUmbraUiModelOnlyLoraFamily(selectedImagePipeline?.modelFamilyKey)}
              />
            ) : null}
            </UmbraMobileSettingsSection>

            {activeMode === 'img2img' && !phoneImageGeneration ? imagePromptControls : null}

            <UmbraMobileSettingsSection enabled={phoneImageGeneration} title="Size & sampling" summary={`${width} × ${height} · ${steps} steps`}>
            <UmbraSeedControls
              seed={seed}
              mode={seedMode}
              increment={seedIncrement}
              onSeedChange={setSeed}
              onModeChange={setSeedMode}
              onIncrementChange={setSeedIncrement}
              disabled={imageCapabilities.seed.support !== 'adjustable'}
              disabledReason={imageCapabilities.seed.reason}
            />

            {imageCapabilities.steps.support === 'adjustable'
              || imageCapabilities.guidance.support === 'adjustable' ? (
                <div className="grid grid-cols-2 gap-2">
                  {imageCapabilities.steps.support === 'adjustable' ? (
                    <label className="space-y-1.5">
                      <span className={labelClass}>Steps</span>
                      <input value={steps} onChange={(event) => setSteps(event.target.value)} inputMode="numeric" className={inputClass} />
                    </label>
                  ) : null}
                  {imageCapabilities.guidance.support === 'adjustable' ? (
                    <label className="space-y-1.5">
                      <span className={labelClass}>{imageCapabilities.guidance.label}</span>
                      <input value={cfg} onChange={(event) => setCfg(event.target.value)} inputMode="decimal" className={inputClass} />
                    </label>
                  ) : null}
                </div>
              ) : null}

            <UmbraImageResolutionControls
              aspectRatio={imageAspectRatio}
              baseResolution={imageBaseResolution}
              width={imageCapabilities.resolution.support === 'adjustable'
                ? width
                : String(imageCapabilities.resolution.defaultWidth || width)}
              height={imageCapabilities.resolution.support === 'adjustable'
                ? height
                : String(imageCapabilities.resolution.defaultHeight || height)}
              batchSize={batchSize}
              resolution={imageCapabilities.resolution}
              onAspectRatioChange={setImageAspectRatio}
              onBaseResolutionChange={setImageBaseResolution}
              onBatchSizeChange={setBatchSize}
              onDimensionsChange={(nextWidth, nextHeight, manual) => {
                setWidth(nextWidth);
                setHeight(nextHeight);
                if (!manual) return;
                setImageAspectRatio('custom');
                setImageBaseResolution(inferUmbraImageBaseResolution(Number(nextWidth), Number(nextHeight)));
              }}
            />

            {imageCapabilities.sampler.support === 'adjustable' || imageCapabilities.scheduler.support === 'adjustable' ? (
              <div className={imageCapabilities.sampler.support === 'adjustable' && imageCapabilities.scheduler.support === 'adjustable'
                ? 'grid grid-cols-2 gap-2'
                : 'grid grid-cols-1 gap-2'}>
                {imageCapabilities.sampler.support === 'adjustable' ? (
                  <label className="space-y-1.5">
                    <span className={labelClass}>Sampler</span>
                    <UmbraSelect value={samplerName} onValueChange={setSamplerName} ariaLabel="Sampler" menuTitle="Sampler" options={samplerOptions.map((sampler) => ({ value: sampler, label: sampler }))} />
                  </label>
                ) : null}
                {imageCapabilities.scheduler.support === 'adjustable' ? (
                  <label className="space-y-1.5">
                    <span className={labelClass}>Scheduler</span>
                    <UmbraSelect value={scheduler} onValueChange={setScheduler} ariaLabel="Scheduler" menuTitle="Scheduler" options={schedulerOptions.map((option) => ({ value: option, label: option }))} />
                  </label>
                ) : null}
              </div>
            ) : null}

            </UmbraMobileSettingsSection>

            <UmbraMobileSettingsSection enabled={phoneImageGeneration} title="Enhancements" summary="Hires fix, detailers, upscale & VAE">
            {imageCapabilities.hiresFix.support === 'adjustable' ? (
              <UmbraHiresFixControls
              enabled={hiresEnabled}
              onEnabledChange={setHiresEnabled}
              upscaler={hiresUpscaler}
              onUpscalerChange={setHiresUpscaler}
              upscaleModels={modelCatalog.upscaleModels}
              resizeMode={hiresResizeMode}
              onResizeModeChange={setHiresResizeMode}
              scaleBy={hiresScaleBy}
              onScaleByChange={setHiresScaleBy}
              targetWidth={hiresTargetWidth}
              onTargetWidthChange={setHiresTargetWidth}
              targetHeight={hiresTargetHeight}
              onTargetHeightChange={setHiresTargetHeight}
              baseWidth={Number(width)}
              baseHeight={Number(height)}
              steps={hiresSteps}
              onStepsChange={setHiresSteps}
              denoise={hiresDenoise}
              onDenoiseChange={setHiresDenoise}
              cfg={hiresCfg}
              onCfgChange={setHiresCfg}
              samplerName={hiresSamplerName}
              onSamplerNameChange={setHiresSamplerName}
              scheduler={hiresScheduler}
              onSchedulerChange={setHiresScheduler}
              samplerOptions={samplerOptions}
              schedulerOptions={schedulerOptions}
              resizeModes={imageCapabilities.hiresFix.resizeModes}
              showUpscaler={imageCapabilities.hiresFix.controls.upscaler}
              showSteps={imageCapabilities.hiresFix.controls.steps}
              showDenoise={imageCapabilities.hiresFix.controls.denoise}
              showCfg={imageCapabilities.hiresFix.controls.cfg}
              showSampler={imageCapabilities.hiresFix.controls.sampler}
              showScheduler={imageCapabilities.hiresFix.controls.scheduler}
              />
            ) : null}

            {!['iris3b', 'iris3bturbo'].includes(activeLoraFamilyKey) ? <UmbraTiledVaeControls
              value={tiledVae}
              onChange={setTiledVae}
              mode={activeMode === 'img2img' ? 'img2img' : 'txt2img'}
            /> : null}

            <UmbraImagePipelineControls section="flow" value={imagePipeline} onChange={setImagePipeline} capabilities={imageCapabilities} />
            {imageCapabilities.detailerStages.support === 'adjustable'
              || imageCapabilities.finalModelUpscale.support === 'adjustable' ? (
              <UmbraDetailerPipelineControls
              stages={detailerPipeline}
              onStagesChange={handleDetailerPipelineChange}
              detectorModels={modelCatalog.detectorModels}
              samModels={modelCatalog.samModels}
              samplerOptions={samplerOptions}
              schedulerOptions={schedulerOptions}
              upscaleModels={modelCatalog.upscaleModels}
              outputUpscale={outputUpscale}
              onOutputUpscaleChange={setOutputUpscale}
              showDetailer={imageCapabilities.detailerStages.support === 'adjustable'}
              showOutputUpscale={imageCapabilities.finalModelUpscale.support === 'adjustable'}
              allowCustomStages={imageCapabilities.detailerStages.customStages}
              showStageControls={imageCapabilities.detailerStages.customStages}
              showOutputModelSelection={imageCapabilities.finalModelUpscale.modelSelection}
              showOutputMaxDimension={imageCapabilities.finalModelUpscale.maxDimension}
              />
            ) : null}
            <UmbraImagePipelineControls section="output" value={imagePipeline} onChange={setImagePipeline} capabilities={imageCapabilities} />
            </UmbraMobileSettingsSection>
            {phoneImageGeneration ? <UmbraMobileSettingsSection enabled title="Queue & output" summary={`${queueSummary.pending} queued · ${queueSummary.running} running`}>
              {imageQueueControls}
              <UmbraPinnedOutputControl
                task={activeMode === 'img2img' ? referenceMode ? 'Reference2IMG' : 'IMG2IMG' : 'TXT2IMG'}
                value={activeMode === 'img2img' ? img2imgOutputFolder : activeTxt2imgOutputFolder}
                onChange={activeMode === 'img2img' ? setImg2imgOutputFolder : setTxt2imgOutputFolder}
              />
            </UmbraMobileSettingsSection> : null}
          </div>

          {activeMode === 'img2img' && !phoneImageGeneration ? imageQueueControls : null}
        </section>
        {activeMode === 'image' && !phoneImageGeneration ? (
          <aside
            data-umbra-ui-prompt-panel=""
            className="min-h-0 min-w-0 overflow-y-auto border-r border-white/10 bg-[#07090a] p-4 custom-scrollbar"
          >
            {imageQueueControls}
            <div className="mt-4 border-t border-white/10 pt-4">
              <div className="mb-3 flex items-center gap-2">
                <Sparkles size={14} className="text-cyan-300" />
                <h2 className="text-xs font-black uppercase tracking-[0.14em] text-zinc-200">Prompt</h2>
                {remoteMode !== 'phone' && <span className="ml-auto font-mono text-[9px] text-zinc-600">{promptSegments.length} field{promptSegments.length === 1 ? '' : 's'}</span>}
              </div>
              <div className="space-y-3">
                {imagePromptControls}
              </div>
            </div>
          </aside>
        ) : null}
        <UmbraMobileWorkspaceSheet
          active={activeMode === 'image' || activeMode === 'img2img'}
          className={phoneImageGeneration ? 'umbra-phone-image-preview' : undefined}
          title={activeMode === 'img2img' ? referenceMode ? 'Reference2IMG Preview' : 'IMG2IMG Preview' : 'Image Preview'}
          subtitle={queueSummary.running > 0
            ? `Generating ${queueSummary.activePosition}/${queueSummary.activeTotal}`
            : queueSummary.pending > 0
              ? `${queueSummary.pending} queued`
              : imagePreviewUrl
                ? 'Latest result'
                : previewMessage}
          badge={queueSummary.completed > 0 ? `${queueSummary.completed}` : undefined}
          icon={<ImageIcon size={14} />}
          thumbnailUrl={imagePreviewUrl}
          thumbnailProtected={imagePreviewIsNsfw}
          dockAction={phoneImageGeneration ? (
            <button
              type="button"
              data-umbra-mobile-image-generate=""
              onClick={() => void handleQueueImage(imageQueuePlacement.effectivePlacement)}
              disabled={imageQueueDisabled}
              title={imageQueueTitle}
              className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-md border border-[var(--umbra-accent)] bg-[color-mix(in_srgb,var(--umbra-accent)_18%,var(--umbra-panel))] px-4 text-xs font-bold text-[var(--umbra-text)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isQueueing ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}
              {isQueueing ? 'Queueing…' : 'Generate'}
            </button>
          ) : undefined}
        >
          <main data-umbra-ui-preview-panel="" data-compact-preview={phoneImageGeneration ? '' : undefined} className="relative flex min-h-0 min-w-0 flex-col">
          <div data-umbra-ui-preview-heading="" className="flex min-h-11 items-center gap-2 border-b border-white/10 px-3">
            {activeMode === 'image' || activeMode === 'img2img'
              ? <ImageIcon size={13} className="text-zinc-500" />
              : <Clapperboard size={13} className="text-fuchsia-300/70" />}
            <span className="text-[11px] font-black uppercase tracking-[0.14em] text-zinc-300">
              {activeMode === 'img2img' ? referenceMode ? 'Reference2IMG Preview' : 'IMG2IMG Preview' : activeMode === 'image' ? 'Preview' : 'Video Queue'}
            </span>
            <span className="ml-auto font-mono text-[10px] text-zinc-500">{queueSummary.completed} outputs</span>
            {outputUnavailable && <button type="button" className="rounded border border-white/15 px-3 py-1 text-xs text-zinc-300" onClick={outputFile.retry}>Retry preview</button>}
          </div>
          {remoteMode !== 'phone' ? <PowerPrompterSearchPanel
            onInsert={handleCatalogInsert}
            enabledCSVs={catalogEnabledCSVs}
            onToggleCSV={handleToggleCatalogCSV}
            drawerMode
          /> : null}
          <div data-umbra-ui-preview-stage="" className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black/35 p-4">
            <div className="relative flex h-full min-h-0 w-full items-center justify-center border border-white/10 bg-black/25">
              {imagePreviewUrl ? (
                <img
                  data-umbra-nsfw-media={imagePreviewIsNsfw ? '' : undefined}
                  key={imagePreviewKey}
                  src={imagePreviewUrl}
                  onError={latestSavedImage ? outputFile.onError : undefined}
                  alt={showingLivePreview ? 'Current generation preview' : 'Latest Umbra UI output'}
                  className="h-full w-full object-contain"
                />
              ) : selectedOutput && outputFile.state === 'missing' ? null : (
                <div className="text-center text-zinc-700">
                  <ImageIcon size={28} className="mx-auto mb-2" />
                  <div className="text-[10px] font-black uppercase tracking-[0.16em]">{previewMessage}</div>
                </div>
              )}
              {imagePreviewUrl ? <NsfwPrivacyShield protectedMedia={imagePreviewIsNsfw} /> : null}
            </div>
          </div>
          <div data-umbra-ui-preview-toolbar="" className="flex min-h-11 flex-wrap items-center gap-2 border-t border-white/10 bg-black/20 px-3 py-2">
            {!phoneImageGeneration ? <UmbraQueueEmergencyControls
              queueSummary={queueSummary}
              queueConnected={queueConnected}
              busyAction={queueControlBusy}
              onSkip={() => void handleSkipUmbraJob()}
              onStopAll={() => void handleStopAllUmbraJobs()}
              mobileOnly
            /> : null}
            <div data-umbra-ui-preview-status="" className="min-w-0 flex-1 basis-full">
              <div className="flex min-w-0 items-center gap-2">
                <Activity size={12} className={queueSummary.running > 0 ? 'shrink-0 text-cyan-300' : 'shrink-0 text-zinc-600'} />
                <span className="shrink-0 text-[10px] font-black uppercase tracking-[0.12em] text-zinc-400">
                  {queueSummary.paused
                    ? 'Queue paused'
                    : queueSummary.running > 0
                      ? `Generating ${queueSummary.activePosition}/${queueSummary.activeTotal}`
                      : queueSummary.pending > 0
                        ? `${queueSummary.pending} queued`
                        : 'Idle'}
                </span>
                {!phoneImageGeneration ? <button
                  type="button"
                  onClick={() => setImageGenerationInfoOpen(true)}
                  disabled={!activeImageGenerationInfo}
                  className="ml-auto inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-cyan-300/20 bg-cyan-500/[0.045] px-2 text-[9px] font-black uppercase tracking-[0.1em] text-cyan-100 transition-colors hover:border-cyan-300/40 hover:bg-cyan-500/[0.09] disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/[0.02] disabled:text-zinc-700"
                  title={activeImageGenerationInfo ? 'Show complete generation information' : 'Queue an image to capture generation information'}
                >
                  <Info size={11} /> Info
                </button> : null}
              </div>
              {live && generationPreview && generationPreview.maxStep > 0 ? (
                <div className="mt-1.5 flex max-w-xl items-center gap-2 pl-5">
                  <div className="h-1 min-w-16 flex-1 overflow-hidden bg-white/10">
                    <div className="h-full bg-cyan-300 transition-[width] duration-150" style={{ width: `${previewProgress * 100}%` }} />
                  </div>
                  <span className="shrink-0 font-mono text-[9px] text-cyan-100/75">
                    {generationPreview.step}/{generationPreview.maxStep}
                  </span>
                </div>
              ) : null}
            </div>
            {activeMode === 'image' || activeMode === 'img2img' ? (
              <div data-umbra-ui-preview-actions="" className="flex w-full min-w-0 flex-wrap items-center justify-end gap-1.5">
                {activeMode === 'image' || activeMode === 'img2img' ? (
                  <div data-umbra-ui-preview-generate="" className="mr-0.5 border-r border-white/10 pr-2">
                    <button
                      type="button"
                      onClick={() => void handleQueueImage(imageQueuePlacement.effectivePlacement)}
                      disabled={imageQueueDisabled}
                      className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-emerald-300/30 bg-emerald-500/[0.1] px-3 text-[10px] font-black uppercase tracking-[0.1em] text-emerald-100 transition-colors hover:bg-emerald-500/[0.16] disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/[0.025] disabled:text-zinc-600"
                      title={imageQueueTitle}
                    >
                      {isQueueing ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
                      Generate
                    </button>
                  </div>
                ) : null}
                {phoneImageGeneration ? <UmbraQueueEmergencyControls
                  queueSummary={queueSummary}
                  queueConnected={queueConnected}
                  busyAction={queueControlBusy}
                  onSkip={() => void handleSkipUmbraJob()}
                  onStopAll={() => void handleStopAllUmbraJobs()}
                  mobileOnly
                /> : null}
                {!phoneImageGeneration && (activeMode === 'image' || activeMode === 'img2img') && (
                  <div data-umbra-ui-preview-output="" className="min-w-0 max-w-full">
                    <UmbraPinnedOutputControl task={activeMode === 'image' ? 'TXT2IMG' : referenceMode ? 'Reference2IMG' : 'IMG2IMG'}
                      value={activeMode === 'image' ? activeTxt2imgOutputFolder : img2imgOutputFolder}
                      onChange={activeMode === 'image' ? setTxt2imgOutputFolder : setImg2imgOutputFolder} />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => void sendPreviewOutput('img2img')}
                  disabled={!latestSavedImage?.path || outputHandoffPending}
                  className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-cyan-300/20 bg-cyan-500/[0.055] px-2.5 text-[10px] font-black uppercase tracking-[0.1em] text-cyan-100 transition-colors hover:bg-cyan-500/[0.1] disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/[0.025] disabled:text-zinc-600"
                  title="Use the latest completed image as an IMG2IMG source"
                >
                  {outputHandoffPending ? <Loader2 size={12} className="animate-spin" /> : <Images size={12} />} IMG2IMG
                </button>
                <button
                  type="button"
                  onClick={() => void sendPreviewOutput('inpaint')}
                  disabled={!latestSavedImage?.path || outputHandoffPending}
                  className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-rose-300/20 bg-rose-500/[0.055] px-2.5 text-[10px] font-black uppercase tracking-[0.1em] text-rose-100 transition-colors hover:bg-rose-500/[0.1] disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/[0.025] disabled:text-zinc-600"
                  title="Open the latest completed image in the non-destructive inpaint editor"
                >
                  <Paintbrush size={12} /> Inpaint
                </button>
                <button
                  type="button"
                  onClick={() => void sendPreviewOutput('batch')}
                  aria-label="Add to Batch"
                  disabled={!latestSavedImage?.path || outputHandoffPending}
                  className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-white/10 bg-white/[0.025] px-2.5 text-[10px] font-black uppercase tracking-[0.1em] text-zinc-300 transition-colors hover:border-amber-300/25 hover:text-amber-100 disabled:cursor-not-allowed disabled:opacity-30"
                  title="Add the latest completed image to the Extras upscale batch"
                >
                  <Layers3 size={12} /> {phoneImageGeneration ? 'Batch' : 'Add to Batch'}
                </button>
                <button
                  type="button"
                  onClick={() => void sendPreviewOutput('upscale')}
                  aria-label="Upscale Now"
                  disabled={!latestSavedImage?.path || !comfyConnected || outputHandoffPending}
                  className="inline-flex h-8 items-center gap-1.5 rounded-sm border border-amber-300/25 bg-amber-500/[0.08] px-2.5 text-[10px] font-black uppercase tracking-[0.1em] text-amber-100 transition-colors hover:bg-amber-500/[0.14] disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/[0.025] disabled:text-zinc-600"
                  title="Upscale the latest completed image now"
                >
                  <ImageUp size={12} /> {phoneImageGeneration ? 'Upscale' : 'Upscale Now'}
                </button>
                {phoneImageGeneration ? (
                  <button
                    type="button"
                    onClick={() => setImageGenerationInfoOpen(true)}
                    disabled={!activeImageGenerationInfo}
                    className="inline-flex items-center justify-center gap-1.5 rounded-sm border border-white/10 bg-white/[0.025] text-zinc-300 disabled:cursor-not-allowed disabled:text-zinc-600"
                    title="Show complete generation information"
                  >
                    <Info size={12} /> Info
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
          <UmbraImageGenerationInfoDrawer
            open={imageGenerationInfoOpen}
            info={activeImageGenerationInfo}
            onClose={() => setImageGenerationInfoOpen(false)}
          />
          </main>
        </UmbraMobileWorkspaceSheet>
          </div>
        ) : null}
        {modeIsMounted('video') ? (
          <div className={activeMode === 'video' ? 'flex min-h-0 min-w-0 flex-col' : 'hidden'} aria-hidden={activeMode !== 'video'}>
            <UmbraCommunityVideo phoneMode={remoteMode === 'phone'}>
            {videoProjectView || videoRoutePolicy === 'dasiwa-only' || remoteMode === 'phone' ? <UmbraOfficialVideoWorkflowPanel
              onUseAdapted={() => setVideoProjectView(false)}
              onPreviewJob={setVideoPreviewJobId}
              phoneMode={remoteMode === 'phone'}
              active={activeMode === 'video'}
              queueConnected={queueConnected}
              comfyConnected={comfyConnected}
              queueOfficialVideo={queueOfficialVideo}
              preview={<UmbraVideoWorkspacePreview key={videoPreviewJob?.id || 'empty'} job={videoPreviewJob} />}
              review={videoReviewPanel}
            /> : <>
            <div className="shrink-0 border-b border-white/10 bg-black/15 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-400">Adapted • rollback</div>
            <UmbraVideoGenerationControls
              workflows={workflows}
              catalog={videoModelCatalog}
              queueSummary={queueSummary}
              queueConnected={queueConnected}
              comfyConnected={comfyConnected}
              onRefreshCatalog={refreshModelCatalog}
              onOpenPowerPrompter={() => setActiveWorkspace('powerprompter')}
              queueVideo={queueVideo}
              editorDraft={videoEditorDraft}
              onEditorDraftApplied={(draftId) => setVideoEditorDraft((current) => current?.id === draftId ? null : current)}
              previewPanel={<UmbraVideoWorkspacePreview key={videoPreviewJob?.id || 'empty'} job={videoPreviewJob} />}
              previewRevision={videoPreviewRevision}
              reviewPanel={videoReviewPanel}
            />
            </>}
            </UmbraCommunityVideo>
          </div>
        ) : null}

      </div>

      {activeMode !== 'comfyui' && activeMode !== 'extras' && activeMode !== 'video' && !prompterSurfaceActive && activeMode !== 'image' && activeMode !== 'img2img' && activeMode !== 'inpaint' ? (
        <PowerPrompterSearchPanel
          drawerTriggerContainer={activeMode === 'canvas' || activeMode === 'edit' ? canvasCatalogTriggerContainer : undefined}
          onInsert={handleCatalogInsert}
          enabledCSVs={catalogEnabledCSVs}
          onToggleCSV={handleToggleCatalogCSV}
          drawerMode
        />
      ) : null}

      <UmbraModelPickerModal
        open={modelPickerOpen}
        kind={modelPickerKind || 'checkpoint'}
        items={activePickerItems}
        selectedValue={activePickerSelection}
        selectedSource={modelPickerKind === 'checkpoint' ? modelType : undefined}
        catalogLoading={modelPickerKind === 'lora' ? loraCatalogLoading : modelCatalog.loading}
        onClose={closeModelPicker}
        onRefresh={modelPickerKind === 'lora' ? refreshLoraCatalog : refreshModelCatalog}
        onRequestInfo={activeResourcePicker
          ? undefined
          : modelPickerKind === 'lora'
            ? requestLoraInfo
            : requestModelInfo}
        onConfirm={(name, info, source) => void handleModelPickerConfirm(name, info, source)}
        titleOverride={activePickerTitle}
        searchPlaceholder={activePickerSearchPlaceholder}
        confirmLabel={activePickerConfirmLabel}
      />
    </div>
  );
}

export default UmbraUIWorkspace;
