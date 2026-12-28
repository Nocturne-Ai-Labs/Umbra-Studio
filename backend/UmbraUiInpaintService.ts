import type { MossPromptField } from '../shared/umbra-ui/mossPromptFields';
import { stampGeneratedImageMetadata } from './GeneratedImageMetadata';
import { applyImagePipelineSettings, type ImagePipelineSettings } from '../shared/umbra-ui/imagePipelineSettings';
import { applyMossSamplingSettings, assertMossSamplingAvailable } from '../shared/umbra-ui/mossSampling';
import { applyMossPromptEnhancer, assertMossPromptEnhancerAvailable } from '../shared/umbra-ui/mossPromptEnhancer';
import { applyFlux3References, flux3LayoutElements, removeFlux3BlankReference } from '../shared/umbra-ui/flux3Edit';
import { compileMossLayoutPrompt } from '../shared/umbra-ui/mossLayout';
import type { CanvasReplacementHooks } from './CanvasPublication';
import { sep } from 'node:path';
import { cloneJob, InpaintLedger } from './native/InpaintLedger';
import { waitForServiceHistory, type InpaintHistoryLabel } from './native/ServiceHistory';
import { timeOrder } from './native/TimeOrder';
import { foldServiceJob, jobPromptId } from './native/JobState';
import { inpaintCatalog, settleInpaint } from './native/InpaintLifecycle';
import {
  advanceInpaint, beginInpaintLaunch, claimInpaintItems, inpaintBatch, inpaintPreview, inpaintRoute, publishInpaint, type InpaintDisplay,
} from './native/InpaintRuntime';
import { bindClassicInpaint, bindInpaintEdit, finishInpaintGraph } from './native/InpaintGraph';
import { batchInpaintPlans, directInpaintOutputs, inpaintRequest, inpaintWorkflow, labelCanvasOutputs } from './native/InpaintSubmit';
import { appendUmbraUiControlPreprocessorGraph, buildClassicNodes, buildNativeNodes } from './native/InpaintBuild';
import { cancelComfyJobById } from './UmbraQueueJobControl';
import { recordGeneratedMediaOutputs } from './GeneratedMediaActivity';
import { fetchComfyOutput } from './ComfyOutputTransfer';
import {
  type UmbraUiInpaintAdapter,
  type UmbraUiInpaintControlAdapterType,
  type UmbraUiInpaintControlMode,
  type UmbraUiInpaintReferenceMethod,
  type UmbraUiIpAdapterCombineEmbeds,
  type UmbraUiIpAdapterEmbedsScaling,
  type UmbraUiIpAdapterWeightType,
  type UmbraUiPipelineModelSource,
} from '../shared/umbra-ui/pipelineTypes';
import {
  inpaintMetadataPaths, prepareInpaintTool, retireInpaintInputs, stageInpaintInputs,
  type InpaintTicket, type InpaintTool, type InpaintUpload,
} from './native/InpaintTools';
import { resolveUmbraUiInpaintBaseSeed } from './UmbraUiInpaintSeed';
import { planInpaintSubmission } from './native/InpaintPreflight';
import { previewAction, previewDataUrl, previewPayload } from './native/Preview';
import { generationRules } from './native/GenerationRules';
import {
  inpaintPhase, stageInpaintJob, inpaintMetadataTemplate, bindInpaintSample,
} from './native/InpaintJob';

// Omit unset intervals so service-history owns the provider defaults.
function historyInterval(value?: number) {
  const interval = Number(value);
  return interval ? Math.max(1, Math.round(interval)) : undefined;
}

function buildComfyWebSocketUrl(baseUrl: string, clientId: string): string {
  const url = new URL(String(baseUrl || '').trim());
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = `${url.pathname.replace(/\/$/, '')}/ws`;
  url.search = new URLSearchParams({ clientId }).toString();
  return url.toString();
}

export function toComfyNodeInputChoice(value: unknown): string {
  return String(value || '').trim().replace(/[\\/]+/g, sep);
}

export type UmbraUiInpaintItemStatus = 'staging' | 'queued' | 'running' | 'completed' | 'failed' | 'canceled';
export type UmbraUiInpaintJobStatus = 'staging' | 'queued' | 'running' | 'completed' | 'partial' | 'failed' | 'canceled';
export type UmbraUiInpaintFillMode = 'neutral' | 'telea' | 'navier-stokes' | 'color' | 'tile' | 'lama';

export interface UmbraUiInpaintSource {
  name: string;
  read: () => Promise<ArrayBuffer | Uint8Array>;
}

export interface UmbraUiInpaintControlLayer extends UmbraUiControlPreprocessorSettings {
  id: string;
  name: string;
  image: UmbraUiInpaintSource;
  adapterType: UmbraUiInpaintControlAdapterType;
  controlMode: UmbraUiInpaintControlMode;
  modelName: string;
  weight: number;
  beginStepPercent: number;
  endStepPercent: number;
}

export interface UmbraUiControlPreprocessorSettings {
  controlType: 'raw' | 'canny' | 'depth' | 'pose' | 'lineart' | 'lineart_anime' | 'softedge' | 'scribble' | 'face_mesh' | 'mlsd' | 'normal_map' | 'pidi' | 'content_shuffle';
  processorResolution: number;
  lowThreshold: number;
  highThreshold: number;
  detectBody: boolean;
  detectFace: boolean;
  detectHands: boolean;
  maxFaces: number;
  minimumConfidence: number;
  scoreThreshold: number;
  distanceThreshold: number;
  normalStrength: number;
  backgroundThreshold: number;
  safeMode: boolean;
  processorSeed: number;
}

export interface UmbraUiControlPreprocessResult {
  bytes: Uint8Array;
  contentType: string;
  output: UmbraUiInpaintOutput;
}

