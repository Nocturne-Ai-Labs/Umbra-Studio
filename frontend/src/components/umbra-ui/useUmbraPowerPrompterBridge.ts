'use client';

import { normalizeMossPromptField } from '../../../../shared/umbra-ui/mossPromptFields';

import React from 'react';
import { normalizeOfficialVideoWorkflowSelection, type OfficialVideoWorkflowId, type OfficialVideoBinding } from '../../../../shared/umbra-ui/officialVideoWorkflow';
import { normalizeVideoRoutePolicy, videoControlsPolicyIssue } from '../../../../shared/umbra-ui/videoRoutePolicy';
import { normalizeMiniMaxH3Guides } from '../../../../shared/umbra-ui/minimaxH3Guides';
import { normalizeLtx23OmniForgeControls, buildLtx23DirectorInputs } from '../../../../shared/umbra-ui/ltx23OmniForge';
import { miniMaxH3DirectorIssue, normalizeMiniMaxH3Director, selectedMiniMaxH3DirectorItems } from '../../../../shared/umbra-ui/minimaxH3Director';
import { hasUmbraVideoSourceDimensions, normalizeUmbraVideoQueueSources } from '@/lib/umbraVideoQueueSource';
import { resolveUmbraVideoQueueNegativePrompt } from '@/lib/umbraVideoQueuePrompt';
import { ensureUmbraUiQueuedMedia } from '@/lib/umbraUiQueuedMedia';
import { formatMissingUmbraUiNodes } from '../../../../shared/umbra-ui/runtimeNodeMessages';
import { useToastStore } from '@/store/useToastStore';
import { reportLastFrameExportIssues } from '@/lib/lastFrameExportIssue';
import { createUmbraUiVideoOutputHandoffState, observeUmbraUiVideoJobs, observeUmbraUiVideoSavedOutput } from '@/lib/umbraUiVideoOutputHandoff';
import { classifyUmbraMediaMetadata, classifyUmbraPrompt, type UmbraPrivacyClass } from '@/lib/nsfwPrivacy';
import { ModelInfoRequestCache } from '@/lib/modelInfoRequestCache';
import {
  createPrompterWsUrl,
  type PowerPrompterInfoRequestOptions,
  type PowerPrompterLoraInfoPayload,
  type PowerPrompterModelInfoPayload,
} from '@/components/power-prompter/powerPrompterSupport';
import {
  composeUmbraUiPromptWithLoras, isUmbraUiModelOnlyLoraFamily,
  extractUmbraUiLoraTriggerWords,
  type UmbraUiLoraEntry,
} from '@/lib/umbraUiModels';
import { readUmbraObjectInfoRequiredInputs } from '@/lib/umbraUiObjectInfo';
import { mergeUmbraUiWorkflowCatalog, resolveUmbraUiPipeline } from '@/lib/umbraUiPipelines';
import {
  createUmbraUiPipelineTargetId,
  filterUmbraUiDetailerStages,
  matchUmbraUiResourceCatalog,
  normalizeUmbraUiPipelineCapabilities,
  normalizeUmbraUiPipelineReadiness,
  resolveUmbraUiHiresResizeMode,
  type UmbraUiPipelineDescriptor,
  type UmbraUiPipelineFeature,
} from '../../../../shared/umbra-ui/pipelineTypes';
import type {
  PowerPrompterGenerationControls,
  PowerPrompterVideoControls,
} from '@/types/powerPrompter';
import { resolveUmbraVideoTargetDimensions } from '../../../../shared/umbra-ui/videoSizing';
import {
  resolveUmbraLtxStoryboardTimeline,
  resolveUmbraVideoFramesForDuration,
} from '../../../../shared/umbra-ui/videoStoryboard';
import {
  normalizeUmbraLtxExtendedControls,
  normalizeUmbraLtxExtendedSequenceMetadata,
  resolveUmbraLtxExtendedTotalSeconds,
  UMBRA_LTX_EXTENDED_MAX_CLIPS,
  UMBRA_LTX_EXTENDED_MAX_TOTAL_SECONDS,
  type UmbraLtxExtendedSequenceMetadata,
} from '../../../../shared/umbra-ui/videoExtension';
import { updateImagePreviewHistory, type ImagePreviewHistory } from '@/lib/umbraUiImagePreviewState';
import { resolveUmbraUiQueueControlTargets } from '@/lib/umbraUiQueueControls';
import type { UmbraImageQueueOptions, UmbraQueuePlacement } from '../../../../shared/umbra-ui/imageQueueTypes';
export type { UmbraImageQueueOptions, UmbraQueuePlacement } from '../../../../shared/umbra-ui/imageQueueTypes';
import { buildUmbraQueueActivitiesFromControllerSnapshot } from '@/lib/umbraQueueActivity';
import {
  isUmbraUiImageMediaEvent,
  readUmbraUiGenerationMediaKind,
  readUmbraUiSnapshotRequestMediaKinds,
  type UmbraUiRequestMediaKind,
} from '@/lib/umbraUiImageMediaEvent';

const RECONNECT_DELAY_MS = 1500;
const QUEUE_ACK_TIMEOUT_MS = 15000;
const CATALOG_REQUEST_TIMEOUT_MS = 30000;
const SNAPSHOT_FAILURE_RECOVERY_MS = 60000;

type QueuePromptStatus = 'pending' | 'submitting' | 'running' | 'completed' | 'canceled' | 'interrupted' | 'failed';

interface QueuePrompt {
  requestId: string;
  promptId: string;
  promptIndex: number;
  prompt: string;
  status: QueuePromptStatus;
  updatedAt: number;
  error: string;
  policyHold?: string | null;
}

interface QueueRequest {
  requestId: string;
  origin: 'power_prompter' | 'umbra_ui';
  apiWorkflowName: string;
  total: number;
  completed: number;
  failed: number;
  canceled: number;
  status: string;
  policyHold?: string | null;
  activeIndex: number;
  prompts: QueuePrompt[];
}

interface QueueSnapshot {
  paused: boolean;
  activeRequestId: string;
  activePromptIndex: number;
  requests: QueueRequest[];
  updatedAt: number;
}

export interface ApiWorkflowItem {
  id: string;
  name: string;
  compatible: boolean;
  missing?: string[];
  mediaType?: 'image' | 'video';
  modelFamily?: string;
  umbraUiPipelines?: UmbraUiPipelineDescriptor[];
  resources?: UmbraWorkflowResourceSelector[];
  videoFamily?: 'wan22' | 'ltx23' | 'ltx25' | 'minimax_h3';
  videoMode?: 'text_to_video' | 'image_to_video' | 'reference_to_video' | 'video_to_video';
}

export type UmbraWorkflowResourceKind =
  | 'checkpoint'
  | 'diffusers'
  | 'diffusion_model'
  | 'unet'
  | 'gguf'
  | 'vae'
  | 'text_encoder'
  | 'clip_vision'
  | 'controlnet'
  | 'upscale_model'
  | 'model';

export interface UmbraWorkflowResourceSelector {
  id: string;
  label: string;
  kind: UmbraWorkflowResourceKind;
  nodeId: string;
  inputName: string;
  required: boolean;
  defaultValue: string;
  options: string[];
  order: number;
}

export interface UmbraModelCatalog {
  checkpoints: string[];
  diffusersModels: string[];
  diffusionModels: string[];
  unetModels: string[];
  ggufModels: string[];
  textEncoders: string[];
  vaes: string[];
  clipVision: string[];
  styleModels: string[];
  controlnets: string[];
  animaLlliteModels: string[];
  animaLlliteAvailable: boolean;
  modelPatches: string[];
  ipAdapterModels: string[];
  controlPreprocessors: string[];
  upscaleModels: string[];
  detectorModels: string[];
  samModels: string[];
  samplers: string[];
  schedulers: string[];
  loading: boolean;
  error: string;
}

function getUmbraModelCatalogValues(
  catalog: UmbraModelCatalog,
  kind: UmbraWorkflowResourceKind,
): string[] {
  if (kind === 'checkpoint') return catalog.checkpoints;
  if (kind === 'diffusers') return catalog.diffusersModels;
  if (kind === 'diffusion_model') return catalog.diffusionModels;
  if (kind === 'unet') return Array.from(new Set([...catalog.unetModels, ...catalog.diffusionModels]));
  if (kind === 'gguf') return catalog.ggufModels;
  if (kind === 'text_encoder') return catalog.textEncoders;
  if (kind === 'vae') return catalog.vaes;
  if (kind === 'clip_vision') return catalog.clipVision;
  if (kind === 'controlnet') return catalog.controlnets;
  if (kind === 'model') return catalog.modelPatches;
  if (kind === 'upscale_model') return catalog.upscaleModels;
  return [];
}

export interface UmbraVideoModelCatalog {
  attentionBackends: string[];
  diffusionModels: string[];
  checkpoints: string[];
  loras: string[];
  textEncoders: string[];
  vaes: string[];
  clipVision: string[];
  latentUpscaleModels: string[];
  frameInterpolationModels: string[];
  upscaleModels: string[];
  rtxAvailable: boolean;
  umbraDirectorAvailable: boolean;
  samplers: string[];
  schedulers: string[];
  loading: boolean;
  error: string;
}

export interface UmbraQueueSummary {
  groups: number;
  total: number;
  running: number;
  pending: number;
  completed: number;
  failed: number;
  canceled: number;
  remaining: number;
  progress: number;
  paused: boolean;
  activePrompt: string;
  activePosition: number;
  activeTotal: number;
  activeWorkflowName: string;
  powerPrompterActive: boolean;
  powerPrompterRunning: number;
  powerPrompterRemaining: number;
  umbraUiActive: boolean;
  umbraUiRunning: number;
  umbraUiRemaining: number;
  umbraUiActiveRequestId: string;
  umbraUiRequestIds: string[];
}

export interface UmbraGenerationPreview {
  privacyClass: UmbraPrivacyClass;
  requestId: string;
  promptIndex: number;
  promptId: string;
  imageDataUrl: string;
  step: number;
  maxStep: number;
  updatedAt: number;
}

export interface UmbraSavedImage {
  revision?: string;
  restored?: boolean;
  savedAt?: number;
  ppuid?: string;
  privacyClass: UmbraPrivacyClass;
  requestId: string;
  promptIndex: number;
  promptId: string;
  name: string;
  path: string;
  imageUrl: string;
  comfyViewUrl?: string;
  updatedAt: number;
}

const PREVIEW_BOOKMARK = 'umbra.ui.last-generated-image.v1';