export interface UmbraUiLayerUpscaleSettings {
  modelName: string;
  maxDimension: number;
}

export type UmbraUiLayerUpscaleResult = UmbraUiControlPreprocessResult;

export interface UmbraUiBackgroundRemovalSettings {
  model?: string;
}

export type UmbraUiBackgroundRemovalResult = UmbraUiControlPreprocessResult;

export interface UmbraUiInpaintReferenceLayer {
  id: string;
  name: string;
  image: UmbraUiInpaintSource;
  mask?: UmbraUiInpaintSource;
  method: UmbraUiInpaintReferenceMethod;
  modelName: string;
  visionModelName: string;
  crop: 'center' | 'none';
  strengthType: 'multiply' | 'attn_bias';
  weight: number;
  beginStepPercent: number;
  endStepPercent: number;
  ipAdapterWeightType: UmbraUiIpAdapterWeightType;
  ipAdapterCombineEmbeds: UmbraUiIpAdapterCombineEmbeds;
  ipAdapterEmbedsScaling: UmbraUiIpAdapterEmbedsScaling;
}

export interface UmbraUiInpaintSettings {
  layoutRegions?: import('../shared/umbra-ui/flux3Edit').Flux3LayoutRegion[];
  outputFolder?: string;
  workflowId: string;
  canvasProjectId: string;
  sourceFreeGeneration?: boolean;
  mossLayout?: boolean;
  operationMode: 'inpaint' | 'outpaint';
  generationRegionX: number;
  generationRegionY: number;
  generationRegionWidth: number;
  generationRegionHeight: number;
  submissionRegionX: number;
  submissionRegionY: number;
  submissionRegionWidth: number;
  submissionRegionHeight: number;
  modelFamily: string;
  modelSource: UmbraUiPipelineModelSource;
  inpaintAdapter: UmbraUiInpaintAdapter;
  adapterModelName: string;
  prompt: string;
  promptSegments?: UmbraUiInpaintPromptSegment[];
  negativePrompt: string;
  loras?: UmbraUiInpaintLora[];
  imagePipeline?: ImagePipelineSettings;
  workflowResources?: Record<string, string>;
  checkpointName: string;
  clipSkip: number;
  seed: number;
  seedMode: 'fixed' | 'increment' | 'decrement' | 'randomize';
  seedIncrement: 1 | 100 | 1000;
  steps: number;
  cfg: number;
  samplerName: string;
  scheduler: string;
  denoise: number;
  samples: number;
  width: number;
  height: number;
  maskGrow: number;
  maskFeather: number;
  canvasMaskGrow: number;
  canvasMaskFeather: number;
  contextPadding: number;
  processingScaleMode: 'none' | 'auto' | 'manual';
  processingWidth: number;
  processingHeight: number;
  coherenceMode: 'none' | 'gaussian' | 'box' | 'staged';
  coherenceEdgeSize: number;
  coherenceMinimumDenoise: number;
  fillMode: UmbraUiInpaintFillMode;
  infillColor: string;
  infillTileSize: number;
  inpaintModelName: string;
  seamlessX: boolean;
  seamlessY: boolean;
  outputOnlyMaskedRegions: boolean;
  semanticCutout?: boolean;
  colorMatch: number;
  differentialStrength: number;
  softInpaintEnabled: boolean;
  softInpaintPreservation: number;
  softInpaintTransitionContrast: number;
  softInpaintMaskInfluence: number;
  tiledVae?: {
    enabled: boolean;
    tileSize: number;
    overlap: number;
  };
  hiresFix?: {
    enabled: boolean;
    upscaler: string;
    resizeMode: 'scale' | 'dimensions';
    scaleBy: number;
    targetWidth: number;
    targetHeight: number;
    steps: number;
    denoise: number;
    cfg: number;
    samplerName: string;
    scheduler: string;
  };
  detailerPipeline?: Array<Record<string, unknown>>;
  controlLayers: UmbraUiInpaintControlLayer[];
  referenceLayers: UmbraUiInpaintReferenceLayer[];
}

export interface UmbraUiInpaintPromptSegment {
  id: string;
  text: string;
  label: string;
  slotType: string;
  variantId: string;
  variantName: string;
  preserveRepeatedTerms?: true;
  moss?: MossPromptField;
}

export interface UmbraUiInpaintLora {
  id: string;
  name: string;
  enabled: boolean;
  strengthModel: number;
  strengthClip: number;
}

interface UploadedControlLayer extends Omit<UmbraUiInpaintControlLayer, 'image'> {
  imageInputName: string;
}

interface UploadedReferenceLayer extends Omit<UmbraUiInpaintReferenceLayer, 'image' | 'mask'> {
  imageInputName: string;
  maskInputName?: string;
}

export interface UmbraUiInpaintOutput {
  filename: string;
  subfolder: string;
  type: string;
  fullpath: string;
}

export interface UmbraUiInpaintJobItem {
  id: string;
  ppuid?: string;
  seed: number;
  status: UmbraUiInpaintItemStatus;
  promptId: string;
  outputs: UmbraUiInpaintOutput[];
  error: string;
}

export interface UmbraUiInpaintJob {
  id: string;
  status: UmbraUiInpaintJobStatus;
  cancelRequested?: boolean;
  cancelError?: string;
  sourceName: string;
  workflowId: string;
  prompt: string;
  width: number;
  height: number;
  total: number;
  completed: number;
  failed: number;
  createdAt: number;
  updatedAt: number;
  items: UmbraUiInpaintJobItem[];
}

export class UmbraUiInpaintCancellationError extends Error {
  constructor(message: string, readonly job: UmbraUiInpaintJob) {
    super(message);
    this.name = 'UmbraUiInpaintCancellationError';
  }
}

export interface UmbraUiInpaintPreview {
  jobId: string;
  itemId: string;
  promptId: string;
  imageDataUrl: string;
  step: number;
  maxStep: number;
  updatedAt: number;
}

export interface UmbraUiInpaintPreviewEvent extends UmbraUiInpaintPreview {
  active: boolean;
}

interface UmbraUiInpaintBaseWorkflow {
  promptGraph: Record<string, any>;
}

interface UmbraUiInpaintServiceOptions {
  getComfyBaseUrl: () => string;
  getComfyInputRoot?: () => string;
  getComfyOutputRoot?: () => string;
  jobStatePath?: string;
  historyPollIntervalMs?: number;
  queueCheckIntervalMs?: number;
  orphanedPromptGraceMs?: number;
  onPreview?: (preview: UmbraUiInpaintPreviewEvent) => void;
  atomicReplacementHooks?: CanvasReplacementHooks;
  buildBaseWorkflow: (settings: UmbraUiInpaintSettings, seed: number) => Promise<UmbraUiInpaintBaseWorkflow>;
}

function createId(prefix: string): string {
  try {
    return `${prefix}-${crypto.randomUUID()}`;
  } catch {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

function readPromptId(payload: any): string {
  return jobPromptId(payload?.prompt_id ?? payload?.promptId ?? payload?.id);
}

export { appendUmbraUiControlPreprocessorGraph };

async function readImage(source: UmbraUiInpaintSource) {
  const bytes = await source.read();
  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
}

function randomSeed(): number {
  const bytes = new Uint32Array(2);
  crypto.getRandomValues(bytes);
  return Number(((BigInt(bytes[0]) << 21n) ^ BigInt(bytes[1])) % BigInt(Number.MAX_SAFE_INTEGER));
}

type InpaintCatalogSnapshot = {
  baseUrl: string;
  fetchedAt: number;
  values: Set<string>;
  descriptor(node: string, field: string): unknown;
  requiredInputs(node: string): string[];
};

type InpaintPreviewConnection = { socket: WebSocket; prompt: string; finish(): void };

export class UmbraUiInpaintService {
  private readonly jobs = new Map<string, UmbraUiInpaintJob>();
  private jobOrder?: { ordered: UmbraUiInpaintJob[]; visible: number };
  private readonly getComfyBaseUrl: () => string;
  private readonly getComfyInputRoot?: () => string;
  private readonly getComfyOutputRoot?: () => string;
  private readonly buildBaseWorkflow: UmbraUiInpaintServiceOptions['buildBaseWorkflow'];
  private readonly ledger?: InpaintLedger;
  private readonly tickets = new Map<string, InpaintTicket>();
  private readonly historyTiming: { pollMs?: number; queueMs?: number; graceMs?: number };
  private readonly onPreview?: UmbraUiInpaintServiceOptions['onPreview'];
  private readonly loading: Promise<void>;
  private nodeTypesCache?: InpaintCatalogSnapshot;
  private nodeTypesLoading?: { baseUrl: string; request: Promise<InpaintCatalogSnapshot> };
  private readonly outputMetadata = new WeakMap<UmbraUiInpaintJobItem, Record<string, unknown>>();
  private readonly previews = new Map<string, InpaintDisplay>();
  private previewSerial = 0;
  private readonly previewSockets = new Map<UmbraUiInpaintJobItem, InpaintPreviewConnection>();
  private readonly targetedCancellations = new Map<string, Promise<boolean>>();
  private readonly observedItems = new WeakSet<UmbraUiInpaintJobItem>();

  constructor(options: UmbraUiInpaintServiceOptions) {
    this.getComfyBaseUrl = options.getComfyBaseUrl;
    this.getComfyInputRoot = options.getComfyInputRoot;
    this.getComfyOutputRoot = options.getComfyOutputRoot;
    this.buildBaseWorkflow = options.buildBaseWorkflow;
    const jobStatePath = String(options.jobStatePath || '').trim();
    if (jobStatePath) this.ledger = new InpaintLedger(jobStatePath, this.tickets, options.atomicReplacementHooks);
    this.historyTiming = {
      pollMs: historyInterval(options.historyPollIntervalMs), queueMs: historyInterval(options.queueCheckIntervalMs),
      graceMs: historyInterval(options.orphanedPromptGraceMs),
    };
    this.onPreview = options.onPreview;
    this.loading = this.loadLedger();
    void this.loading.catch((error) => console.warn('[Inpaint] Could not load the job ledger:', error));
  }

  ready(): Promise<void> {
    return this.loading;
  }

  private async loadLedger(): Promise<void> {
    if (!this.ledger) return;
    const hydration = this.hydrateJobs(await this.ledger.load());
    if (hydration.changed.length) this.persistJobs(hydration.changed);
    if (hydration.resumable.length > 0) {
      queueMicrotask(() => {
        for (const [job, items] of hydration.resumable) {
          void this.monitor(job, items).finally(() => this.cleanupStagedInputs(job.id, job));
          if (job.cancelRequested) void this.cancel(job.id).catch(() => undefined);
        }
      });
    }
  }

  getJob(jobId: string): UmbraUiInpaintJob | null {
    this.prune();
    const job = this.jobs.get(String(jobId || '').trim());
    return job ? cloneJob(job) : null;
  }

  getPreview(jobId: string): UmbraUiInpaintPreview | null {
    const key = String(jobId || '').trim();
    const display = this.previews.get(key);
    return display && this.jobs.get(key) === display.job && display.job.items.includes(display.item)
      && (!display.item.promptId || !display.preview.promptId || display.item.promptId === display.preview.promptId)
      ? { ...display.preview } : null;
  }

  private stopPreviewMonitor(job: UmbraUiInpaintJob, item?: UmbraUiInpaintJobItem): void {
    for (const row of item ? [item] : job.items) {
      const monitor = this.previewSockets.get(row);
      if (!monitor) continue;
      this.previewSockets.delete(row);
      monitor.finish();
      try { monitor.socket.close(); } catch { /* The monitor is already gone. */ }
    }
    const display = this.previews.get(job.id);
    if (display?.job === job && (!item || display.item === item)) {
      this.previews.delete(job.id);
      if (this.jobs.get(job.id) === job) this.onPreview?.({ ...display.preview, active: false });
    }
  }

  private async startPreviewMonitor(job: UmbraUiInpaintJob, item: UmbraUiInpaintJobItem,
    clientId: string): Promise<InpaintPreviewConnection | undefined> {
    this.stopPreviewMonitor(job, item);
    let socket: WebSocket;
    try {
      socket = new WebSocket(buildComfyWebSocketUrl(this.getComfyBaseUrl(), clientId));
      socket.binaryType = 'arraybuffer';
    } catch {
      return;
    }
    const monitor = { socket, prompt: item.promptId, finish: () => {} };
    const publish = (display: InpaintDisplay) => {
      this.previews.set(job.id, display);
      this.onPreview?.({ ...display.preview, active: true });
    };
    const frame = (serial: number, prompt: string, source: string, image: boolean) =>
      inpaintPreview(this.jobs.get(job.id), job, item, this.previewSockets.get(item)?.socket !== socket,
        prompt, source, image, serial, this.previews.get(job.id));
    socket.onmessage = (event) => {
      void (async () => {
        const prompt = monitor.prompt;
        if (typeof event.data === 'string') {
          const message = JSON.parse(event.data);
          const type = String(message?.type || message?.event || '').trim();
          if (previewAction(type, false) !== 2) return;
          const data = message?.data && typeof message.data === 'object' ? message.data : message;
          const source = String(data?.prompt_id ?? data?.promptId ?? '').trim();
          const display = frame(++this.previewSerial, prompt, source, false);
          if (!display) return;
          display.preview.step = generationRules().previewStep(Number(data?.value ?? data?.step ?? 0));
          display.preview.maxStep = generationRules().previewStep(Number(data?.max ?? data?.maxStep ?? 0));
          publish(display);
          return;
        }
        const serial = ++this.previewSerial;
        const payload = await previewPayload(event.data);
        const display = frame(serial, prompt, '', true);
        if (!display) return;
        display.preview.imageDataUrl = previewDataUrl(payload, 'inpaint');
        if (display.preview.imageDataUrl) publish(display);
      })().catch(() => undefined);
    };
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        socket.removeEventListener('open', finish);
        socket.removeEventListener('error', finish);
        resolve();
      };
      const timer = setTimeout(finish, 1_000);
      monitor.finish = finish;
      this.previewSockets.set(item, monitor);
      socket.onclose = () => {
        if (this.previewSockets.get(item)?.socket === socket) this.previewSockets.delete(item);
        finish();
      };
      socket.addEventListener('open', finish);
      socket.addEventListener('error', finish);
    });
    return monitor;
  }

  async flushPersistence(): Promise<void> {
    await this.ready();
    await this.ledger?.flush();
  }

  listJobs(): UmbraUiInpaintJob[] {
    this.prune();
    const { ordered, visible } = this.orderedJobs();
    return ordered.slice(0, visible).map(cloneJob);
  }

  // This stable list is also the ledger membership revision. Only additions
  // and removals invalidate it. The native writer retains all hidden rows.
  private orderedJobs() {
    return this.jobOrder ??= timeOrder(Array.from(this.jobs.values()), 'createdAt');
  }

  private rememberJob(job: UmbraUiInpaintJob) {
    this.jobs.set(job.id, job);
    this.jobOrder = undefined;
  }

  listActiveJobIds(): string[] {
    const active: string[] = [];
    this.prune(active);
    return active;
  }

  async preprocessControl(
    image: UmbraUiInpaintSource,
    settings: UmbraUiControlPreprocessorSettings,
  ): Promise<UmbraUiControlPreprocessResult> {
    return this.runImageTool(image, { route: 'control-preview', settings });
  }

  async upscaleLayer(
    image: UmbraUiInpaintSource,
    settings: UmbraUiLayerUpscaleSettings,
  ): Promise<UmbraUiLayerUpscaleResult> {
    return this.runImageTool(image, { route: 'layer-upscale', settings });
  }

  async removeBackground(
    image: UmbraUiInpaintSource,
    settings: UmbraUiBackgroundRemovalSettings = {},
  ): Promise<UmbraUiBackgroundRemovalResult> {
    return this.runImageTool(image, { route: 'background-removal', settings });
  }

  private async runImageTool(image: UmbraUiInpaintSource, tool: InpaintTool): Promise<UmbraUiControlPreprocessResult> {
    const requestId = createId(tool.route);
    try {
      const prepare = await prepareInpaintTool(requestId, tool);
      const [bytes, catalog] = await Promise.all([readImage(image), this.getNodeCatalog()]);
      const plan = await prepare(image.name, bytes.byteLength, catalog.values, catalog.descriptor, catalog.requiredInputs);
      await stageInpaintInputs(requestId, this.inputRoot(), this.tickets, [plan.upload],
        { source: [bytes] }, (upload, data) => this.uploadInput(upload, data));
      const response = await fetch(`${this.getComfyBaseUrl()}/prompt`, {
        method: 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(plan.payload),
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(detail || `${plan.rejected} (${response.status}).`);
      }
      const promptId = readPromptId(await response.json().catch(() => ({})));
      if (!promptId) throw new Error(plan.missingId);
      const [output] = await this.waitForPromptOutputs(promptId, () => false, plan.label);
      if (!output) throw new Error(plan.missingOutput);
      const params = new URLSearchParams({
        filename: output.filename, subfolder: output.subfolder, type: output.type || 'temp',
      });
      const transferred = await fetchComfyOutput(`${this.getComfyBaseUrl()}/view?${params.toString()}`, { maxBytes: plan.maxBytes });
      return { ...transferred, output };
    } finally {
      await this.cleanupStagedInputs(requestId);
    }
  }

  async skip(jobId: string, promptId: string): Promise<UmbraUiInpaintJob | null> {
    await this.ready();
    const job = this.jobs.get(jobId);
    if (!job) return null;
    const item = claimInpaintItems(job, 'skip', promptId).targets[0]?.item;
    if (!item || !await this.cancelSubmittedItem(job, item, promptId, true)) {
      throw new Error('The sample changed or finished. Refresh the queue and try again.');
    }
    return cloneJob(job);
  }

  async cancel(jobIdInput: string): Promise<UmbraUiInpaintJob | null> {
    await this.ready();
    const job = this.jobs.get(String(jobIdInput || '').trim());
    if (!job) return null;
    if (inpaintBatch(job, job, 'stop') !== 'stop') return cloneJob(job);
    // A staging item may already have an in-flight /prompt request. The submitter
    // keeps this intent until it receives an ID and can cancel that exact prompt.
    job.cancelRequested = true;
    job.cancelError = '';
    this.touch(job);
    const { targets, wake } = claimInpaintItems(job, 'stop');
    for (const item of wake) this.previewSockets.get(item)?.finish();
    const results = await Promise.allSettled(targets.map(({ item, prompt }) => this.cancelSubmittedItem(job, item, prompt)));
    if (inpaintBatch(this.jobs.get(job.id), job, 'settle') !== 'settle') return cloneJob(job);
    const failures = results.flatMap((result, index) => {
      const { item, prompt } = targets[index];
      const action = inpaintRoute(job, job, item, 'result', prompt, false,
        result.status === 'rejected' ? 'error' : result.value);
      if (action === 'ignore') return [];
      const detail = result.status === 'rejected'
        ? String(result.reason instanceof Error ? result.reason.message : result.reason)
        : 'ComfyUI did not cancel the prompt; it may have finished already.';
      return [`Sample ${item.id}: ${detail}`];
    });
    const { report } = this.settleJob(job, 'cancel', failures.length > 0);
    if (report) job.cancelError = failures.join(' ');
    this.touch(job);
    if (report) {
      throw new UmbraUiInpaintCancellationError(job.cancelError || 'Could not cancel every sample.', cloneJob(job));
    }
    return cloneJob(job);
  }

  // Whole-job cancellation and a concurrent skip must share the request.
  // Return the original promise so there is no extra turn before claiming
  // an acknowledgement that is racing an output reservation.
  private requestCancellation(promptId: string): Promise<boolean> {
    let request = this.targetedCancellations.get(promptId);
    if (!request) {
      request = cancelComfyJobById(this.getComfyBaseUrl(), promptId);
      this.targetedCancellations.set(promptId, request);
    }
    return request;
  }

  private releaseCancellation(promptId: string, request: Promise<boolean>) {
    if (this.targetedCancellations.get(promptId) === request) this.targetedCancellations.delete(promptId);
  }

  private async cancelSubmittedItem(job: UmbraUiInpaintJob, item: UmbraUiInpaintJobItem,
    selected?: string, skip = false): Promise<boolean> {
    const promptId = selected ?? jobPromptId(item.promptId);
    if (selected === undefined) {
      const stop = inpaintRoute(this.jobs.get(job.id), job, item, 'select', promptId);
      if (stop !== 'request') return stop === 'stopped';
    }
    const request = this.requestCancellation(promptId);
    let canceled: boolean;
    try {
      canceled = await request;
    } finally {
      this.releaseCancellation(promptId, request);
    }
    const reply = inpaintRoute(this.jobs.get(job.id), job, item, 'reply', promptId, skip, canceled);
    if (reply === 'finished') throw new Error('The sample has already finished.');
    if (reply !== 'cancel' && reply !== 'skip') return reply === 'stopped';
    this.stopPreviewMonitor(job, item);
    this.touch(job);
    return true;
  }

  private touch(job: UmbraUiInpaintJob) {
    job.updatedAt = Date.now();
    this.persistJobs([job]);
  }

  private settleJob(job: UmbraUiInpaintJob, mode: 'staged' | 'cancel' | 'finish', failed = false, submitted = 0) {
    const result = settleInpaint(job, mode, failed, submitted);
    if (result.close) this.stopPreviewMonitor(job);
    return result;
  }

  private async finishSubmission(job: UmbraUiInpaintJob, queued: UmbraUiInpaintJobItem[], changed: boolean) {
    if (inpaintBatch(this.jobs.get(job.id), job, 'staged', changed) !== 'staged') return cloneJob(job);
    const staged = this.settleJob(job, 'staged', !!job.cancelError, queued.length);
    this.touch(job);
    if (staged.monitor) {
      void this.monitor(job, queued).finally(() => this.cleanupStagedInputs(job.id, job));
    } else {
      await this.cleanupStagedInputs(job.id, job);
    }
    return cloneJob(job);
  }

  async submit(
    source: UmbraUiInpaintSource,
    mask: UmbraUiInpaintSource,
    settings: UmbraUiInpaintSettings,
  ): Promise<UmbraUiInpaintJob> {
    await this.ready();
    this.prune();
    const prompt = String(settings.prompt || '').trim();
    const { plan, controlLayers, referenceLayers, verify } = await planInpaintSubmission(settings, prompt);
    const layout = settings.mossLayout
      ? compileMossLayoutPrompt(prompt, settings.layoutRegions || [], {
        x: settings.generationRegionX, y: settings.generationRegionY,
        width: settings.generationRegionWidth, height: settings.generationRegionHeight,
      }, settings)
      : undefined;
    const { samples, seedIncrement } = plan;
    const baseSeed = resolveUmbraUiInpaintBaseSeed(settings.seed, seedIncrement, samples, randomSeed);
    if (plan.dimensionIssue) throw new Error(plan.dimensionIssue);
    const { job, uploads } = await stageInpaintJob({
      id: createId('umbra-inpaint'), source: source.name, mask: mask.name,
      workflowId: String(settings.workflowId || ''), prompt, width: plan.width, height: plan.height,
    }, samples, seedIncrement, baseSeed, Date.now(),
      Array.from({ length: samples }, () => createId('pp').replace(/-/g, '_')), controlLayers, referenceLayers);
    if (this.jobs.has(job.id)) throw new Error('An inpaint job already has this identifier.');
    this.rememberJob(job);
    this.persistJobs([job]);

    const { rows, prepare, changed, permit, receive, reject } = beginInpaintLaunch(
      job, () => this.jobs.get(job.id), () => this.touch(job),
    );
    try {
      if (plan.providerIssue) throw new Error(plan.providerIssue);
      const [sourceBytes, maskBytes, catalog, controlImageBytes, referenceImageBytes, referenceMaskBytes] = await Promise.all([
        readImage(source), readImage(mask), this.getNodeCatalog(),
        Promise.all(controlLayers.map(layer => readImage(layer.image))),
        Promise.all(referenceLayers.map(layer => readImage(layer.image))),
        Promise.all(referenceLayers.map(layer => layer.mask ? readImage(layer.mask) : null)),
      ]);
      if (!prepare()) return await this.finishSubmission(job, [], changed());
      const nodeTypes = catalog.values;
      await verify({
        sourceSize: sourceBytes.byteLength, maskSize: maskBytes.byteLength,
        controlSizes: controlImageBytes.map(bytes => bytes.byteLength),
        referenceSizes: referenceImageBytes.map(bytes => bytes.byteLength),
        maskSizes: referenceMaskBytes.map(bytes => bytes?.byteLength ?? -1),
      }, nodeTypes, catalog.descriptor);
      if (!prepare()) return await this.finishSubmission(job, [], changed());
      const uploaded = await stageInpaintInputs(job.id, this.inputRoot(), this.tickets, uploads, {
        source: [sourceBytes], mask: [maskBytes], control: controlImageBytes,
        reference: referenceImageBytes, influence: referenceMaskBytes,
      }, (upload, data) => this.uploadInput(upload, data), prepare);
      if (!uploaded || !prepare()) return await this.finishSubmission(job, [], changed());
      const uploadedControlLayers: UploadedControlLayer[] = controlLayers.map(({ image, ...layer }, index) => ({
        ...layer, imageInputName: uploaded.control[index],
      }));
      const uploadedReferenceLayers: UploadedReferenceLayer[] = referenceLayers.map(({ image, mask, ...layer }, index) => ({
        ...layer, ...uploaded.reference[index],
      }));

      let template: Awaited<ReturnType<typeof inpaintMetadataTemplate>> | undefined;
      const queuedItems: UmbraUiInpaintJobItem[] = [];
      const plans = samples > 1 ? batchInpaintPlans(
        () => this.jobs.get(job.id) === job && !job.cancelRequested && !changed(),
      ) : undefined;
      const workflow = inpaintWorkflow(source.name, settings, uploadedReferenceLayers, plans);
      const availableNodes = Object.fromEntries([...nodeTypes].map(type => [type, true]));
      for (const binding of rows) {
        const { item } = binding;
        let preview: InpaintPreviewConnection | undefined;
        if (!permit(binding, 'metadata')) continue;
        try {
          template ??= await inpaintMetadataTemplate(settings, source.name, job, {
            controls: uploadedControlLayers, references: uploadedReferenceLayers,
          }, prompt === settings.prompt ? layout : undefined);
          if (!permit(binding, 'base')) continue;
          const sample = bindInpaintSample(template, item, job.total, binding.ppuid, createId('ppgen').replace(/-/g, '_'));
          const base = await this.buildBaseWorkflow(settings, item.seed);
          if (!permit(binding, 'graph')) continue;
          const graph = await this.buildWorkflow(base.promptGraph, uploaded.source, uploaded.mask,
            uploadedControlLayers, uploadedReferenceLayers, source.name, settings, item.seed, nodeTypes, workflow);
          if (!permit(binding, 'preview')) continue;
          applyImagePipelineSettings(graph, settings.imagePipeline);
          applyMossSamplingSettings(graph, settings.imagePipeline?.mossSampling);
          assertMossSamplingAvailable(graph, availableNodes);
          applyMossPromptEnhancer(graph, settings.imagePipeline?.mossPromptEnhancer === true);
          assertMossPromptEnhancerAvailable(graph, availableNodes);
          directInpaintOutputs(graph, settings.outputFolder);
          const request = inpaintRequest(template, binding.index, graph, sample);
          preview = await this.startPreviewMonitor(job, item, request.clientId);
          if (!permit(binding, 'dispatch')) continue;
          const response = await fetch(`${this.getComfyBaseUrl()}/prompt`, {
            method: 'POST', redirect: 'error',
            headers: { 'Content-Type': 'application/json' },
            body: request.body,
          });
          if (!response.ok) {
            const detail = await response.text().catch(() => '');
            throw new Error(detail || `ComfyUI rejected the inpaint workflow (${response.status}).`);
          }
          const promptId = readPromptId(await response.json().catch(() => ({})));
          const action = receive(binding, promptId);
          if (action === 'ignore') continue;
          if (preview) preview.prompt = promptId;
          this.outputMetadata.set(item, sample.power);
          queuedItems.push(item);
          if (action === 'cancel') {
            try {
              const canceled = await this.cancelSubmittedItem(job, item);
              if (inpaintRoute(this.jobs.get(job.id), job, item, 'late', promptId, false, canceled) === 'refused') {
                job.cancelError = `Sample ${item.id} finished or could not be canceled in ComfyUI.`;
              }
            } catch (error: any) {
              if (inpaintRoute(this.jobs.get(job.id), job, item, 'late', promptId, false, 'error') === 'error') {
                job.cancelError = `Sample ${item.id}: ${String(error?.message || error || 'Targeted cancellation failed.')}`;
              }
            }
          }
        } catch (error: any) {
          if (!reject(binding)) continue;
          item.error = String(error?.message || error || 'Failed to queue inpaint sample.');
        } finally {
          if (preview && !preview.prompt && this.previewSockets.get(item) === preview) this.stopPreviewMonitor(job, item);
        }
        if (this.jobs.get(job.id) === job) this.touch(job);
      }
      return await this.finishSubmission(job, queuedItems, changed());
    } catch (error: any) {
      if (inpaintBatch(this.jobs.get(job.id), job, 'staged', changed()) !== 'staged') throw error;
      const message = String(error?.message || error || 'Failed to stage the inpaint job.');
      for (const row of rows) {
        if (reject(row)) row.item.error = message;
      }
      this.settleJob(job, 'finish');
      this.touch(job);
      await this.cleanupStagedInputs(job.id, job);
      throw error;
    }
  }

  private async uploadInput({ role, safeName, subfolder }: InpaintUpload, bytes: Uint8Array) {
    const form = new FormData();
    form.append('image', new Blob([Buffer.from(bytes)]), safeName);
    form.append('type', 'input');
    form.append('subfolder', subfolder);
    form.append('overwrite', 'true');
    const response = await fetch(`${this.getComfyBaseUrl()}/upload/image`, {
      method: 'POST', redirect: 'error',
      body: form,
      signal: AbortSignal.timeout(5 * 60_000),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new Error(detail || `ComfyUI rejected the ${role} input (${response.status}).`);
    }
    return response.json().catch(() => null);
  }

  private async buildWorkflow(
    sourceGraph: Record<string, any>,
    sourceInputName: string,
    maskInputName: string,
    controlLayers: UploadedControlLayer[],
    referenceLayers: UploadedReferenceLayer[],
    sourceName: string,
    settings: UmbraUiInpaintSettings,
    seed: number,
    nodeTypes: Set<string>,
    workflow = inpaintWorkflow(sourceName, settings, referenceLayers),
  ): Promise<Record<string, any>> {
    const { run } = workflow;
    if (!workflow.native) {
      if (workflow.canvas) {
        const graph = structuredClone(sourceGraph);
        labelCanvasOutputs(graph, await workflow.output());
        return graph;
      }
      const classic = await bindClassicInpaint(sourceGraph, run);
      await buildClassicNodes(classic, sourceInputName, maskInputName, controlLayers, referenceLayers,
        settings, seed, nodeTypes, workflow.classicOutput(), toComfyNodeInputChoice, run);
      return classic.graph;
    }
    const edit = await bindInpaintEdit(
      sourceGraph, sourceInputName, maskInputName, Boolean(settings.layoutRegions?.length), run,
    );
    const { graph, sourceEntry, findRole } = edit;
    const layoutEntry = findRole('edit_layout_prompt');
    if (layoutEntry?.[1]?.class_type === 'Flux3LayoutPrompt') {
      layoutEntry[1].inputs.element = { __value__: flux3LayoutElements(settings.layoutRegions || [], {
        x: settings.generationRegionX, y: settings.generationRegionY,
        width: settings.generationRegionWidth, height: settings.generationRegionHeight,
      }) };
    }
    const flux3 = await buildNativeNodes(edit, controlLayers, referenceLayers, toComfyNodeInputChoice, run);
    if (flux3.length) applyFlux3References(graph, sourceEntry[0], flux3);
    const originalKeys = workflow.canvas ? Object.keys(graph) : undefined;
    if (originalKeys) removeFlux3BlankReference(graph);
    await finishInpaintGraph(graph, settings, seed, originalKeys, run);
    if (workflow.canvas) labelCanvasOutputs(graph, await workflow.output());
    return graph;
  }

  private async stampPowerPrompterMetadata(item: UmbraUiInpaintJobItem): Promise<void> {
    const metadata = this.outputMetadata.get(item);
    if (!metadata) return;
    const root = String(this.getComfyOutputRoot?.() || '').trim();
    if (!root) return;
    const paths = await inpaintMetadataPaths(root, item.outputs).catch(() => []);
    if (!paths.length || String(this.getComfyOutputRoot?.() || '').trim() !== root) return;
    const text = JSON.stringify(metadata);
    await Promise.all(paths.map(path => stampGeneratedImageMetadata(path, 'umbra_power_prompter', text)
      .catch(() => undefined)));
  }

  private async monitor(job: UmbraUiInpaintJob, items: UmbraUiInpaintJobItem[]) {
    const observing = (item: UmbraUiInpaintJobItem) => this.observedItems.has(item);
    const start = inpaintBatch(this.jobs.get(job.id), job, 'observe', items.length > 0 && items.every(observing));
    if (start === 'release') for (const item of items) this.outputMetadata.delete(item);
    if (start !== 'observe') return;
    // Claim all eligible rows in one synchronous turn and persist one
    // running snapshot before starting the concurrent history reads.
    const { targets, release } = claimInpaintItems(job, 'observe', '', items, this.observedItems);
    for (const item of release) this.outputMetadata.delete(item);
    const bindings = targets.map(({ item, prompt }) => ({ item, prompt, monitor: this.previewSockets.get(item) }));
    job.status = 'running';
    // A replaced prompt may never retire under this owner. Include prior
    // successes and failures in the first durable running snapshot.
    foldServiceJob(job, 'inpaint');
    this.touch(job);
    await Promise.all(bindings.map(async ({ item, prompt, monitor }) => {
      const step = (event: 'poll' | 'reserve' | 'fault' | 'retire', count = 0) =>
        advanceInpaint(this.jobs.get(job.id), job, item, event, prompt, count);
      try {
        const outputs = await this.waitForPromptOutputs(prompt, () => step('poll') !== 'poll', 'inpaint');
        if (step('reserve', outputs.length) !== 'reserve') return;
        item.outputs = outputs;
        await this.stampPowerPrompterMetadata(item);
        publishInpaint(this.jobs.get(job.id), job, item, prompt, recordGeneratedMediaOutputs);
      } catch (error: any) {
        if (step('fault') === 'fail') item.error = String(error?.message || error || 'Inpaint sample failed.');
      } finally {
        this.observedItems.delete(item);
        if (monitor === this.previewSockets.get(item)) this.stopPreviewMonitor(job, item);
        if (step('retire') === 'retire') {
          this.outputMetadata.delete(item);
          foldServiceJob(job, 'inpaint');
          this.touch(job);
        }
      }
    }));
    const changed = bindings.some(({ item, prompt }) => !job.items.includes(item) || item.promptId !== prompt);
    if (inpaintBatch(this.jobs.get(job.id), job, 'finish', changed || job.items.some(observing)) !== 'finish') return;
    this.settleJob(job, 'finish');
    this.touch(job);
  }

  private async waitForPromptOutputs(prompt: string, isCanceled: () => boolean, label: InpaintHistoryLabel) {
    const result = await waitForServiceHistory({
      label, prompt, isCanceled, getBaseUrl: () => this.getComfyBaseUrl(),
      ...this.historyTiming,
    });
    if (result.executionError) throw new Error(result.executionError);
    return result.outputs;
  }

  // Never combine names from an old request with descriptors from a newer
  // catalog. A late response for another endpoint cannot replace the cache.
  private async getNodeCatalog(): Promise<InpaintCatalogSnapshot> {
    const baseUrl = this.getComfyBaseUrl();
    const cache = this.nodeTypesCache?.baseUrl === baseUrl ? this.nodeTypesCache : undefined;
    const pending = this.nodeTypesLoading?.baseUrl === baseUrl ? this.nodeTypesLoading : undefined;
    const action = inpaintCatalog(cache?.fetchedAt, !!pending, Date.now());
    if (action === 'hit') return cache!;
    if (action === 'join') return pending!.request;
    const request = this.fetchNodeCatalog(baseUrl);
    this.nodeTypesLoading = { baseUrl, request };
    try {
      const catalog = await request;
      if (this.nodeTypesLoading?.request === request) this.nodeTypesCache = catalog;
      return catalog;
    } finally {
      if (this.nodeTypesLoading?.request === request) this.nodeTypesLoading = undefined;
    }
  }

  private async fetchNodeCatalog(baseUrl: string): Promise<InpaintCatalogSnapshot> {
    const response = await fetch(baseUrl + '/object_info', {
      cache: 'no-store', signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error('Unable to inspect ComfyUI inpaint support (' + response.status + ').');
    const payload = await response.json().catch(() => null);
    const keys = payload && typeof payload === 'object' && !Array.isArray(payload) ? Object.keys(payload) : [];
    if (inpaintCatalog(undefined, false, 0, keys.length) !== 'publish') {
      throw new Error('ComfyUI returned an invalid node catalog. Retry when ComfyUI is ready.');
    }
    const info = payload as Record<string, any>;
    return {
      baseUrl, fetchedAt: Date.now(), values: new Set(keys),
      descriptor(node, field) {
        const input = info[node]?.input;
        return input?.required?.[field] ?? input?.optional?.[field];
      },
      requiredInputs: node => Object.keys(info[node]?.input?.required || {}),
    };
  }

  private prune(active?: string[]) {
    const now = Date.now();
    const removed: string[] = [];
    for (const [id, job] of this.jobs) {
      const phase = inpaintPhase(job, now);
      if (phase === 0) active?.push(job.id);
      if (phase === 2) {
        this.jobs.delete(id);
        this.tickets.delete(id);
        removed.push(id);
      }
    }
    if (removed.length) {
      this.jobOrder = undefined;
      this.persistJobs([], removed);
    }
  }

  private hydrateJobs(records: UmbraUiInpaintJob[]) {
    const resumable: Array<[UmbraUiInpaintJob, UmbraUiInpaintJobItem[]]> = [];
    const changed: UmbraUiInpaintJob[] = [];
    for (const job of records) {
      let assigned = false;
      for (const item of job.items) {
        if (!String(item.ppuid || '').trim()) {
          item.ppuid = createId('pp').replace(/-/g, '_');
          assigned = true;
        }
      }
      const recovered = foldServiceJob(job, 'restore');
      if (assigned || recovered.changed) changed.push(job);
      this.rememberJob(job);
      if (recovered.active.length) resumable.push([job, recovered.active]);
    }
    return { resumable, changed };
  }

  private persistJobs(changed: UmbraUiInpaintJob[], removed: string[] = []): void {
    this.ledger?.enqueue(changed, removed, this.orderedJobs().ordered);
  }

  private inputRoot() {
    return String(this.getComfyInputRoot?.() || '').trim();
  }

  private async cleanupStagedInputs(jobId: string, owner?: UmbraUiInpaintJob): Promise<void> {
    const allowed = () => !owner || inpaintBatch(this.jobs.get(jobId), owner, 'cleanup',
      owner.items.some(item => this.observedItems.has(item))) === 'cleanup';
    try {
      await retireInpaintInputs(jobId, () => this.inputRoot(), this.tickets, allowed);
    } catch {
      // Staging cleanup is best effort. Completed outputs stay authoritative.
    }
  }
}