function restorePreviewRecord(record: Record<string, unknown> | null) {
  if (!record) return null;
  const { requestId, promptIndex, promptId, path } = record;
  const updatedAt = record.savedAt ?? record.updatedAt;
  if (typeof requestId !== 'string' || !requestId || typeof promptId !== 'string'
    || typeof path !== 'string' || !path || typeof promptIndex !== 'number' || !Number.isSafeInteger(promptIndex)
    || typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return null;
  const name = typeof record.name === 'string' ? record.name : path.replace(/\\/g, '/').split('/').pop() || 'Output';
  const owner = { requestId, promptIndex, promptId, updatedAt, status: 'completed' };
  const generation = promptId || `${requestId}:${promptIndex}`;
  const image: UmbraSavedImage = { ...owner, path, name, restored: true, savedAt: updatedAt,
    revision: typeof record.revision === 'string' ? record.revision : undefined,
    ppuid: typeof record.ppuid === 'string' ? record.ppuid : undefined,
    privacyClass: record.privacyClass === 'normal' ? 'normal' : 'nsfw',
    imageUrl: `/api/fs/image?${new URLSearchParams({ path, generation })}`,
  };
  return { image, owner };
}

function readPreviewBookmark() {
  try { return restorePreviewRecord(JSON.parse(sessionStorage.getItem(PREVIEW_BOOKMARK) || 'null')); }
  catch { return null; }
}

function writePreviewBookmark(image: UmbraSavedImage, updatedAt: number) {
  const { requestId, promptIndex, promptId, path, name, privacyClass, ppuid, revision } = image;
  try { sessionStorage.setItem(PREVIEW_BOOKMARK, JSON.stringify({ requestId, promptIndex, promptId, path, name, privacyClass, ppuid, revision, updatedAt })); }
  catch { /* Storage is optional in private browsing. */ }
}

export interface UmbraVideoReviewOutput {
  id: string;
  name: string;
  path: string;
  mediaKind: string;
  type: 'image' | 'video' | 'audio' | 'file';
}

export interface UmbraVideoReviewJob {
  version: 1;
  id: string;
  requestId: string;
  promptIndex: number;
  promptId: string;
  prompt: string;
  negativePrompt: string;
  status: QueuePromptStatus;
  error: string;
  policyHold?: string | null;
  apiWorkflowId: string;
  apiWorkflowName: string;
  generation: PowerPrompterGenerationControls;
  sequence?: UmbraLtxExtendedSequenceMetadata;
  outputs: UmbraVideoReviewOutput[];
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
}


export interface UmbraOfficialVideoQueueOptions {
  bindings?: OfficialVideoBinding[];
  workflowId: OfficialVideoWorkflowId;
  captureId: string;
  prompt: string;
  queuePlacement?: UmbraQueuePlacement;
}
export interface UmbraVideoQueueOptions {
  outputFolder?: string;
  prompt: string;
  negativePrompt: string;
  video: PowerPrompterVideoControls;
  queuePlacement?: UmbraQueuePlacement;
}

interface PendingQueueAck {
  resolve: (requestId: string) => void;
  reject: (error: Error) => void;
  timer: number;
}

interface PendingCatalogRequest<T> {
  resolve: (value: T) => void;
  reject: (error: Error) => void;
  timer: number;
}

const EMPTY_QUEUE_SUMMARY: UmbraQueueSummary = {
  groups: 0,
  total: 0,
  running: 0,
  pending: 0,
  completed: 0,
  failed: 0,
  canceled: 0,
  remaining: 0,
  progress: 0,
  paused: false,
  activePrompt: '',
  activePosition: 0,
  activeTotal: 0,
  activeWorkflowName: '',
  powerPrompterActive: false,
  powerPrompterRunning: 0,
  powerPrompterRemaining: 0,
  umbraUiActive: false,
  umbraUiRunning: 0,
  umbraUiRemaining: 0,
  umbraUiActiveRequestId: '',
  umbraUiRequestIds: [],
};

const EMPTY_MODEL_CATALOG: UmbraModelCatalog = {
  checkpoints: [],
  diffusersModels: [],
  diffusionModels: [],
  unetModels: [],
  ggufModels: [],
  textEncoders: [],
  vaes: [],
  clipVision: [],
  styleModels: [],
  controlnets: [],
  animaLlliteModels: [],
  animaLlliteAvailable: false,
  modelPatches: [],
  ipAdapterModels: [],
  controlPreprocessors: [],
  upscaleModels: [],
  detectorModels: [],
  samModels: [],
  samplers: [],
  schedulers: [],
  loading: true,
  error: '',
};

const EMPTY_VIDEO_MODEL_CATALOG: UmbraVideoModelCatalog = {
  attentionBackends: [],
  diffusionModels: [],
  checkpoints: [],
  loras: [],
  textEncoders: [],
  vaes: [],
  clipVision: [],
  latentUpscaleModels: [],
  frameInterpolationModels: [],
  upscaleModels: [],
  rtxAvailable: false,
  umbraDirectorAvailable: false,
  samplers: [],
  schedulers: [],
  loading: true,
  error: '',
};

function readObjectInfoChoices(requiredInputs: Record<string, unknown>, inputName: string): string[] {
  const descriptor = requiredInputs[inputName];
  if (!Array.isArray(descriptor)) return [];
  const directChoices = Array.isArray(descriptor[0]) ? descriptor[0] : [];
  const comboOptions = descriptor[0] === 'COMBO'
    && descriptor[1]
    && typeof descriptor[1] === 'object'
    && Array.isArray((descriptor[1] as Record<string, unknown>).options)
    ? (descriptor[1] as Record<string, unknown>).options as unknown[]
    : [];
  return Array.from(new Set(
    [...directChoices, ...comboOptions]
      .map((entry) => String(entry || '').trim().replace(/\\/g, '/'))
      .filter((entry) => entry.length > 0 && !['[none]', 'none'].includes(entry.toLowerCase())),
  ));
}

async function fetchNodeRequiredInputs(nodeType: string): Promise<Record<string, unknown>> {
  const response = await fetch(`/object_info/${encodeURIComponent(nodeType)}`, { cache: 'no-store' });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${nodeType} catalog returned ${response.status}.`);
  return readUmbraObjectInfoRequiredInputs(payload, nodeType);
}

async function fetchNodeAvailable(nodeType: string): Promise<boolean> {
  const response = await fetch(`/object_info/${encodeURIComponent(nodeType)}`, { cache: 'no-store' });
  const payload = await response.json().catch(() => ({}));
  return response.ok
    && Boolean(payload)
    && typeof payload === 'object'
    && Object.prototype.hasOwnProperty.call(payload, nodeType);
}

async function fetchUmbraUiCatalog(kind: 'checkpoint' | 'lora'): Promise<string[]> {
  const response = await fetch(`/api/umbra-ui/catalog?${new URLSearchParams({ kind }).toString()}`, { cache: 'no-store' });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.success === false) {
    throw new Error(String(payload?.error || `${kind} catalog returned ${response.status}.`));
  }
  return Array.isArray(payload?.items)
    ? Array.from(new Set(payload.items
      .map((entry: unknown) => String(entry || '').trim().replace(/\\/g, '/'))
      .filter((entry: string) => entry.length > 0 && !['[none]', 'none'].includes(entry.toLowerCase()))))
    : [];
}

async function fetchUmbraUiCatalogInfo(
  kind: 'checkpoint' | 'lora',
  name: string,
): Promise<PowerPrompterLoraInfoPayload | PowerPrompterModelInfoPayload> {
  const response = await fetch(`/api/umbra-ui/catalog/info?${new URLSearchParams({ kind, name }).toString()}`, { cache: 'no-store', signal: AbortSignal.timeout(30000) });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.success === false || !payload?.info) {
    throw new Error(String(payload?.error || `${kind} metadata returned ${response.status}.`));
  }
  return payload.info as PowerPrompterLoraInfoPayload | PowerPrompterModelInfoPayload;
}

function toFiniteInteger(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(numeric)));
}

function toFiniteNumber(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(min, Math.min(max, numeric));
}

function normalizeVideoReviewOutput(value: unknown): UmbraVideoReviewOutput | null {
  if (!value || typeof value !== 'object') return null;
  const source = value as Record<string, unknown>;
  const path = String(source.path || '').trim().replace(/\\/g, '/');
  const name = String(source.name || path.split('/').pop() || '').trim();
  const type = String(source.type || '').trim().toLowerCase();
  if (!path || !name || !['image', 'video', 'audio', 'file'].includes(type)) return null;
  return {
    id: String(source.id || `${path}:${name}`).trim() || `${path}:${name}`,
    name,
    path,
    mediaKind: String(source.mediaKind || type).trim() || type,
    type: type as UmbraVideoReviewOutput['type'],
  };
}

function normalizeVideoReviewJob(value: unknown): UmbraVideoReviewJob | null {
  if (!value || typeof value !== 'object') return null;
  const source = value as Record<string, unknown>;
  const generation = source.generation && typeof source.generation === 'object'
    ? source.generation as PowerPrompterGenerationControls
    : null;
  if (!generation?.video || generation.mediaType !== 'video') return null;
  const requestId = String(source.requestId || '').trim();
  const id = String(source.id || '').trim();
  if (!requestId || !id) return null;
  const rawStatus = String(source.status || 'pending').trim() as QueuePromptStatus;
  const status: QueuePromptStatus = ['pending', 'submitting', 'running', 'completed', 'canceled', 'interrupted', 'failed'].includes(rawStatus)
    ? rawStatus
    : 'pending';
  const createdAt = toFiniteInteger(source.createdAt, Date.now(), 0, Number.MAX_SAFE_INTEGER);
  const sequence = normalizeUmbraLtxExtendedSequenceMetadata(
    source.sequence || generation.videoSequence,
  );
  return {
    version: 1,
    id,
    requestId,
    promptIndex: toFiniteInteger(source.promptIndex, 0, 0, Number.MAX_SAFE_INTEGER),
    promptId: String(source.promptId || '').trim(),
    prompt: String(source.prompt || ''),
    negativePrompt: String(source.negativePrompt || generation.negativePrompt || ''),
    status,
    error: String(source.error || ''),
    policyHold: typeof source.policyHold === 'string' ? source.policyHold : null,
    apiWorkflowId: String(source.apiWorkflowId || '').trim(),
    apiWorkflowName: String(source.apiWorkflowName || '').trim(),
    generation,
    ...(sequence ? { sequence } : {}),
    outputs: (Array.isArray(source.outputs) ? source.outputs : [])
      .map(normalizeVideoReviewOutput)
      .filter((entry): entry is UmbraVideoReviewOutput => !!entry),
    createdAt,
    updatedAt: toFiniteInteger(source.updatedAt, createdAt, 0, Number.MAX_SAFE_INTEGER),
    ...(Number(source.startedAt) > 0 ? { startedAt: toFiniteInteger(source.startedAt, 0, 0, Number.MAX_SAFE_INTEGER) } : {}),
    ...(Number(source.completedAt) > 0 ? { completedAt: toFiniteInteger(source.completedAt, 0, 0, Number.MAX_SAFE_INTEGER) } : {}),
  };
}

async function fetchVideoReviewJobs(): Promise<UmbraVideoReviewJob[]> {
  const response = await fetch('/api/umbra-ui/video-jobs?limit=200', { cache: 'no-store' });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.success === false) {
    throw new Error(String(payload?.error || 'Failed to load video review queue.'));
  }
  return (Array.isArray(payload?.jobs) ? payload.jobs : [])
    .map(normalizeVideoReviewJob)
    .filter((entry: UmbraVideoReviewJob | null): entry is UmbraVideoReviewJob => !!entry);
}

function normalizeQueueSnapshot(value: unknown): QueueSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const source = value as Record<string, unknown>;
  const requests = Array.isArray(source.requests)
    ? source.requests
      .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
      .map((entry) => ({
        requestId: String(entry.requestId || '').trim(),
        origin: String(entry.origin || '').trim() === 'umbra_ui' ? 'umbra_ui' as const : 'power_prompter' as const,
        apiWorkflowName: String(entry.apiWorkflowName || '').trim(),
        total: toFiniteInteger(entry.total, 0, 0, Number.MAX_SAFE_INTEGER),
        completed: toFiniteInteger(entry.completed, 0, 0, Number.MAX_SAFE_INTEGER),
        failed: toFiniteInteger(entry.failed, 0, 0, Number.MAX_SAFE_INTEGER),
        canceled: toFiniteInteger(entry.canceled, 0, 0, Number.MAX_SAFE_INTEGER),
        status: String(entry.status || 'pending').trim(),
        policyHold: typeof entry.policyHold === 'string' ? entry.policyHold : null,
        activeIndex: toFiniteInteger(entry.activeIndex, 0, 0, Number.MAX_SAFE_INTEGER),
        prompts: Array.isArray(entry.prompts)
          ? entry.prompts
            .filter((prompt): prompt is Record<string, unknown> => !!prompt && typeof prompt === 'object')
            .map((prompt) => ({
              requestId: String(prompt.requestId || entry.requestId || '').trim(),
              promptId: String(prompt.promptId || '').trim(),
              promptIndex: toFiniteInteger(prompt.promptIndex, 0, 0, Number.MAX_SAFE_INTEGER),
              prompt: String(prompt.prompt || '').trim(),
              status: String(prompt.status || 'pending').trim() as QueuePromptStatus,
              error: String(prompt.error || '').trim(),
              policyHold: typeof prompt.policyHold === 'string' ? prompt.policyHold : null,
              updatedAt: toFiniteInteger(prompt.updatedAt, 0, 0, Number.MAX_SAFE_INTEGER),
            }))
          : [],
      }))
      .filter((entry) => entry.requestId.length > 0)
    : [];

  return {
    paused: source.paused === true,
    activeRequestId: String(source.activeRequestId || '').trim(),
    activePromptIndex: toFiniteInteger(source.activePromptIndex, 0, 0, Number.MAX_SAFE_INTEGER),
    requests,
    updatedAt: toFiniteInteger(source.updatedAt, Date.now(), 0, Number.MAX_SAFE_INTEGER),
  };
}

function summarizeQueue(snapshot: QueueSnapshot | null): UmbraQueueSummary {
  if (!snapshot || snapshot.requests.length <= 0) return EMPTY_QUEUE_SUMMARY;
  const prompts = snapshot.requests.flatMap((request) => request.prompts);
  const count = (status: QueuePromptStatus) => prompts.filter((prompt) => prompt.status === status).length;
  const running = count('running') + count('submitting');
  const pending = count('pending');
  const completed = count('completed');
  const failed = count('failed');
  const canceled = count('canceled') + count('interrupted');
  const total = prompts.length || snapshot.requests.reduce((sum, request) => sum + request.total, 0);
  const terminal = completed + failed + canceled;
  const activeRequest = snapshot.requests.find((request) => request.requestId === snapshot.activeRequestId)
    || snapshot.requests.find((request) => request.prompts.some((prompt) => prompt.status === 'running' || prompt.status === 'submitting'))
    || snapshot.requests.find((request) => request.prompts.some((prompt) => prompt.status === 'pending'))
    || null;
  const activePrompt = activeRequest?.prompts.find((prompt) => prompt.status === 'running' || prompt.status === 'submitting')
    || activeRequest?.prompts.find((prompt) => prompt.status === 'pending')
    || null;
  const powerPrompterPrompts = snapshot.requests
    .filter((request) => request.origin === 'power_prompter')
    .flatMap((request) => request.prompts);
  const powerPrompterRunning = powerPrompterPrompts.filter((prompt) => (
    prompt.status === 'running' || prompt.status === 'submitting'
  )).length;
  const powerPrompterPending = powerPrompterPrompts.filter((prompt) => prompt.status === 'pending').length;
  const powerPrompterRemaining = powerPrompterRunning + powerPrompterPending;
  const umbraUiTargets = resolveUmbraUiQueueControlTargets(snapshot.activeRequestId, snapshot.requests);
  const umbraUiRunning = umbraUiTargets.running;
  const umbraUiRemaining = umbraUiTargets.running + umbraUiTargets.pending;

  return {
    groups: snapshot.requests.filter((request) => request.prompts.some((prompt) => (
      prompt.status === 'pending' || prompt.status === 'submitting' || prompt.status === 'running'
    ))).length,
    total,
    running,
    pending,
    completed,
    failed,
    canceled,
    remaining: running + pending,
    progress: total > 0 ? Math.max(0, Math.min(1, terminal / total)) : 0,
    paused: snapshot.paused,
    activePrompt: activePrompt?.prompt || '',
    activePosition: activePrompt ? activePrompt.promptIndex + 1 : 0,
    activeTotal: activeRequest?.total || activeRequest?.prompts.length || 0,
    activeWorkflowName: activeRequest?.apiWorkflowName || '',
    powerPrompterActive: powerPrompterRemaining > 0 && !snapshot.paused,
    powerPrompterRunning,
    powerPrompterRemaining,
    umbraUiActive: !!umbraUiTargets.activeRequestId,
    umbraUiRunning,
    umbraUiRemaining,
    umbraUiActiveRequestId: umbraUiTargets.activeRequestId,
    umbraUiRequestIds: umbraUiTargets.requestIds,
  };
}

function createRequestId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `umbra-ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export async function loadUmbraUiWorkflowCatalog(fetcher: typeof fetch = fetch): Promise<ApiWorkflowItem[]> {
  // User API workflows are optional for Umbra UI. A failure to list them must
  // not hide the bundled, locked generation pipelines.
  const [userWorkflows, pipelineResponse] = await Promise.all([
    fetcher('/api/powerprompter/api-workflows', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return [] as ApiWorkflowItem[];
        const payload = await response.json().catch(() => ({}));
        return payload?.success === false || !Array.isArray(payload?.items)
          ? [] as ApiWorkflowItem[]
          : payload.items as ApiWorkflowItem[];
      })
      .catch(() => [] as ApiWorkflowItem[]),
    fetcher('/api/umbra-ui/pipelines', { cache: 'no-store' }),
  ]);
  const pipelinePayload = await pipelineResponse.json().catch(() => ({}));
  if (!pipelineResponse.ok || pipelinePayload?.success === false) {
    throw new Error(pipelinePayload?.error || 'Failed to load Umbra UI pipelines.');
  }
  const items = mergeUmbraUiWorkflowCatalog(
    userWorkflows,
    Array.isArray(pipelinePayload?.items) ? pipelinePayload.items as ApiWorkflowItem[] : [],
  );
  const pipelines = Array.isArray(pipelinePayload?.pipelines)
    ? pipelinePayload.pipelines as Array<UmbraUiPipelineDescriptor & { workflowId?: string }>
    : [];
  const pipelinesByWorkflow = new Map<string, UmbraUiPipelineDescriptor[]>();
  for (const pipeline of pipelines) {
    const workflowId = String(pipeline.workflowId || '').trim();
    if (!workflowId) continue;
    const current = pipelinesByWorkflow.get(workflowId) || [];
    const capabilities = normalizeUmbraUiPipelineCapabilities(pipeline.capabilities, pipeline.modelSources);
    const readiness = normalizeUmbraUiPipelineReadiness(
      pipeline.readiness,
      capabilities,
      pipeline.modelSources,
    );
    current.push({
      feature: pipeline.feature,
      modelFamily: pipeline.modelFamily,
      modelFamilyKey: pipeline.modelFamilyKey,
      modelSources: [...pipeline.modelSources],
      priority: pipeline.priority,
      locked: true,
      ...(pipeline.inpaintAdapter ? { inpaintAdapter: pipeline.inpaintAdapter } : {}),
      ...(pipeline.instructionEditing === true ? { instructionEditing: true } : {}),
      ...(pipeline.defaults ? { defaults: { ...pipeline.defaults } } : {}),
      capabilities,
      ...(pipeline.inpaintCanvas ? { inpaintCanvas: pipeline.inpaintCanvas } : {}),
      readiness,
    });
    pipelinesByWorkflow.set(workflowId, current);
  }
  return items.map((item) => ({
    ...item,
    umbraUiPipelines: pipelinesByWorkflow.get(item.id) || item.umbraUiPipelines || [],
  }));
}

export function useUmbraPowerPrompterBridge(comfyUiConnected = false, rememberPreview = false) {
  const wsRef = React.useRef<WebSocket | null>(null);
  const reconnectTimerRef = React.useRef<number | null>(null);
  const pendingQueueAcksRef = React.useRef(new Map<string, PendingQueueAck>());
  const pendingLoraCatalogRef = React.useRef(new Map<string, PendingCatalogRequest<string[]>>());
  const pendingLoraInfoRef = React.useRef(new Map<string, PendingCatalogRequest<PowerPrompterLoraInfoPayload>>());
  const pendingModelInfoRef = React.useRef(new Map<string, PendingCatalogRequest<PowerPrompterModelInfoPayload>>());
  const ownedRequestIdsRef = React.useRef(new Set<string>());
  const ownedRequestKindsRef = React.useRef(new Map<string, UmbraUiRequestMediaKind>());
  const ownedRequestPromptsRef = React.useRef(new Map<string, string[]>());
  const reportedPromptFailuresRef = React.useRef(new Set<string>());
  const reportedRequestFailuresRef = React.useRef(new Set<string>());
  const [connected, setConnected] = React.useState(false);
  const [queueSnapshot, setQueueSnapshot] = React.useState<QueueSnapshot | null>(null);
  const queueActivities = React.useMemo(
    () => buildUmbraQueueActivitiesFromControllerSnapshot(queueSnapshot),
    [queueSnapshot],
  );
  const [generationPreview, setGenerationPreview] = React.useState<UmbraGenerationPreview | null>(null);
  const [imageHistory, setImageHistory] = React.useState<ImagePreviewHistory<UmbraSavedImage>>(() => {
    const restored = rememberPreview ? readPreviewBookmark() : null;
    return { queue: { target: null, completed: restored?.owner ?? null }, recent: [], displayed: restored?.image ?? null, displayedAt: restored?.owner.updatedAt ?? 0 };
  });
  React.useEffect(() => {
    if (rememberPreview && imageHistory.displayed) writePreviewBookmark(imageHistory.displayed, imageHistory.displayedAt);
  }, [rememberPreview, imageHistory.displayed, imageHistory.displayedAt]);

  const [videoJobs, setVideoJobs] = React.useState<UmbraVideoReviewJob[]>([]);
  const [videoJobsLoading, setVideoJobsLoading] = React.useState(true);
  const [videoJobsError, setVideoJobsError] = React.useState('');
  const videoJobsMutationRevisionRef = React.useRef(0);
  const videoJobsRequestRevisionRef = React.useRef(0);
  const videoJobsAppliedRevisionRef = React.useRef(0);
  const videoOutputHandoffRef = React.useRef(createUmbraUiVideoOutputHandoffState());
  const [workflows, setWorkflows] = React.useState<ApiWorkflowItem[]>([]);
  const [inheritedGeneration, setInheritedGeneration] = React.useState<Record<string, unknown> | null>(null);
  const [modelCatalog, setModelCatalog] = React.useState<UmbraModelCatalog>(EMPTY_MODEL_CATALOG);
  const [videoModelCatalog, setVideoModelCatalog] = React.useState<UmbraVideoModelCatalog>(EMPTY_VIDEO_MODEL_CATALOG);
  const [modelCatalogRevision, setModelCatalogRevision] = React.useState(0);
  const [pipelineCatalogRevision, setPipelineCatalogRevision] = React.useState(0);
  const [loraCatalog, setLoraCatalog] = React.useState<string[]>([]);
  const [loraCatalogLoading, setLoraCatalogLoading] = React.useState(false);
  const loraInfoCacheRef = React.useRef(new ModelInfoRequestCache<PowerPrompterLoraInfoPayload>((info) => info.civitai ? 300_000 : 30_000));
  const modelInfoCacheRef = React.useRef(new ModelInfoRequestCache<PowerPrompterModelInfoPayload>((info) => info.civitai ? 300_000 : 30_000));

  const refreshVideoJobs = React.useCallback(async () => {
    const mutationRevision = videoJobsMutationRevisionRef.current;
    const requestRevision = ++videoJobsRequestRevisionRef.current;
    // Allow slow polls to make progress, but never overwrite a newer settled request.
    const canApply = () => mutationRevision === videoJobsMutationRevisionRef.current
      && requestRevision >= videoJobsAppliedRevisionRef.current;
    try {
      const jobs = await fetchVideoReviewJobs();
      if (canApply()) {
        videoJobsAppliedRevisionRef.current = requestRevision;
        const handoff = observeUmbraUiVideoJobs(videoOutputHandoffRef.current, jobs, true);
        videoOutputHandoffRef.current = handoff.state;
        for (const detail of handoff.events) {
          window.dispatchEvent(new CustomEvent('umbra:powerprompter-output-saved', { detail }));
        }
        setVideoJobs(jobs);
        setVideoJobsError('');
      }
      return jobs;
    } catch (error) {
      if (canApply()) {
        videoJobsAppliedRevisionRef.current = requestRevision;
        setVideoJobsError(error instanceof Error ? error.message : 'Failed to load video review queue.');
      }
      return [];
    } finally {
      if (canApply()) {
        setVideoJobsLoading(false);
      }
    }
  }, []);

  const clearVideoJobs = React.useCallback(async () => {
    videoJobsMutationRevisionRef.current += 1;
    try {
      const response = await fetch('/api/umbra-ui/video-jobs/clear', {
        method: 'POST',
        cache: 'no-store',
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || payload?.success === false) {
        throw new Error(String(payload?.error || 'Failed to clear the video review queue.'));
      }
      videoJobsMutationRevisionRef.current += 1;
      setVideoJobs([]);
      setVideoJobsError('');
      setVideoJobsLoading(false);
      return Math.max(0, Number(payload?.removed) || 0);
    } catch (error) {
      videoJobsMutationRevisionRef.current += 1;
      const message = error instanceof Error ? error.message : 'Failed to clear the video review queue.';
      setVideoJobsError(message);
      setVideoJobsLoading(false);
      throw error;
    }
  }, []);

  React.useEffect(() => {
    void refreshVideoJobs();
    const interval = window.setInterval(() => void refreshVideoJobs(), 2500);
    return () => window.clearInterval(interval);
  }, [refreshVideoJobs]);

  React.useEffect(() => {
    let canceled = false;
    void loadUmbraUiWorkflowCatalog()
      .then((items) => {
        if (canceled) return;
        setWorkflows(items);
      })
      .catch((error) => console.warn('[Umbra UI] Failed to load API workflows:', error));
    return () => {
      canceled = true;
    };
  }, [comfyUiConnected, pipelineCatalogRevision]);

  React.useEffect(() => {
    let canceled = false;
    if (!comfyUiConnected) {
      setModelCatalog((current) => ({ ...current, loading: false, error: '' }));
      return;
    }
    setModelCatalog((current) => ({ ...current, loading: true, error: '' }));
    void Promise.all([
      fetchNodeRequiredInputs('UmbraPowerPrompter'),
      fetchNodeRequiredInputs('CLIPLoader').catch(() => ({})),
      fetchNodeRequiredInputs('CLIPLoaderGGUF').catch(() => ({})),
      fetchNodeRequiredInputs('VAELoader').catch(() => ({})),
      fetchNodeRequiredInputs('CLIPVisionLoader').catch(() => ({})),
      fetchNodeRequiredInputs('StyleModelLoader').catch(() => ({})),
      fetchNodeRequiredInputs('ControlNetLoader').catch(() => ({})),
      fetchNodeRequiredInputs('AnimaLLLiteApply').catch(() => null),
      fetchNodeRequiredInputs('ModelPatchLoader').catch(() => ({})),
      fetchNodeRequiredInputs('IPAdapterModelLoader').catch(() => ({})),
      fetchNodeRequiredInputs('UpscaleModelLoader').catch(() => ({})),
      fetchNodeRequiredInputs('UltralyticsDetectorProvider').catch(() => ({})),
      fetchNodeRequiredInputs('SAMLoader').catch(() => ({})),
      Promise.all([
        'CannyEdgePreprocessor',
        'DepthAnythingV2Preprocessor',
        'DWPreprocessor',
        'LineArtPreprocessor',
        'AnimeLineArtPreprocessor',
        'HEDPreprocessor',
        'FakeScribblePreprocessor',
        'MediaPipe-FaceMeshPreprocessor',
        'M-LSDPreprocessor',
        'MiDaS-NormalMapPreprocessor',
        'PiDiNetPreprocessor',
        'ShufflePreprocessor',
      ].map(async (nodeType) => {
        try {
          await fetchNodeRequiredInputs(nodeType);
          return nodeType;
        } catch {
          return '';
        }
      })),
    ])
      .then(([
        requiredInputs,
        clipInputs,
        ggufClipInputs,
        vaeInputs,
        clipVisionInputs,
        styleModelInputs,
        controlNetInputs,
        animaLlliteInputs,
        modelPatchInputs,
        ipAdapterInputs,
        upscaleInputs,
        detectorInputs,
        samInputs,
        controlPreprocessors,
      ]) => {
        if (canceled) return;
        setModelCatalog({
          checkpoints: readObjectInfoChoices(requiredInputs, 'checkpoint_name'),
          diffusersModels: readObjectInfoChoices(requiredInputs, 'diffusers_model'),
          diffusionModels: readObjectInfoChoices(requiredInputs, 'diffusion_model_name'),
          unetModels: readObjectInfoChoices(requiredInputs, 'unet_name'),
          ggufModels: readObjectInfoChoices(requiredInputs, 'gguf_name'),
          textEncoders: Array.from(new Set([
            ...readObjectInfoChoices(clipInputs, 'clip_name'),
            ...readObjectInfoChoices(ggufClipInputs, 'clip_name'),
          ])),
          vaes: readObjectInfoChoices(vaeInputs, 'vae_name'),
          clipVision: readObjectInfoChoices(clipVisionInputs, 'clip_name'),
          styleModels: readObjectInfoChoices(styleModelInputs, 'style_model_name'),
          controlnets: readObjectInfoChoices(controlNetInputs, 'control_net_name'),
          animaLlliteModels: readObjectInfoChoices(animaLlliteInputs || {}, 'lllite_name'),
          animaLlliteAvailable: animaLlliteInputs !== null,
          modelPatches: readObjectInfoChoices(modelPatchInputs, 'name'),
          ipAdapterModels: readObjectInfoChoices(ipAdapterInputs, 'ipadapter_file'),
          controlPreprocessors: controlPreprocessors.filter(Boolean),
          upscaleModels: readObjectInfoChoices(upscaleInputs, 'model_name'),
          detectorModels: readObjectInfoChoices(detectorInputs, 'model_name'),
          samModels: readObjectInfoChoices(samInputs, 'model_name'),
          samplers: readObjectInfoChoices(requiredInputs, 'sampler_name'),
          schedulers: readObjectInfoChoices(requiredInputs, 'scheduler'),
          loading: false,
          error: '',
        });
      })
      .catch((error) => {
        if (canceled) return;
        setModelCatalog((current) => ({
          ...current,
          loading: false,
          error: error instanceof Error ? error.message : 'Failed to load the ComfyUI model catalog.',
        }));
      });
    return () => {
      canceled = true;
    };
  }, [comfyUiConnected, modelCatalogRevision]);

  React.useEffect(() => {
    let canceled = false;
    if (!comfyUiConnected) {
      setVideoModelCatalog((current) => ({ ...current, loading: false, error: '' }));
      return;
    }
    setVideoModelCatalog((current) => ({ ...current, loading: true, error: '' }));
    void Promise.all([
      fetchNodeRequiredInputs('UNETLoader'),
      fetchNodeRequiredInputs('UnetLoaderGGUF').catch(() => ({})),
      fetchNodeRequiredInputs('CheckpointLoaderSimple'),
      fetchNodeRequiredInputs('LoraLoaderModelOnly'),
      fetchNodeRequiredInputs('CLIPLoader'),
      fetchNodeRequiredInputs('CLIPLoaderGGUF').catch(() => ({})),
      fetchNodeRequiredInputs('VAELoader'),
      fetchNodeRequiredInputs('CLIPVisionLoader'),
      fetchNodeRequiredInputs('LatentUpscaleModelLoader'),
      fetchNodeRequiredInputs('FrameInterpolationModelLoader').catch(() => ({})),
      fetchNodeRequiredInputs('UpscaleModelLoader').catch(() => ({})),
      fetchNodeAvailable('RTXVideoSuperResolution').catch(() => false),
      fetchNodeAvailable('UmbraLTXDirector').catch(() => false),
      fetchNodeRequiredInputs('KSamplerAdvanced'),
      fetchNodeRequiredInputs('DualCLIPLoader').catch(() => ({})),
      fetchNodeRequiredInputs('DualCLIPLoaderGGUF').catch(() => ({})),
      fetchNodeRequiredInputs('ModelAttentionBackend').catch(() => ({})),
      fetchNodeRequiredInputs('VAELoaderKJ').catch(() => ({})),
    ]).then(([
      unetInputs,
      ggufUnetInputs,
      checkpointInputs,
      loraInputs,
      clipInputs,
      ggufClipInputs,
      vaeInputs,
      clipVisionInputs,
      latentUpscaleInputs,
      frameInterpolationInputs,
      upscaleInputs,
      rtxAvailable,
      umbraDirectorAvailable,
      samplerInputs,
      dualClipInputs,
      dualGgufClipInputs,
      attentionInputs,
      kjVaeInputs,
    ]) => {
      if (canceled) return;
      setVideoModelCatalog({
        attentionBackends: readObjectInfoChoices(attentionInputs, 'attention'),
        diffusionModels: Array.from(new Set([
          ...readObjectInfoChoices(unetInputs, 'unet_name'),
          ...readObjectInfoChoices(ggufUnetInputs, 'unet_name'),
        ])),
        checkpoints: readObjectInfoChoices(checkpointInputs, 'ckpt_name'),
        loras: readObjectInfoChoices(loraInputs, 'lora_name'),
        textEncoders: Array.from(new Set([
          ...readObjectInfoChoices(clipInputs, 'clip_name'),
          ...readObjectInfoChoices(ggufClipInputs, 'clip_name'),
          ...readObjectInfoChoices(dualClipInputs, 'clip_name1'),
          ...readObjectInfoChoices(dualClipInputs, 'clip_name2'),
          ...readObjectInfoChoices(dualGgufClipInputs, 'clip_name1'),
          ...readObjectInfoChoices(dualGgufClipInputs, 'clip_name2'),
        ])),
        vaes: Array.from(new Set([...readObjectInfoChoices(vaeInputs, 'vae_name'), ...readObjectInfoChoices(kjVaeInputs, 'vae_name')])),
        clipVision: readObjectInfoChoices(clipVisionInputs, 'clip_name'),
        latentUpscaleModels: readObjectInfoChoices(latentUpscaleInputs, 'model_name'),
        frameInterpolationModels: readObjectInfoChoices(frameInterpolationInputs, 'model_name'),
        upscaleModels: readObjectInfoChoices(upscaleInputs, 'model_name'),
        rtxAvailable,
        umbraDirectorAvailable,
        samplers: readObjectInfoChoices(samplerInputs, 'sampler_name'),
        schedulers: readObjectInfoChoices(samplerInputs, 'scheduler'),
        loading: false,
        error: '',
      });
    }).catch((error) => {
      if (canceled) return;
      setVideoModelCatalog((current) => ({
        ...current,
        loading: false,
        error: error instanceof Error ? error.message : 'Failed to load the ComfyUI video model catalog.',
      }));
    });
    return () => {
      canceled = true;
    };
  }, [comfyUiConnected, modelCatalogRevision]);

  React.useEffect(() => {
    let disposed = false;

    const rejectPendingAcks = (message: string) => {
      for (const pending of pendingQueueAcksRef.current.values()) {
        window.clearTimeout(pending.timer);
        pending.reject(new Error(message));
      }
      pendingQueueAcksRef.current.clear();
    };

    const rejectPendingCatalogRequests = (message: string) => {
      const maps = [pendingLoraCatalogRef.current, pendingLoraInfoRef.current, pendingModelInfoRef.current];
      for (const pendingMap of maps) {
        for (const pending of pendingMap.values()) {
          window.clearTimeout(pending.timer);
          pending.reject(new Error(message));
        }
        pendingMap.clear();
      }
    };

    const reportPromptFailure = (payload: Record<string, unknown>) => {
      const requestId = String(payload.requestId || '').trim();
      if (!requestId || !ownedRequestIdsRef.current.has(requestId) || payload.failed !== true || payload.canceled === true) return;
      const promptIndex = toFiniteInteger(payload.promptIndex, 0, 0, Number.MAX_SAFE_INTEGER);
      const key = `${requestId}:${promptIndex}`;
      if (reportedPromptFailuresRef.current.has(key)) return;
      reportedPromptFailuresRef.current.add(key);
      reportedRequestFailuresRef.current.add(requestId);
      const detail = String(payload.error || '').trim();
      useToastStore.getState().addToast({
        type: 'error',
        message: detail || `Umbra UI generation ${promptIndex + 1} failed in ComfyUI. Check the queue details and try again.`,
      });
    };

    const connect = () => {
      if (disposed) return;
      const current = wsRef.current;
      if (current && (current.readyState === WebSocket.OPEN || current.readyState === WebSocket.CONNECTING)) return;

      let lastSnapshot: QueueSnapshot | null = null;
      const ws = new WebSocket(createPrompterWsUrl());
      wsRef.current = ws;
      ws.onopen = () => {
        if (disposed || wsRef.current !== ws) return;
        ws.send(JSON.stringify({
          type: 'register',
          compactQueueSnapshots: true,
          role: 'powerprompter',
          source: 'umbra-ui-workspace',
        }));
      };
      ws.onmessage = (event) => {
        let payload: Record<string, unknown> | null = null;
        try {
          payload = JSON.parse(String(event.data || '{}')) as Record<string, unknown>;
        } catch {
          return;
        }
        const type = String(payload?.type || '').trim();
        if (type === 'registered') {
          setConnected(true);
          return;
        }
        if (type === 'queue_snapshot') {
          const snapshotKinds = readUmbraUiSnapshotRequestMediaKinds(payload?.snapshot);
          const snapshot = normalizeQueueSnapshot(payload?.snapshot);
          const snapshotUpdatedAt = snapshot?.updatedAt ?? 0;
          for (const request of snapshot?.requests || []) {
            if (request.origin !== 'umbra_ui') continue;
            ownedRequestIdsRef.current.add(request.requestId);
            const kind = snapshotKinds.get(request.requestId);
            if (kind) ownedRequestKindsRef.current.set(request.requestId, kind);
            else {
              const ownedKind = ownedRequestKindsRef.current.get(request.requestId);
              if (ownedKind) snapshotKinds.set(request.requestId, ownedKind);
            }
            if (request.prompts.length > 0) {
              const prompts: string[] = [];
              for (const prompt of request.prompts) prompts[prompt.promptIndex] = prompt.prompt;
              ownedRequestPromptsRef.current.set(request.requestId, prompts);
            }
            for (const prompt of request.prompts) {
              const failureAge = snapshotUpdatedAt - prompt.updatedAt;
              if (prompt.status === 'failed' && prompt.error
                && failureAge >= 0 && failureAge <= SNAPSHOT_FAILURE_RECOVERY_MS) {
                reportPromptFailure({
                  requestId: request.requestId,
                  promptIndex: prompt.promptIndex,
                  failed: true,
                  error: prompt.error,
                });
              }
            }
          }
          const pointer = (payload.snapshot as { latestImagePreview?: Record<string, unknown> } | null)?.latestImagePreview;
          const replay = rememberPreview && pointer && restorePreviewRecord(pointer)?.image;
          setImageHistory(previous => {
            const next = updateImagePreviewHistory(previous, { snapshot, kinds: snapshotKinds });
            if (!replay || (replay.savedAt ?? 0) < next.displayedAt || next.displayed?.ppuid === replay.ppuid) return next;
            return updateImagePreviewHistory(next, { saved: replay });
          });
          lastSnapshot = snapshot;
          setQueueSnapshot(snapshot);
          void refreshVideoJobs();
          return;
        }
        if (type === 'document_state') {
          const session = payload?.session && typeof payload.session === 'object'
            ? payload.session as Record<string, unknown>
            : null;
          const document = session?.document && typeof session.document === 'object'
            ? session.document as Record<string, unknown>
            : null;
          const generation = document?.generation && typeof document.generation === 'object'
            ? document.generation as Record<string, unknown>
            : null;
          if (generation) setInheritedGeneration(generation);
          return;
        }
        if (type === 'lora_catalog_result') {
          const requestId = String(payload?.requestId || '').trim();
          const pending = pendingLoraCatalogRef.current.get(requestId);
          if (!pending) return;
          window.clearTimeout(pending.timer);
          pendingLoraCatalogRef.current.delete(requestId);
          if (payload?.success === false) {
            pending.reject(new Error(String(payload?.error || 'Failed to load the LoRA catalog.')));
            return;
          }
          const items = Array.isArray(payload?.items)
            ? Array.from(new Set(payload.items
              .map((entry) => String(entry || '').trim().replace(/\\/g, '/'))
              .filter(Boolean)))
            : [];
          setLoraCatalog(items);
          pending.resolve(items);
          return;
        }
        if (type === 'lora_info_result') {
          const requestId = String(payload?.requestId || '').trim();
          const pending = pendingLoraInfoRef.current.get(requestId);
          if (!pending) return;
          window.clearTimeout(pending.timer);
          pendingLoraInfoRef.current.delete(requestId);
          if (payload?.success === false) {
            pending.reject(new Error(String(payload?.error || 'Failed to load LoRA metadata.')));
            return;
          }
          const info: PowerPrompterLoraInfoPayload = {
            loraName: String(payload?.loraName || '').trim().replace(/\\/g, '/'),
            metadata: payload?.metadata && typeof payload.metadata === 'object'
              ? payload.metadata as Record<string, unknown>
              : {},
            civitai: payload?.civitai && typeof payload.civitai === 'object'
              ? payload.civitai as Record<string, unknown>
              : null,
            trainedTags: Array.isArray(payload?.trainedTags)
              ? Array.from(new Set(payload.trainedTags.map((entry) => String(entry || '').trim()).filter(Boolean)))
              : [],
            triggerWords: extractUmbraUiLoraTriggerWords(payload),
            trainingTags: Array.isArray(payload?.trainingTags)
              ? Array.from(new Set(payload.trainingTags.map((entry) => String(entry || '').trim()).filter(Boolean)))
              : [],
            descriptionHtml: String(payload?.descriptionHtml || '').trim(),
            descriptionText: String(payload?.descriptionText || '').trim(),
          };
          pending.resolve(info);
          return;
        }
        if (type === 'model_info_result') {
          const requestId = String(payload?.requestId || '').trim();
          const pending = pendingModelInfoRef.current.get(requestId);
          if (!pending) return;
          window.clearTimeout(pending.timer);
          pendingModelInfoRef.current.delete(requestId);
          if (payload?.success === false) {
            pending.reject(new Error(String(payload?.error || 'Failed to load checkpoint metadata.')));
            return;
          }
          const info: PowerPrompterModelInfoPayload = {
            modelName: String(payload?.modelName || '').trim().replace(/\\/g, '/'),
            metadata: payload?.metadata && typeof payload.metadata === 'object'
              ? payload.metadata as Record<string, unknown>
              : {},
            civitai: payload?.civitai && typeof payload.civitai === 'object'
              ? payload.civitai as Record<string, unknown>
              : null,
            trainedTags: Array.isArray(payload?.trainedTags)
              ? Array.from(new Set(payload.trainedTags.map((entry) => String(entry || '').trim()).filter(Boolean)))
              : [],
            descriptionHtml: String(payload?.descriptionHtml || '').trim(),
            descriptionText: String(payload?.descriptionText || '').trim(),
          };
          pending.resolve(info);
          return;
        }
        if (type === 'generation_preview') {
          const requestId = String(payload?.requestId || '').trim();
          if (!requestId || !isUmbraUiImageMediaEvent(
            payload, ownedRequestIdsRef.current.has(requestId), ownedRequestKindsRef.current.get(requestId),
          )) return;
          const promptIndex = toFiniteInteger(payload?.promptIndex, 0, 0, Number.MAX_SAFE_INTEGER);
          const promptId = String(payload?.promptId || '').trim();
          const knownPrompt = lastSnapshot?.requests.find((request) => request.requestId === requestId)
            ?.prompts.find((prompt) => prompt.promptIndex === promptIndex);
          if (knownPrompt && (['completed', 'failed', 'canceled', 'interrupted'].includes(knownPrompt.status)
            || (promptId && knownPrompt.promptId && promptId !== knownPrompt.promptId))) return;
          const imageDataUrl = String(payload?.imageDataUrl || '').trim();
          if (!imageDataUrl.startsWith('data:image/')) return;
          setGenerationPreview({
            privacyClass: payload?.privacyClass === 'nsfw'
              || classifyUmbraMediaMetadata(payload) === 'nsfw'
              || classifyUmbraPrompt(ownedRequestPromptsRef.current.get(requestId)?.[Number(payload?.promptIndex) || 0]) === 'nsfw'
              ? 'nsfw' : 'normal',
            requestId,
            promptIndex,
            promptId,
            imageDataUrl,
            step: toFiniteInteger(payload?.step, 0, 0, Number.MAX_SAFE_INTEGER),
            maxStep: toFiniteInteger(payload?.maxStep, 0, 0, Number.MAX_SAFE_INTEGER),
            updatedAt: toFiniteInteger(payload?.updatedAt, Date.now(), 0, Number.MAX_SAFE_INTEGER),
          });
          return;
        }
        if (type === 'job_progress') {
          const requestId = String(payload?.requestId || '').trim();
          if (!requestId || !ownedRequestIdsRef.current.has(requestId)) return;
          const promptIndex = toFiniteInteger(payload?.promptIndex, 0, 0, Number.MAX_SAFE_INTEGER);
          setGenerationPreview((currentPreview) => {
            if (!currentPreview || currentPreview.requestId !== requestId || currentPreview.promptIndex !== promptIndex) {
              return currentPreview;
            }
            return {
              ...currentPreview,
              step: toFiniteInteger(payload?.step ?? payload?.progress, currentPreview.step, 0, Number.MAX_SAFE_INTEGER),
              maxStep: toFiniteInteger(payload?.maxStep ?? payload?.progressMax, currentPreview.maxStep, 0, Number.MAX_SAFE_INTEGER),
              updatedAt: Date.now(),
            };
          });
          return;
        }
        if (type === 'queue_progress') {
          reportPromptFailure(payload);
          return;
        }
        if (type === 'job_idle') {
          const requestId = String(payload?.requestId || '').trim();
          if (requestId && ownedRequestIdsRef.current.has(requestId)
            && payload?.success === false && payload?.canceled !== true
            && !reportedRequestFailuresRef.current.has(requestId)) {
            reportedRequestFailuresRef.current.add(requestId);
            useToastStore.getState().addToast({
              type: 'error',
              message: String(payload?.error || 'Umbra UI generation failed in ComfyUI. Check the queue details and try again.'),
            });
          }
          return;
        }
        if (type === 'queue_saved_outputs') {
          const requestId = String(payload?.requestId || '').trim();
          if (!ownedRequestIdsRef.current.has(requestId)) return;
          reportLastFrameExportIssues(payload);
          void refreshVideoJobs();
          if (!isUmbraUiImageMediaEvent(payload, true, ownedRequestKindsRef.current.get(requestId))) {
            if (payload.mediaType === 'video' || ownedRequestKindsRef.current.get(requestId) === 'video') {
              const handoff = observeUmbraUiVideoSavedOutput(videoOutputHandoffRef.current, payload);
              videoOutputHandoffRef.current = handoff.state;
              if (handoff.event) {
                window.dispatchEvent(new CustomEvent('umbra:powerprompter-output-saved', { detail: handoff.event }));
              }
            }
            window.dispatchEvent(new CustomEvent('umbra:umbra-ui-output-refresh'));
            return;
          }
          const outputs = Array.isArray(payload?.outputs) ? payload.outputs : [];
          const image = outputs.find((entry) => {
            if (!entry || typeof entry !== 'object') return false;
            const source = entry as Record<string, unknown>;
            if (source.type === 'input' || source.type === 'temp') return false;
            if (!(source.fullpath || source.fullPath || source.path)) return false;
            const filename = String(source.filename || source.name || '').trim();
            const mediaKind = String(source.mediaKind || '').trim().toLowerCase();
            return /\.(?:avif|bmp|gif|jpe?g|png|tiff?|webp)$/i.test(filename) || mediaKind === 'images';
          }) as Record<string, unknown> | undefined;
          if (!image) {
            window.dispatchEvent(new CustomEvent('umbra:umbra-ui-output-refresh'));
            return;
          }
          const path = String(image.fullpath || image.fullPath || image.path || '').trim();
          if (!path) return;
          const name = String(image.filename || image.name || path.replace(/\\/g, '/').split('/').pop() || 'Umbra UI output').trim();
          const saved: UmbraSavedImage = {
            savedAt: payload.source === 'backend_pipeline' && typeof payload.savedAt === 'number' && Number.isSafeInteger(payload.savedAt) && payload.savedAt > 0 ? payload.savedAt : undefined,
            ppuid: typeof image.ppuid === 'string' ? image.ppuid : undefined,
            privacyClass: classifyUmbraMediaMetadata(image) === 'nsfw'
              || classifyUmbraMediaMetadata(payload) === 'nsfw'
              || classifyUmbraPrompt(ownedRequestPromptsRef.current.get(requestId)?.[Number(payload?.promptIndex) || 0]) === 'nsfw'
              ? 'nsfw' : 'normal',
            requestId,
            promptIndex: toFiniteInteger(payload?.promptIndex, 0, 0, Number.MAX_SAFE_INTEGER),
            promptId: String(payload?.promptId || '').trim(),
            name,
            path,
            imageUrl: `/api/fs/image?${new URLSearchParams({ path, generation: String(payload.promptId || `${requestId}:${payload.promptIndex ?? 0}`) })}`,
            ...(typeof image.filename === 'string' && ['output', 'temp', 'input'].includes(String(image.type)) ? {
              comfyViewUrl: `/comfy/view?${new URLSearchParams({ filename: image.filename, subfolder: String(image.subfolder || ''), type: String(image.type) }).toString()}`,
            } : {}),
            updatedAt: Date.now(),
          };
          setImageHistory(previous => updateImagePreviewHistory(previous, { saved }));
          window.dispatchEvent(new CustomEvent('umbra:umbra-ui-output-refresh'));
          return;
        }
        if (
          type === 'queue_forwarded'
          || type === 'queue_result'
          || type === 'queue_interrupt_result'
          || type === 'queue_cancel_result'
        ) {
          const requestId = String(payload?.requestId || '').trim();
          const pending = pendingQueueAcksRef.current.get(requestId);
          if (!pending) {
            if (type === 'queue_result' && payload?.success === false && !payload?.canceled
              && ownedRequestIdsRef.current.has(requestId) && !reportedRequestFailuresRef.current.has(requestId)) {
              reportedRequestFailuresRef.current.add(requestId);
              useToastStore.getState().addToast({
                type: 'error',
                message: String(payload?.error || 'Umbra UI generation failed. Check the queue details and try again.'),
              });
            }
            return;
          }
          window.clearTimeout(pending.timer);
          pendingQueueAcksRef.current.delete(requestId);
          if (payload?.success === false) {
            reportedRequestFailuresRef.current.add(requestId);
            pending.reject(new Error(String(payload?.error || 'Failed to queue generation.')));
          } else {
            pending.resolve(requestId);
          }
        }
      };
      ws.onerror = () => {
        if (wsRef.current === ws) setConnected(false);
      };
      ws.onclose = () => {
        if (wsRef.current === ws) {
          wsRef.current = null;
          rejectPendingAcks('Umbra UI queue connection closed before acknowledgement. The request may have been accepted; check the shared queue before retrying.');
        }
        setConnected(false);
        rejectPendingCatalogRequests('The ComfyUI catalog bridge disconnected.');
        if (disposed) return;
        reconnectTimerRef.current = window.setTimeout(connect, RECONNECT_DELAY_MS);
      };
    };

    connect();
    return () => {
      disposed = true;
      setConnected(false);
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
      rejectPendingAcks('Umbra UI queue connection closed.');
      rejectPendingCatalogRequests('Umbra UI catalog connection closed.');
      const ws = wsRef.current;
      wsRef.current = null;
      try { ws?.close(); } catch { /* best effort */ }
    };
  }, [refreshVideoJobs, rememberPreview]);

  const requestLoraCatalog = React.useCallback((): Promise<string[]> => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !connected) {
      return fetchUmbraUiCatalog('lora');
    }
    const requestId = createRequestId();
    return new Promise<string[]>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pendingLoraCatalogRef.current.delete(requestId);
        reject(new Error('LoRA catalog request timed out.'));
      }, CATALOG_REQUEST_TIMEOUT_MS);
      pendingLoraCatalogRef.current.set(requestId, { resolve, reject, timer });
      try {
        ws.send(JSON.stringify({ type: 'lora_catalog_request', requestId }));
      } catch (error) {
        window.clearTimeout(timer);
        pendingLoraCatalogRef.current.delete(requestId);
        reject(error instanceof Error ? error : new Error('Failed to request the LoRA catalog.'));
      }
    }).catch(() => fetchUmbraUiCatalog('lora'));
  }, [connected]);

  const requestLoraInfo = React.useCallback((
    loraName: string,
    options?: PowerPrompterInfoRequestOptions,
  ): Promise<PowerPrompterLoraInfoPayload> => {
    const normalizedName = String(loraName || '').trim().replace(/\\/g, '/');
    if (!normalizedName) return Promise.reject(new Error('Choose a LoRA first.'));
    return loraInfoCacheRef.current.get(`${options?.previewOnly ? 'preview' : 'full'}:${normalizedName.toLowerCase()}`, () => {
      const requestThroughHttp = () => fetchUmbraUiCatalogInfo('lora', normalizedName) as Promise<PowerPrompterLoraInfoPayload>;
      // Previews do not require an open ComfyUI browser bridge or its 30s timeout.
      if (options?.previewOnly) return requestThroughHttp();
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !connected) {
        return requestThroughHttp();
      }
      const requestId = createRequestId();
      return new Promise<PowerPrompterLoraInfoPayload>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          pendingLoraInfoRef.current.delete(requestId);
          reject(new Error('LoRA metadata request timed out.'));
        }, CATALOG_REQUEST_TIMEOUT_MS);
        pendingLoraInfoRef.current.set(requestId, { resolve, reject, timer });
        try {
          ws.send(JSON.stringify({
            type: 'lora_info_request',
            requestId,
            loraName: normalizedName,
            previewOnly: options?.previewOnly === true,
          }));
        } catch (error) {
          window.clearTimeout(timer);
          pendingLoraInfoRef.current.delete(requestId);
          reject(error instanceof Error ? error : new Error('Failed to request LoRA metadata.'));
        }
      }).catch(requestThroughHttp);
    });
  }, [connected]);

  const requestModelInfo = React.useCallback((
    modelName: string,
    options?: PowerPrompterInfoRequestOptions,
  ): Promise<PowerPrompterModelInfoPayload> => {
    const normalizedName = String(modelName || '').trim().replace(/\\/g, '/');
    if (!normalizedName) return Promise.reject(new Error('Choose a checkpoint first.'));
    return modelInfoCacheRef.current.get(`${options?.previewOnly ? 'preview' : 'full'}:${normalizedName.toLowerCase()}`, () => {
      const requestThroughHttp = () => fetchUmbraUiCatalogInfo('checkpoint', normalizedName) as Promise<PowerPrompterModelInfoPayload>;
      if (options?.previewOnly) return requestThroughHttp();
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !connected) {
        return requestThroughHttp();
      }
      const requestId = createRequestId();
      return new Promise<PowerPrompterModelInfoPayload>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          pendingModelInfoRef.current.delete(requestId);
          reject(new Error('Checkpoint metadata request timed out.'));
        }, CATALOG_REQUEST_TIMEOUT_MS);
        pendingModelInfoRef.current.set(requestId, { resolve, reject, timer });
        try {
          ws.send(JSON.stringify({
            type: 'model_info_request',
            requestId,
            modelName: normalizedName,
            previewOnly: options?.previewOnly === true,
          }));
        } catch (error) {
          window.clearTimeout(timer);
          pendingModelInfoRef.current.delete(requestId);
          reject(error instanceof Error ? error : new Error('Failed to request checkpoint metadata.'));
        }
      }).catch(requestThroughHttp);
    });
  }, [connected]);

  const refreshLoraCatalog = React.useCallback(async () => {
    loraInfoCacheRef.current.clear();
    setLoraCatalogLoading(true);
    try {
      const items = await requestLoraCatalog();
      setLoraCatalog(items);
      return items;
    } finally {
      setLoraCatalogLoading(false);
    }
  }, [requestLoraCatalog]);

  React.useEffect(() => {
    if (!connected) return;
    void refreshLoraCatalog().catch(() => {
      if (videoModelCatalog.loras.length > 0) setLoraCatalog(videoModelCatalog.loras);
    });
  }, [connected, refreshLoraCatalog, videoModelCatalog.loras]);

  const queueSummary = React.useMemo(() => summarizeQueue(queueSnapshot), [queueSnapshot]);

  const sendQueueControl = React.useCallback((
    type: 'queue_interrupt_active' | 'queue_cancel',
    requestIds: string[],
    activeRequestId = '',
    scope?: 'umbra_ui_all',
  ) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !connected) {
      return Promise.reject(new Error('Umbra UI is still connecting to the queue service.'));
    }
    const normalizedRequestIds = Array.from(new Set(
      requestIds.map((requestId) => String(requestId || '').trim()).filter(Boolean),
    ));
    if (normalizedRequestIds.length <= 0 && scope !== 'umbra_ui_all') {
      return Promise.reject(new Error(type === 'queue_interrupt_active'
        ? 'No Umbra UI generation is active.'
        : 'No Umbra UI generations are queued.'));
    }
    const promptId = type === 'queue_interrupt_active'
      ? queueSnapshot?.requests.find((request) => request.requestId === activeRequestId)
        ?.prompts.find((prompt) => (prompt.status === 'running' || prompt.status === 'submitting') && !!prompt.promptId)?.promptId
      : undefined;
    if (type === 'queue_interrupt_active' && !promptId) {
      return Promise.reject(new Error('The generation is still submitting or has finished. Wait for the queue to update and try again.'));
    }
    const requestId = createRequestId();
    return new Promise<string>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pendingQueueAcksRef.current.delete(requestId);
        reject(new Error(type === 'queue_interrupt_active'
          ? 'Umbra UI skip request timed out.'
          : 'Umbra UI stop request timed out.'));
      }, scope === 'umbra_ui_all' ? QUEUE_ACK_TIMEOUT_MS * 2 : QUEUE_ACK_TIMEOUT_MS);
      pendingQueueAcksRef.current.set(requestId, { resolve, reject, timer });
      try {
        ws.send(JSON.stringify({
          type,
          requestId,
          queueTargetType: 'pipeline',
          requestIds: normalizedRequestIds,
          ...(scope ? { scope } : {}),
          ...(activeRequestId ? { activeRequestId } : {}),
          ...(promptId ? { promptId } : {}),
        }));
      } catch (error) {
        window.clearTimeout(timer);
        pendingQueueAcksRef.current.delete(requestId);
        reject(error instanceof Error ? error : new Error('Failed to send the Umbra UI queue control.'));
      }
    });
  }, [connected, queueSnapshot]);

  const skipActiveUmbraJob = React.useCallback(() => {
    const activeRequestId = queueSummary.umbraUiActiveRequestId;
    return sendQueueControl('queue_interrupt_active', activeRequestId ? [activeRequestId] : [], activeRequestId);
  }, [queueSummary.umbraUiActiveRequestId, sendQueueControl]);

  const stopAllUmbraJobs = React.useCallback(async () => {
    await sendQueueControl('queue_cancel', queueSummary.umbraUiRequestIds, '', 'umbra_ui_all');
  }, [queueSummary.umbraUiRequestIds, sendQueueControl]);

  const cancelOwnedImage = React.useCallback(async (requestId: string) => {
    if (!ownedRequestIdsRef.current.has(requestId)) throw new Error('This generation belongs to another workspace.');
    await sendQueueControl('queue_cancel', [requestId]);
    if (queueSummary.umbraUiActiveRequestId === requestId) {
      await sendQueueControl('queue_interrupt_active', [requestId], requestId);
    }
  }, [queueSummary.umbraUiActiveRequestId, sendQueueControl]);

  const submitQueueBatchRequest = React.useCallback((
    prompts: string[],
    generations: Record<string, unknown>[],
    styleNames: string[],
    routing: {
      feature: UmbraUiPipelineFeature;
      modelFamily: string;
    },
    queuePlacement: UmbraQueuePlacement = 'end',
    promptEntries: unknown[] = [],
  ) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !connected) {
      return Promise.reject(new Error('Umbra UI is still connecting to the queue service.'));
    }
    if (prompts.length <= 0 || generations.length !== prompts.length) {
      return Promise.reject(new Error('Umbra UI received an invalid queue batch.'));
    }
    const requestId = createRequestId();
    ownedRequestIdsRef.current.add(requestId);
    const generationKinds = generations.map(readUmbraUiGenerationMediaKind);
    const requestKind = generationKinds[0];
    if (requestKind && generationKinds.every((kind) => kind === requestKind)) {
      ownedRequestKindsRef.current.set(requestId, requestKind);
    }
    ownedRequestPromptsRef.current.set(requestId, [...prompts]);
    if (ownedRequestIdsRef.current.size > 100) {
      const oldest = ownedRequestIdsRef.current.values().next().value;
      if (oldest) {
        ownedRequestIdsRef.current.delete(oldest);
        ownedRequestKindsRef.current.delete(oldest);
        ownedRequestPromptsRef.current.delete(oldest);
      }
    }
    const normalizedStyleNames = prompts.map((_, index) => String(styleNames[index] || `Umbra UI ${index + 1}`).trim());
    const state = {
      sourceFile: '',
      activePrompt: prompts[0],
      prompts,
      joinedPrompt: prompts.join('\n'),
      activeQueueSet: 1,
      activeSetId: 1,
      generation: generations[0],
      generationByPrompt: generations,
      promptSetIds: prompts.map(() => 1),
      promptOutputSubfolders: prompts.map(() => ''),
      promptStyleNames: normalizedStyleNames,
      promptEntries: prompts.map((prompt, index) => promptEntries[index] || { prompt, tokens: [] }),
      promptSeedGroupIds: prompts.map((_, index) => `umbra-ui:${requestId}:${index}`),
      styleSeedMode: 'same',
      modelFamily: routing.modelFamily,
      umbraUiFeature: routing.feature,
      pipeline: {
        feature: routing.feature,
        modelFamily: routing.modelFamily,
        modelSource: String(generations[0]?.modelType || 'checkpoint'),
      },
      queueOrigin: 'umbra_ui',
      queuePlacement,
    };

    return new Promise<string>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pendingQueueAcksRef.current.delete(requestId);
        reject(new Error('Umbra UI queue request timed out.'));
      }, 45_000); // Admission can include two cold catalog reads.
      pendingQueueAcksRef.current.set(requestId, { resolve, reject, timer });
      try {
        ws.send(JSON.stringify({
          type: 'queue_request',
          requestId,
          targetBridgeId: createUmbraUiPipelineTargetId(state.pipeline),
          queueTargetType: 'pipeline',
          mode: 'prompt',
          prompts,
          state,
          queueOrigin: 'umbra_ui',
          queuePlacement,
        }));
      } catch (error) {
        window.clearTimeout(timer);
        pendingQueueAcksRef.current.delete(requestId);
        reject(error instanceof Error ? error : new Error('Failed to submit Umbra UI queue request.'));
      }
    });
  }, [connected]);

  const submitQueueRequest = React.useCallback((
    prompt: string,
    generation: Record<string, unknown>,
    styleName: string,
    routing: {
      feature: UmbraUiPipelineFeature;
      modelFamily: string;
    },
    queuePlacement: UmbraQueuePlacement = 'end',
    promptEntry?: unknown,
  ) => submitQueueBatchRequest(
    [prompt],
    [generation],
    [styleName],
    routing,
    queuePlacement,
    promptEntry ? [promptEntry] : [],
  ), [submitQueueBatchRequest]);

  const prepareImageQueueRequest = React.useCallback((options: UmbraImageQueueOptions) => {
    const prompt = String(options.prompt || '').trim();
    if (!prompt) throw new Error('Enter a prompt before queueing.');
    const installedLoras = loraCatalog.length > 0 ? loraCatalog : videoModelCatalog.loras;
    const enabledLoras = (Array.isArray(options.loras) ? options.loras : [])
      .filter((lora) => lora?.enabled !== false)
      .map((lora) => {
        const name = String(lora.name || '').trim().replace(/\\/g, '/');
        if (!name) throw new Error('Select a file for every enabled LoRA.');
        if (installedLoras.length <= 0) return { ...lora, name };
        const match = matchUmbraUiResourceCatalog(name, installedLoras);
        if (match.status === 'ambiguous') {
          throw new Error(`The selected LoRA basename is ambiguous. Choose an exact relative path: ${match.matches.join(', ')}.`);
        }
        if (match.status === 'missing') throw new Error(`The selected LoRA is not installed: ${name}.`);
        return { ...lora, name: match.match };
      });
    const modelFamily = String(options.modelFamily || '').trim();
    const promptWithLoras = composeUmbraUiPromptWithLoras(prompt, enabledLoras, isUmbraUiModelOnlyLoraFamily(modelFamily));
    const feature: UmbraUiPipelineFeature = options.outputMode === 'ref2img' ? 'ref2img' : options.outputMode === 'img2img' ? 'img2img' : 'txt2img';
    const pipelineMatch = resolveUmbraUiPipeline(workflows, feature, modelFamily, options.modelType);
    if (!pipelineMatch.workflow || !pipelineMatch.pipeline) {
      throw new Error(pipelineMatch.error || 'No compatible image pipeline is available.');
    }
    const selectedWorkflow = pipelineMatch.workflow;
    const capabilities = normalizeUmbraUiPipelineCapabilities(
      pipelineMatch.pipeline.capabilities,
      pipelineMatch.pipeline.modelSources,
    );
    const readiness = normalizeUmbraUiPipelineReadiness(
      pipelineMatch.pipeline.readiness,
      capabilities,
      pipelineMatch.pipeline.modelSources,
    );
    if (readiness.runtime.nodes.status === 'missing') {
      throw new Error(formatMissingUmbraUiNodes(readiness.runtime.nodes.missing));
    }
    if (feature === 'img2img' && capabilities.denoise.support !== 'adjustable') {
      throw new Error(capabilities.denoise.reason || 'This pipeline cannot adjust IMG2IMG denoise.');
    }
    let checkpointName = String(options.checkpointName || '').trim().replace(/\\/g, '/');
    if (!checkpointName) throw new Error('Select a model before queueing.');
    const primaryCatalog = getUmbraModelCatalogValues(modelCatalog, options.modelType);
    if (primaryCatalog.length > 0) {
      const match = matchUmbraUiResourceCatalog(checkpointName, primaryCatalog);
      if (match.status === 'ambiguous') {
        throw new Error(`The selected model basename is ambiguous. Choose an exact relative path: ${match.matches.join(', ')}.`);
      }
      if (match.status === 'missing') {
        throw new Error(`The selected model is not installed: ${checkpointName}.`);
      }
      checkpointName = match.match;
    }
    const workflowResources: Record<string, string> = Object.fromEntries(Object.entries(options.workflowResources || {})
      .map(([id, value]) => [String(id || '').trim(), String(value || '').trim().replace(/\\/g, '/')])
      .filter(([id, value]) => id.length > 0 && value.length > 0));
    for (const resource of selectedWorkflow.resources || []) {
      const selectedValue = String(workflowResources[resource.id] || resource.defaultValue || '').trim().replace(/\\/g, '/');
      if (resource.required && !selectedValue) {
        throw new Error(`Select ${resource.label} before queueing.`);
      }
      if (!selectedValue) continue;
      const resourceCatalog = getUmbraModelCatalogValues(modelCatalog, resource.kind);
      if (resourceCatalog.length <= 0) {
        workflowResources[resource.id] = selectedValue;
        continue;
      }
      const match = matchUmbraUiResourceCatalog(selectedValue, resourceCatalog);
      if (match.status === 'ambiguous') {
        throw new Error(`${resource.label} basename is ambiguous. Choose an exact relative path: ${match.matches.join(', ')}.`);
      }
      if (match.status === 'missing') {
        throw new Error(`${resource.label} is not installed: ${selectedValue}.`);
      }
      workflowResources[resource.id] = match.match;
    }
    const hiresResizeMode = resolveUmbraUiHiresResizeMode(capabilities.hiresFix, options.hiresFix.resizeMode);
    const detailerPipeline = filterUmbraUiDetailerStages(capabilities.detailerStages, options.detailerPipeline);
    const outputUpscaleModel = capabilities.finalModelUpscale.modelSelection
      ? String(options.outputUpscale.modelName || '').trim()
      : typeof capabilities.finalModelUpscale.value === 'string'
        ? capabilities.finalModelUpscale.value
        : String(options.outputUpscale.modelName || '').trim();
    const generation = {
      mediaType: 'image',
      outputOwner: 'umbra_ui',
      outputMode: feature,
      outputFolder: String(options.outputFolder || '').trim().replace(/\\/g, '/'),
      img2img: {
        sourceImagePath: feature === 'img2img' || feature === 'ref2img'
          ? String(options.sourceImagePath || '').trim().replace(/\\/g, '/') : '',
        sourceImageName: feature === 'img2img' || feature === 'ref2img'
          ? String(options.sourceImageName || '').trim().replace(/\\/g, '/') : '',
        denoise: feature === 'ref2img' ? 1 : toFiniteNumber(options.denoise, 0.3, 0.01, 1),
      },
      negativePrompt: String(options.negativePrompt || '').trim(),
      seed: toFiniteInteger(options.seed, 0, 0, Number.MAX_SAFE_INTEGER),
      controlAfterGenerate: options.seedMode,
      seedIncrement: options.seedIncrement,
      steps: toFiniteInteger(options.steps, 35, 1, 10000),
      cfg: toFiniteNumber(options.cfg, 4, 0, 100),
      imagePipeline: options.imagePipeline,
      clipSkip: toFiniteInteger(options.clipSkip, 1, 1, 12),
      samplerName: String(options.samplerName || 'er_sde').trim() || 'er_sde',
      scheduler: String(options.scheduler || 'simple').trim() || 'simple',
      modelFamily,
      modelType: options.modelType,
      checkpointName,
      workflowResources,
      aspectRatio: 'custom',
      swapDimensions: false,
      width: toFiniteInteger(options.width, 896, 64, Number.MAX_SAFE_INTEGER),
      height: toFiniteInteger(options.height, 1152, 64, Number.MAX_SAFE_INTEGER),
      batchSize: toFiniteInteger(options.batchSize, 1, 1, 64),
      loras: enabledLoras.map((lora) => ({
        id: lora.id,
        name: lora.name,
        strengthModel: lora.strengthModel,
        strengthClip: lora.strengthClip,
        enabled: true,
        queueEnabled: true,
        queueSetIds: [1],
      })),
      hiresFix: {
        enabled: capabilities.hiresFix.support === 'adjustable' && !!hiresResizeMode && options.hiresFix.enabled === true,
        upscaler: capabilities.hiresFix.controls.upscaler
          ? String(options.hiresFix.upscaler || 'Latent').trim() || 'Latent'
          : 'Latent',
        resizeMode: hiresResizeMode || 'scale',
        scaleBy: toFiniteNumber(options.hiresFix.scaleBy, 2, 1, 8),
        targetWidth: toFiniteInteger(options.hiresFix.targetWidth, 0, 0, 16384),
        targetHeight: toFiniteInteger(options.hiresFix.targetHeight, 0, 0, 16384),
        steps: capabilities.hiresFix.controls.steps
          ? toFiniteInteger(options.hiresFix.steps, 0, 0, 10000)
          : 0,
        denoise: capabilities.hiresFix.controls.denoise
          ? toFiniteNumber(options.hiresFix.denoise, 0.35, 0, 1)
          : 0.35,
        cfg: capabilities.hiresFix.controls.cfg
          ? toFiniteNumber(options.hiresFix.cfg, 0, 0, 100)
          : 0,
        samplerName: capabilities.hiresFix.controls.sampler
          ? String(options.hiresFix.samplerName || 'use_same').trim() || 'use_same'
          : 'use_same',
        scheduler: capabilities.hiresFix.controls.scheduler
          ? String(options.hiresFix.scheduler || 'use_same').trim() || 'use_same'
          : 'use_same',
      },
      detailerPipeline: detailerPipeline.map((stage) => ({ ...stage })),
      outputUpscale: {
        enabled: capabilities.finalModelUpscale.support === 'adjustable' && options.outputUpscale.enabled === true,
        modelName: outputUpscaleModel || 'RealESRGAN_x4plus.safetensors',
        maxDimension: capabilities.finalModelUpscale.maxDimension
          ? toFiniteInteger(options.outputUpscale.maxDimension, 3840, 512, 16384)
          : 3840,
      },
      tiledVae: {
        enabled: options.tiledVae.enabled === true,
        tileSize: toFiniteInteger(options.tiledVae.tileSize, 512, 128, 2048),
        overlap: toFiniteInteger(options.tiledVae.overlap, 64, 0, 256),
      },
    };
    const promptEntry = {
      prompt: promptWithLoras,
      originalPromptSegments: (options.promptSegments || []).map((segment, order) => ({
        order, slotId: segment.id, slotLabel: segment.label || '', slotType: segment.slotType || '',
        variantId: segment.variantId || '', variantName: segment.variantName || '',
        text: segment.text, moss: segment.moss, preserveRepeatedTerms: true,
      })),
      tokens: (Array.isArray(options.promptSegments) ? options.promptSegments : [])
        .map((segment, order) => ({
          order,
          slotId: String(segment?.id || `umbra-ui-prompt-${order + 1}`).trim(),
          slotLabel: String(segment?.label || `Prompt ${order + 1}`).trim(),
          slotType: String(segment?.slotType || 'umbra_ui_prompt').trim(),
          variantId: String(segment?.variantId || '').trim(),
          variantName: String(segment?.variantName || '').trim(),
          text: String(segment?.text || '').trim(),
          ...(normalizeMossPromptField(segment?.moss) ? { moss: normalizeMossPromptField(segment?.moss) } : {}),
          ...(segment?.preserveRepeatedTerms === true ? { preserveRepeatedTerms: true } : {}),
        }))
        .filter((segment) => segment.text.length > 0 || !!segment.moss?.text.trim()),
    };
    return {
      prompt: promptWithLoras,
      promptEntry,
      generation,
      styleName: String(options.styleName || (feature === 'ref2img' ? 'Umbra UI Reference2IMG' : feature === 'img2img' ? 'Umbra UI IMG2IMG' : 'Umbra UI Image')).trim()
        || (feature === 'ref2img' ? 'Umbra UI Reference2IMG' : feature === 'img2img' ? 'Umbra UI IMG2IMG' : 'Umbra UI Image'),
      modelFamily,
      feature,
    };
  }, [loraCatalog, modelCatalog, videoModelCatalog.loras, workflows]);

  const queueImage = React.useCallback(async (options: UmbraImageQueueOptions) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !connected) {
      throw new Error('Umbra UI is still connecting to the queue service.');
    }
    let preparedOptions = options;
    if (options.outputMode === 'img2img' || options.outputMode === 'ref2img') {
      const sourceImagePath = String(options.sourceImagePath || '').trim();
      const currentSourceImageName = String(options.sourceImageName || '').trim();
      if (!sourceImagePath && !currentSourceImageName) throw new Error(options.outputMode === 'ref2img' ? 'Choose a reference image for Reference2IMG.' : 'Choose a source image for IMG2IMG.');
      const sourceImageName = await ensureUmbraUiQueuedMedia('image', sourceImagePath, currentSourceImageName, options.outputMode === 'ref2img' ? 'Reference2IMG reference' : 'IMG2IMG source');
      preparedOptions = { ...options, sourceImagePath, sourceImageName };
    }
    const prepared = prepareImageQueueRequest(preparedOptions);
    return submitQueueRequest(prepared.prompt, prepared.generation, prepared.styleName, {
      feature: prepared.feature,
      modelFamily: prepared.modelFamily,
    }, preparedOptions.queuePlacement, prepared.promptEntry);
  }, [connected, prepareImageQueueRequest, submitQueueRequest]);

  const queueOfficialVideo = React.useCallback(async (options: UmbraOfficialVideoQueueOptions) => {
    const selection = normalizeOfficialVideoWorkflowSelection({ workflowId: options.workflowId, captureId: options.captureId, bindings: options.bindings ?? [] });
    if (!selection) throw new Error('Capture the pinned official workflow before queueing.');
    const response = await fetch(`/api/video/official-workflows/${selection.workflowId}/captures/${selection.captureId}`, { cache: 'no-store' });
    const summary = await response.json().catch(() => ({}));
    if (!response.ok || !summary.success) throw new Error(String(summary.error || 'The official capture is unavailable. Capture the pinned original again.'));
    const feature: UmbraUiPipelineFeature = summary.videoMode === 'reference_to_video' ? 'ref2vid' : summary.videoMode === 'image_to_video' ? 'img2vid' : 'txt2vid';
    return submitQueueRequest(String(summary.prompt || summary.name), {
      mediaType: 'video', outputOwner: 'umbra_ui', outputMode: feature,
      officialWorkflow: selection, video: { family: summary.videoFamily, mode: summary.videoMode },
    }, '', { feature, modelFamily: String(summary.name) }, options.queuePlacement);
  }, [submitQueueRequest]);

  const queueVideo = React.useCallback(async (options: UmbraVideoQueueOptions) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !connected) {
      throw new Error('Umbra UI is still connecting to the queue service.');
    }
    const settingsResponse = await fetch('/api/settings', { cache: 'no-store' });
    if (!settingsResponse.ok) throw new Error('Video routing policy is unavailable. Refresh the app settings.');
    const settingsPayload = await settingsResponse.json();
    const policyIssue = videoControlsPolicyIssue(options.video, normalizeVideoRoutePolicy(settingsPayload?.settings?.['video.routePolicy'] ?? settingsPayload?.['video.routePolicy']));
    if (policyIssue) throw new Error(policyIssue);
    const requestedExtended = normalizeUmbraLtxExtendedControls(options.video.ltx.extended);
    const extendedEnabled = options.video.family === 'ltx23'
      && requestedExtended.enabled
      && options.video.ltx.omniForge?.enabled !== true
      && options.video.ltx.storyboard?.enabled !== true;
    const prompt = extendedEnabled
      ? String(requestedExtended.clips[0]?.prompt || '').trim()
      : String(options.prompt || '').trim();
    if (!prompt) throw new Error(extendedEnabled
      ? 'Enter a prompt for every LTX Extended clip before queueing.'
      : 'Enter a video prompt before queueing.');
    const video: PowerPrompterVideoControls = {
      ...options.video,
      postprocess: { ...options.video.postprocess },
      wan: { ...options.video.wan },
      minimaxH3: { ...options.video.minimaxH3, guides: normalizeMiniMaxH3Guides(options.video.minimaxH3.guides), director: normalizeMiniMaxH3Director(options.video.minimaxH3.director) },
      ltx25: {
        ...options.video.ltx25,
        keyframes: options.video.ltx25.keyframes.map((keyframe) => ({ ...keyframe })),
      },
      ltx: {
        ...options.video.ltx,
        omniForge: normalizeLtx23OmniForgeControls(options.video.ltx.omniForge),
        keyframes: options.video.ltx.keyframes.map((keyframe) => ({ ...keyframe })),
        storyboard: {
          enabled: !extendedEnabled && options.video.ltx.storyboard?.enabled === true,
          epsilon: options.video.ltx.storyboard?.epsilon ?? 0.001,
          shots: Array.isArray(options.video.ltx.storyboard?.shots)
            ? options.video.ltx.storyboard.shots.map((shot) => ({ ...shot }))
            : [],
        },
        extended: {
          ...requestedExtended,
          enabled: extendedEnabled,
          clips: requestedExtended.clips.map((clip) => ({ ...clip })),
        },
      },
      sourceImagePath: String(options.video.sourceImagePath || '').trim(),
      sourceImageName: String(options.video.sourceImageName || '').trim(),
      middleImagePath: String(options.video.middleImagePath || '').trim(),
      middleImageName: String(options.video.middleImageName || '').trim(),
      lastImagePath: String(options.video.lastImagePath || '').trim(),
      lastImageName: String(options.video.lastImageName || '').trim(),
      sourceVideoPath: String(options.video.sourceVideoPath || '').trim(),
      sourceVideoName: String(options.video.sourceVideoName || '').trim(),
      sourceAudioPath: String(options.video.sourceAudioPath || '').trim(),
      sourceAudioName: String(options.video.sourceAudioName || '').trim(),
    };
    const extendedStartsFromImage = normalizeUmbraVideoQueueSources(video, extendedEnabled);
    const directorEnabled = video.family === 'minimax_h3' && video.minimaxH3.director.enabled;
    const omniForgeEnabled = video.family === 'ltx23' && video.ltx.omniForge.enabled;
    if (omniForgeEnabled) {
      video.ltx.storyboard.enabled = false;
      video.ltx.extended.enabled = false;
      if (video.mode !== 'text_to_video' && video.mode !== 'image_to_video') throw new Error('Use image/text segments in the LTX OmniForge timeline.');
      const controls = video.ltx.omniForge;
      if (video.mode === 'image_to_video' && !controls.retake.enabled
        && (!controls.mainTrackEnabled || !controls.segments.some((segment) => segment.type === 'image'))) {
        throw new Error('Add an image to the LTX OmniForge main timeline before using Image to Video, or select Text to Video.');
      }
      if (controls.mainTrackEnabled && !controls.retake.enabled) for (const segment of controls.segments) {
        if (segment.type !== 'image') continue;
        segment.sourceImageName = await ensureUmbraUiQueuedMedia('image', segment.sourcePath || '', segment.sourceImageName, 'LTX timeline image');
      }
      if (controls.audioTrackEnabled && controls.useCustomAudio && !controls.overrideAudio && !controls.retake.enabled) for (const segment of controls.audioSegments) {
        segment.audioFile = await ensureUmbraUiQueuedMedia('audio', segment.sourcePath || '', segment.audioFile, 'LTX timeline audio');
      }
      if (controls.motionTrackEnabled && controls.useCustomMotion && !controls.retake.enabled) for (const segment of controls.motionSegments) {
        segment.videoFile = await ensureUmbraUiQueuedMedia('video', segment.sourcePath || '', segment.videoFile, 'LTX timeline motion');
      }
      if (controls.retake.enabled && controls.retake.video) {
        controls.retake.video.imageFile = await ensureUmbraUiQueuedMedia('video', controls.retake.video.sourcePath || '', controls.retake.video.imageFile, 'LTX retake video');
      }
      for (const mark of controls.watermarks) if (mark.enabled) {
        mark.imageName = await ensureUmbraUiQueuedMedia('image', mark.sourcePath || '', mark.imageName, 'LTX watermark');
      }
      buildLtx23DirectorInputs(controls, video.fps, video.frames, prompt);
    }
    if (!directorEnabled && !omniForgeEnabled && !hasUmbraVideoSourceDimensions(video)) {
      throw new Error('Umbra could not read the source media dimensions. Reload the source before queueing.');
    }
    const targetDimensions = resolveUmbraVideoTargetDimensions({
      resolutionPreset: video.resolutionPreset,
      sourceWidth: video.mode === 'text_to_video' || directorEnabled || omniForgeEnabled ? 0 : video.sourceWidth,
      sourceHeight: video.mode === 'text_to_video' || directorEnabled || omniForgeEnabled ? 0 : video.sourceHeight,
      fallbackAspect: video.aspectRatio,
    });
    video.width = targetDimensions.targetWidth;
    video.height = targetDimensions.targetHeight;
    if (video.family === 'ltx23' && video.ltx.extended.enabled) {
      const totalDurationSeconds = resolveUmbraLtxExtendedTotalSeconds(video.ltx.extended);
      if (video.ltx.extended.clips.length < 1 || video.ltx.extended.clips.length > UMBRA_LTX_EXTENDED_MAX_CLIPS) {
        throw new Error(`LTX Extended requires between 1 and ${UMBRA_LTX_EXTENDED_MAX_CLIPS} clips.`);
      }
      if (totalDurationSeconds > UMBRA_LTX_EXTENDED_MAX_TOTAL_SECONDS) {
        throw new Error(`LTX Extended sequences cannot exceed ${UMBRA_LTX_EXTENDED_MAX_TOTAL_SECONDS} seconds.`);
      }
      for (const [index, clip] of video.ltx.extended.clips.entries()) {
        clip.prompt = String(clip.prompt || '').trim().replace(/\|/g, ',');
        if (!clip.prompt) throw new Error(`Enter a prompt for LTX Extended clip ${index + 1}.`);
        if (clip.durationSeconds < 1 || clip.durationSeconds > 10) {
          throw new Error(`LTX Extended clip ${index + 1} must be between 1 and 10 seconds.`);
        }
      }
      video.mode = extendedStartsFromImage ? 'image_to_video' : 'text_to_video';
      video.frames = resolveUmbraVideoFramesForDuration(
        video.ltx.extended.clips[0].durationSeconds,
        video.fps,
        8,
      );
      video.ltx.keyframes = [];
    } else if (video.family === 'ltx23' && video.ltx.storyboard.enabled) {
      const timeline = resolveUmbraLtxStoryboardTimeline(video.ltx.storyboard, video.fps, video.frames);
      video.frames = timeline.frames;
    }
    const modelFamily = video.family === 'wan22'
      ? 'Wan 2.2'
      : video.family === 'ltx23'
        ? omniForgeEnabled ? 'LTX-2.3 OmniForge' : 'LTX-2.3'
        : video.family === 'ltx25' ? 'LTX-2.5' : directorEnabled ? 'MiniMax H3 Director' : 'MiniMax H3';
    const feature: UmbraUiPipelineFeature = video.mode === 'video_to_video'
      ? 'vid2vid'
      : video.mode === 'reference_to_video' ? 'ref2vid'
      : video.mode === 'image_to_video' ? 'img2vid' : 'txt2vid';
    const modelSource = omniForgeEnabled ? video.ltx.omniForge.modelSource === 'gguf' ? 'gguf' : 'unet' : video.family === 'ltx23' ? 'checkpoint' : 'unet';
    const pipelineMatch = resolveUmbraUiPipeline(workflows, feature, modelFamily, modelSource);
    if (!pipelineMatch.workflow) throw new Error(pipelineMatch.error || 'No compatible video pipeline is available.');

    if (directorEnabled) {
      const issue = miniMaxH3DirectorIssue(video.minimaxH3.director, video.mode, video.frameGuideMode);
      if (issue) throw new Error(issue);
      for (const item of selectedMiniMaxH3DirectorItems(video.minimaxH3.director, video.mode, video.frameGuideMode)) {
        item.sourceName = await ensureUmbraUiQueuedMedia(item.kind, item.sourcePath, item.sourceName, `Director ${item.kind}`);
        if (!item.sourceName) throw new Error('ComfyUI did not stage a Director media slot.');
      }
    } else if (!omniForgeEnabled && (video.mode === 'image_to_video' || video.mode === 'reference_to_video')) {
      if (!video.sourceImagePath && !video.sourceImageName) throw new Error('Choose a source image for image-to-video.');
      const stageFrame = async (label: string, path: string, name: string): Promise<string> => {
        if (!path && !name) throw new Error(`Choose a ${label.toLowerCase()} image.`);
        return ensureUmbraUiQueuedMedia('image', path, name, `${label.toLowerCase()} image`);
      };
      video.sourceImageName = await stageFrame(video.mode === 'reference_to_video' ? 'reference image 1' : 'first frame', video.sourceImagePath, video.sourceImageName);
      if (!video.sourceImageName) throw new Error('ComfyUI did not return a staged source image name.');
      if (video.mode === 'reference_to_video') {
        if (video.middleImagePath || video.middleImageName) {
          video.middleImageName = await stageFrame('reference image 2', video.middleImagePath, video.middleImageName);
        }
        if (video.lastImagePath || video.lastImageName) {
          video.lastImageName = await stageFrame('reference image 3', video.lastImagePath, video.lastImageName);
        }
      } else if (video.frameGuideMode === 'first_middle_last') {
        video.middleImageName = await stageFrame('middle frame', video.middleImagePath, video.middleImageName);
      }
      if (video.mode === 'image_to_video'
        && (video.frameGuideMode === 'first_last' || video.frameGuideMode === 'first_middle_last')) {
        video.lastImageName = await stageFrame('last frame', video.lastImagePath, video.lastImageName);
      }
    }

    if (video.family === 'minimax_h3') {
      for (const guide of video.minimaxH3.guides) {
        if (guide.sourceName || guide.sourcePath) {
          guide.sourceName = await ensureUmbraUiQueuedMedia(
            guide.kind, guide.sourcePath, guide.sourceName, `timed guide at frame ${guide.frameIndex}`,
          );
        }
      }
    }

    if (video.family === 'ltx23' && !omniForgeEnabled && !video.ltx.extended.enabled && video.ltx.keyframes.length > 0) {
      for (const keyframe of video.ltx.keyframes) {
        keyframe.sourceImagePath = String(keyframe.sourceImagePath || '').trim();
        keyframe.sourceImageName = String(keyframe.sourceImageName || '').trim();
        if (!keyframe.sourceImagePath && !keyframe.sourceImageName) continue;
        keyframe.sourceImageName = await ensureUmbraUiQueuedMedia(
          'image', keyframe.sourceImagePath, keyframe.sourceImageName, `LTX guide at frame ${keyframe.frameIndex}`,
        );
      }
    }
    if (video.family === 'ltx25' && video.ltx25.keyframes.length > 0) {
      for (const keyframe of video.ltx25.keyframes) {
        keyframe.sourceImagePath = String(keyframe.sourceImagePath || '').trim();
        keyframe.sourceImageName = String(keyframe.sourceImageName || '').trim();
        if (!keyframe.sourceImagePath && !keyframe.sourceImageName) continue;
        keyframe.sourceImageName = await ensureUmbraUiQueuedMedia(
          'image', keyframe.sourceImagePath, keyframe.sourceImageName, `LTX-2.5 guide at frame ${keyframe.frameIndex}`,
        );
      }
    }

    if (video.family === 'ltx23' && !video.ltx.extended.enabled && video.ltx.storyboard.enabled) {
      if (!videoModelCatalog.umbraDirectorAvailable) {
        throw new Error('Umbra Director is not installed in the managed ComfyUI runtime.');
      }
      if (video.ltx.storyboard.shots.length < 2) {
        throw new Error('Add at least two storyboard shots before queueing.');
      }
      for (const [index, shot] of video.ltx.storyboard.shots.entries()) {
        shot.prompt = String(shot.prompt || '').trim().replace(/\|/g, ',');
        shot.sourceImagePath = String(shot.sourceImagePath || '').trim();
        shot.sourceImageName = String(shot.sourceImageName || '').trim();
        if (!shot.prompt) throw new Error(`Enter a prompt for storyboard shot ${index + 1}.`);
        if (!shot.sourceImagePath && !shot.sourceImageName) continue;
        shot.sourceImageName = await ensureUmbraUiQueuedMedia(
          'image', shot.sourceImagePath, shot.sourceImageName, `guide image for storyboard shot ${index + 1}`,
        );
      }
    }

    const stageMedia = async (kind: 'video' | 'audio', path: string, name: string): Promise<string> => {
      if (!path && !name) return '';
      return ensureUmbraUiQueuedMedia(kind, path, name, `source ${kind}`);
    };
    if (video.mode === 'video_to_video') {
      if (!video.sourceVideoPath && !video.sourceVideoName) throw new Error('Choose a source video for VID2VID.');
      video.sourceVideoName = await stageMedia('video', video.sourceVideoPath, video.sourceVideoName);
      if (!video.sourceVideoName) throw new Error('ComfyUI did not return a staged source video name.');
    }
    if (!omniForgeEnabled) video.sourceAudioName = await stageMedia('audio', video.sourceAudioPath, video.sourceAudioName);

    if (video.family === 'wan22') {
      const required = [
        ['high noise model', video.wan.highModel],
        ['low noise model', video.wan.lowModel],
        ['high noise LoRA', video.wan.highLora],
        ['low noise LoRA', video.wan.lowLora],
        ['text encoder', video.wan.textEncoder],
        ['VAE', video.wan.vae],
        ...(video.mode === 'image_to_video' ? [['vision encoder', video.wan.clipVision]] : []),
      ];
      const missing = required.find(([, value]) => !String(value || '').trim());
      if (missing) throw new Error(`Select a Wan ${missing[0]} before queueing.`);
    } else if (video.family === 'minimax_h3') {
      const required = [
        ['diffusion model', video.minimaxH3.model],
        ['text encoder', video.minimaxH3.textEncoder],
        ['video VAE', video.minimaxH3.videoVae],
        ['audio VAE', video.minimaxH3.audioVae],
      ];
      const missing = required.find(([, value]) => !String(value || '').trim());
      if (missing) throw new Error(`Select a MiniMax H3 ${missing[0]} before queueing.`);
    } else if (video.family === 'ltx25') {
      const required = [
        ['diffusion model', video.ltx25.model],
        ['Gemma 4 text encoder', video.ltx25.textEncoder],
        ['video VAE', video.ltx25.videoVae],
        ...(video.ltx25.twoStage ? [['latent upscaler', video.ltx25.latentUpscaleModel]] : []),
        ...(video.ltx25.audioEnabled
          && !video.sourceAudioName
          && !(video.mode === 'video_to_video' && video.preserveSourceAudio)
          ? [['audio VAE', video.ltx25.audioVae]]
          : []),
        ...(video.ltx25.promptEnhance ? [['prompt enhancer', video.ltx25.promptEnhanceModel]] : []),
      ];
      const missing = required.find(([, value]) => !String(value || '').trim());
      if (missing) throw new Error(`Select an LTX-2.5 ${missing[0]} before queueing.`);
    } else if (omniForgeEnabled) {
      const controls = video.ltx.omniForge;
      const required = [controls.modelName, controls.textEncoder, controls.connector, controls.videoVae, controls.audioVae,
        ...(controls.passCount > 1 ? [controls.latentUpscaleModel] : [])];
      if (required.some((name) => !name.trim())) throw new Error('Select the LTX OmniForge transformer, encoders, VAEs and active pass upscaler.');
    } else {
      const required = [
        ['checkpoint', video.ltx.checkpoint],
        ['text encoder', video.ltx.textEncoder],
        ['distilled model LoRA', video.ltx.distilledLora],
        ['prompt LoRA', video.ltx.promptLora],
        ...(video.ltx.twoStage ? [['latent upscaler', video.ltx.latentUpscaleModel]] : []),
        ...(video.ltx.audioEnabled
          && !video.sourceAudioName
          && !(video.mode === 'video_to_video' && video.preserveSourceAudio)
          ? [['audio VAE', video.ltx.audioVae]]
          : []),
      ];
      const missing = required.find(([, value]) => !String(value || '').trim());
      if (missing) throw new Error(`Select an LTX-2.3 ${missing[0]} before queueing.`);
    }

    if (!omniForgeEnabled && video.postprocess.interpolationEnabled && !video.postprocess.interpolationModel) {
      throw new Error('Select a frame interpolation model before queueing.');
    }
    if (!omniForgeEnabled && video.postprocess.upscaleMode === 'model' && !video.postprocess.upscaleModel) {
      throw new Error('Select a video upscale model before queueing.');
    }
    if (!omniForgeEnabled && video.postprocess.rtxVsrEnabled && !videoModelCatalog.rtxAvailable) {
      throw new Error('NVIDIA RTX Video Super Resolution is not installed in the managed ComfyUI runtime.');
    }

    const generation = {
      mediaType: 'video',
      outputOwner: 'umbra_ui',
      outputFolder: String(options.outputFolder || '').trim().replace(/\\/g, '/'),
      outputMode: video.mode === 'video_to_video'
        ? 'vid2vid'
        : video.mode === 'reference_to_video' ? 'ref2vid'
        : video.mode === 'image_to_video' ? 'img2vid' : 'txt2vid',
      negativePrompt: resolveUmbraVideoQueueNegativePrompt(video, options.negativePrompt),
      seed: toFiniteInteger(video.seed, 0, 0, Number.MAX_SAFE_INTEGER),
      controlAfterGenerate: video.seedMode,
      seedIncrement: video.seedIncrement,
      steps: omniForgeEnabled ? video.ltx.omniForge.passes[0].steps : video.family === 'wan22' ? video.wan.steps : video.family === 'minimax_h3' ? video.minimaxH3.steps : 8,
      cfg: omniForgeEnabled ? video.ltx.omniForge.passes[0].cfg : video.family === 'wan22'
        ? video.wan.cfg
        : video.family === 'ltx25' ? video.ltx25.baseCfg : video.ltx.baseCfg,
      samplerName: omniForgeEnabled ? video.ltx.omniForge.passes[0].sampler : video.family === 'wan22'
        ? video.wan.highSamplerName
        : video.family === 'minimax_h3'
          ? video.minimaxH3.samplerName
          : video.family === 'ltx25' ? video.ltx25.baseSamplerName : video.ltx.baseSamplerName,
      scheduler: omniForgeEnabled ? video.ltx.omniForge.passes[0].scheduler : video.family === 'wan22' ? video.wan.highScheduler : video.family === 'minimax_h3' ? video.minimaxH3.scheduler : 'normal',
      modelType: modelSource,
      checkpointName: omniForgeEnabled ? video.ltx.omniForge.modelName : video.family === 'wan22'
        ? video.wan.highModel
        : video.family === 'minimax_h3'
          ? video.minimaxH3.model
          : video.family === 'ltx25' ? video.ltx25.model : video.ltx.checkpoint,
      aspectRatio: 'custom',
      swapDimensions: false,
      width: video.width,
      height: video.height,
      batchSize: 1,
      loras: [],
      video,
    };
    let requestId = '';
    if (video.family === 'ltx23' && video.ltx.extended.enabled) {
      const clips = video.ltx.extended.clips;
      const totalDurationSeconds = resolveUmbraLtxExtendedTotalSeconds(video.ltx.extended);
      const sessionId = `ltx-extended-${createRequestId()}`;
      const prompts = clips.map((clip) => clip.prompt);
      const generations = clips.map((clip, clipIndex) => {
        const sequence: UmbraLtxExtendedSequenceMetadata = {
          kind: 'ltx_extended',
          sessionId,
          clipId: clip.id,
          clipIndex,
          clipCount: clips.length,
          clipDurationSeconds: clip.durationSeconds,
          totalDurationSeconds,
          finalClip: clipIndex === clips.length - 1,
        };
        const startsFromImage = clipIndex === 0 && extendedStartsFromImage;
        return {
          ...generation,
          outputMode: startsFromImage ? 'img2vid' : 'txt2vid',
          videoSequence: sequence,
          video: {
            ...video,
            mode: startsFromImage ? 'image_to_video' as const : 'text_to_video' as const,
            sourceImagePath: startsFromImage ? video.sourceImagePath : '',
            sourceImageName: startsFromImage ? video.sourceImageName : '',
            sourceWidth: startsFromImage ? video.sourceWidth : 0,
            sourceHeight: startsFromImage ? video.sourceHeight : 0,
            frames: resolveUmbraVideoFramesForDuration(clip.durationSeconds, video.fps, 8),
            ltx: {
              ...video.ltx,
              keyframes: [],
              storyboard: {
                ...video.ltx.storyboard,
                enabled: false,
                shots: video.ltx.storyboard.shots.map((shot) => ({ ...shot })),
              },
              extended: {
                ...video.ltx.extended,
                clips: clips.map((entry) => ({ ...entry })),
              },
            },
          },
        };
      });
      requestId = await submitQueueBatchRequest(
        prompts,
        generations,
        clips.map((_, index) => `Umbra UI LTX Extended ${index + 1}/${clips.length}`),
        { feature: extendedStartsFromImage ? 'img2vid' : 'txt2vid', modelFamily },
        options.queuePlacement,
      );
    } else {
      requestId = await submitQueueRequest(
        prompt,
        generation,
        video.family === 'wan22'
          ? 'Umbra UI Wan 2.2 Video'
          : video.family === 'ltx23'
            ? 'Umbra UI LTX-2.3 Video'
            : video.family === 'ltx25' ? 'Umbra UI LTX-2.5 Video' : 'Umbra UI MiniMax H3 Video',
        { feature, modelFamily },
        options.queuePlacement,
      );
    }
    await refreshVideoJobs();
    return requestId;
  }, [
    connected,
    refreshVideoJobs,
    submitQueueBatchRequest,
    submitQueueRequest,
    videoModelCatalog.umbraDirectorAvailable,
    videoModelCatalog.rtxAvailable,
    workflows,
  ]);

  return {
    connected,
    workflows,
    modelCatalog,
    videoModelCatalog,
    refreshModelCatalog: () => {
      modelInfoCacheRef.current.clear();
      setModelCatalogRevision((revision) => revision + 1);
      setPipelineCatalogRevision((revision) => revision + 1);
    },
    loraCatalog: loraCatalog.length > 0 ? loraCatalog : videoModelCatalog.loras,
    loraCatalogLoading,
    refreshLoraCatalog,
    requestLoraInfo,
    requestModelInfo,
    inheritedGeneration,
    queueSummary,
    queueActivities,
    imageRequestStates: queueSnapshot?.requests || [],
    queueErrors: Object.fromEntries((queueSnapshot?.requests || []).map(request => [request.requestId, request.prompts.map(prompt => prompt.error).filter(Boolean).join('\n')])),
    videoJobs,
    videoJobsLoading,
    videoJobsError,
    refreshVideoJobs,
    clearVideoJobs,
    generationPreview,
    imagePreviewPrompt: imageHistory.queue.target,
    displayedImage: imageHistory.displayed,
    recentSavedImages: imageHistory.recent,
    latestSavedImage: imageHistory.recent[0] ?? null,
    skipActiveUmbraJob,
    stopAllUmbraJobs,
    cancelOwnedImage,
    queueImage,
    queueOfficialVideo,
    queueVideo,
  };
}
