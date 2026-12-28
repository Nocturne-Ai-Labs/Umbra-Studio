import { mkdir } from 'fs/promises';
import { watchUpscaleUpload } from './UmbraUiUpscaleStagingStore';
import { recordGeneratedMediaOutputs } from './GeneratedMediaActivity';
import { cancelComfyJobById } from './UmbraQueueJobControl';
import { dirname, join, resolve } from 'path';
import { runBlood } from './native/BloodSession';
import { waitForServiceHistory } from './native/ServiceHistory';
import { foldServiceJob, upscaleFault } from './native/JobState';
import { queueUpscaleJob, upscaleStep, type UpscaleSettings } from './native/UpscaleSubmit';
import {
  bindUpscalePrompt, checkUpscaleDispatch, readUpscaleInput, readUpscalePrompt,
  upscaleInventory, upscaleLive, upscalePlacement,
} from './native/UpscaleService';

const COMFY_UPLOAD_TIMEOUT_MS = 120_000;
const COMFY_SUBMISSION_TIMEOUT_MS = 30_000;

export type UmbraUiUpscaleItemStatus = 'staging' | 'queued' | 'running' | 'completed' | 'failed' | 'canceled';
export type UmbraUiUpscaleJobStatus = 'staging' | 'queued' | 'running' | 'completed' | 'partial' | 'failed' | 'canceled';
export type UmbraUiUpscaleQueuePlacement = 'next' | 'end' | 'interrupt';
export type UmbraUiUpscaleOutputFormat = 'png' | 'jpeg' | 'webp';

export interface UmbraUiUpscaleSource {
  name: string;
  clientSourceId?: string;
  sourcePath?: string;
  read: () => Promise<ArrayBuffer | Uint8Array>;
  cleanup?: () => Promise<void>;
}

export interface UmbraUiUpscaleOutput {
  filename: string;
  subfolder: string;
  type: string;
  fullpath: string;
}

export interface UmbraUiUpscaleJobItem {
  id: string;
  clientSourceId?: string;
  name: string;
  sourcePath: string;
  status: UmbraUiUpscaleItemStatus;
  promptId: string;
  outputs: UmbraUiUpscaleOutput[];
  error: string;
}

export interface UmbraUiUpscaleJob {
  id: string;
  status: UmbraUiUpscaleJobStatus;
  modelName: string;
  maxDimension: number;
  outputFormat: UmbraUiUpscaleOutputFormat;
  quality: number;
  outputFolder: string;
  queuePlacement: UmbraUiUpscaleQueuePlacement;
  total: number;
  completed: number;
  failed: number;
  createdAt: number;
  updatedAt: number;
  warning?: string;
  cancelRequested?: boolean;
  items: UmbraUiUpscaleJobItem[];
}

interface UmbraUiUpscaleServiceOptions {
  getComfyBaseUrl: () => string;
  getComfyInputRoot?: () => string;
  getDefaultOutputRoot?: () => string;
  prepareExecution?: (context: {
    jobId: string;
    queuePlacement: UmbraUiUpscaleQueuePlacement;
    isCanceled: () => boolean;
  }) => Promise<void | (() => void | Promise<void>)>;
}

function createId(prefix: string): string {
  try {
    return `${prefix}-${crypto.randomUUID()}`;
  } catch {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

// A failed cleanup must not interrupt queue release or dispose another
// item's lease. Drop each consumed buffer reference, including early exits.
async function disposeSource(sources: UmbraUiUpscaleSource[], index: number) {
  const source = sources[index];
  sources[index] = null as unknown as UmbraUiUpscaleSource;
  try { await source?.cleanup?.(); } catch { /* best effort */ }
}

function cloneJob(job: UmbraUiUpscaleJob): UmbraUiUpscaleJob {
  return {
    ...job,
    items: job.items.map((item) => ({
      ...item,
      outputs: item.outputs.map((output) => ({ ...output })),
    })),
  };
}

export class UmbraUiUpscaleService {
  private readonly jobs = new Map<string, UmbraUiUpscaleJob>();
  private readonly stoppingJobs = new WeakSet<UmbraUiUpscaleJob>();
  // IDs may be reused between jobs. Keep each in-flight stop tied to
  // the actual item, independent of a later reply with the same ID.
  private readonly acknowledgedStops = new WeakMap<UmbraUiUpscaleJobItem, string>();
  private readonly stoppingPrompts = new WeakMap<UmbraUiUpscaleJobItem, {
    prompt: string; request: Promise<boolean>;
  }>();
  private readonly getComfyBaseUrl: () => string;
  private readonly getComfyInputRoot?: () => string;
  private readonly getDefaultOutputRoot?: () => string;
  private readonly prepareExecution?: UmbraUiUpscaleServiceOptions['prepareExecution'];
  private executionTail: Promise<void> = Promise.resolve();

  constructor(options: UmbraUiUpscaleServiceOptions) {
    this.getComfyBaseUrl = options.getComfyBaseUrl;
    this.getComfyInputRoot = options.getComfyInputRoot;
    this.getDefaultOutputRoot = options.getDefaultOutputRoot;
    this.prepareExecution = options.prepareExecution;
  }

  getJob(jobId: string): UmbraUiUpscaleJob | null {
    this.prune();
    const job = this.jobs.get(String(jobId || '').trim());
    return job ? cloneJob(job) : null;
  }

  listJobs(): UmbraUiUpscaleJob[] {
    return upscaleInventory(this.jobs, 'recent').map(cloneJob);
  }

  listActiveJobIds(): string[] {
    return upscaleInventory(this.jobs, 'active').map((job) => job.id);
  }

  cancel(jobId: string): UmbraUiUpscaleJob | null {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    if (upscaleLive(job)) {
      job.cancelRequested = true;
      job.updatedAt = Date.now();
    }
    return cloneJob(job);
  }

  async stop(jobId: string): Promise<UmbraUiUpscaleJob | null> {
    const job = this.jobs.get(String(jobId || '').trim());
    if (!job) return null;
    if (!upscaleLive(job)) return cloneJob(job);
    job.cancelRequested = true;
    job.updatedAt = Date.now();
    this.stoppingJobs.add(job);
    const active = job.items.find(item => upscaleStep(job, job, 'stop', item) === 'stop');
    if (active) {
      const prompt = active.promptId;
      try {
        if (!await this.stopComfyPrompt(job, active, prompt)) {
          throw new Error(`ComfyUI did not cancel the active upscale prompt ${prompt}.`);
        }
      } catch (error: any) {
        if (upscaleStep(this.jobs.get(job.id), job, 'observe', active, prompt) === 'observe') {
          job.warning = String(error?.message || error);
        }
        throw error;
      }
    }
    // A submitting prompt has no ID yet. processSerialJob targets it as soon as ComfyUI replies.
    return cloneJob(job);
  }

  private stopComfyPrompt(job: UmbraUiUpscaleJob, item: UmbraUiUpscaleJobItem, prompt: string): Promise<boolean> {
    if (this.acknowledgedStops.get(item) === prompt) return Promise.resolve(true);
    const pending = this.stoppingPrompts.get(item);
    if (pending?.prompt === prompt) return pending.request;
    const request = cancelComfyJobById(this.getComfyBaseUrl(), prompt).then((confirmed) => {
      if (upscaleStep(this.jobs.get(job.id), job, 'ack', item, prompt, confirmed) === 'ack') {
        this.acknowledgedStops.set(item, prompt);
      }
      return confirmed;
    });
    this.stoppingPrompts.set(item, { prompt, request });
    void request.finally(() => {
      if (this.stoppingPrompts.get(item)?.request === request) this.stoppingPrompts.delete(item);
    }).catch(() => undefined);
    return request;
  }

  async submit(sources: UmbraUiUpscaleSource[], settings: UpscaleSettings): Promise<UmbraUiUpscaleJob> {
    this.prune();
    const { job, uploads } = await queueUpscaleJob(sources, settings, createId('umbra-upscale'), Date.now());
    if (this.jobs.has(job.id)) throw new Error('An upscale job already has this identifier.');
    this.jobs.set(job.id, job);
    const current = () => this.jobs.get(job.id);
    const run = async () => {
      let releaseExecution: (() => void | Promise<void>) | undefined;
      try {
        if (upscaleStep(current(), job, 'prepare') === 'prepare') {
          const preparedRelease = await this.prepareExecution?.({
            jobId: job.id, queuePlacement: job.queuePlacement,
            isCanceled: () => upscaleStep(current(), job, 'prepare') !== 'prepare',
          });
          if (typeof preparedRelease === 'function') releaseExecution = preparedRelease;
        }
        if (upscaleStep(current(), job, 'begin') === 'begin') {
          await this.processSerialJob(job, sources, uploads);
        } else {
          for (let i = 0; i < sources.length; i++) await disposeSource(sources, i);
        }
      } catch (error: any) {
        const message = String(error?.message || error || 'Upscale scheduling failed.');
        for (let index = 0; index < sources.length; index += 1) {
          const item = job.items[index];
          if (item && upscaleStep(current(), job, 'scheduleFault', item) === 'fail') {
            item.status = 'failed';
            item.error = message;
          }
          await disposeSource(sources, index);
        }
      } finally {
        this.stoppingJobs.delete(job);
        if (releaseExecution) {
          try {
            await releaseExecution();
          } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            if (upscaleStep(current(), job, 'finish') === 'finish') {
              job.warning = `Could not release the generation queue after this job: ${detail}`;
            }
          }
        }
        // Publish exactly one terminal phase, after any queue release.
        if (upscaleStep(current(), job, 'finish') === 'finish') {
          job.status = foldServiceJob(job, 'upscale').status;
          job.updatedAt = Date.now();
        }
      }
    };
    this.executionTail = this.executionTail.catch(() => undefined).then(run);
    return cloneJob(job);
  }

  private async uploadInput(jobId: string, safeName: string, bytes: Uint8Array): Promise<string> {
    const subfolder = `umbra-ui-upscale/${jobId}`;
    const form = new FormData();
    form.append('image', new Blob([Buffer.from(bytes)]), safeName);
    form.append('type', 'input');
    form.append('subfolder', subfolder);
    form.append('overwrite', 'true');
    const response = await fetch(`${this.getComfyBaseUrl()}/upload/image`, {
      method: 'POST', redirect: 'error', body: form, signal: AbortSignal.timeout(COMFY_UPLOAD_TIMEOUT_MS),
    });
    return readUpscaleInput(response, safeName, subfolder);
  }

  private async processSerialJob(
    job: UmbraUiUpscaleJob,
    sources: UmbraUiUpscaleSource[],
    uploads: string[],
  ) {
    const { modelName, maxDimension, outputFormat, quality, outputFolder, queuePlacement } = job;
    job.status = 'running';
    job.updatedAt = Date.now();
    let uncertainSubmission = false;
    const accepted = new Set<string>();
    for (let index = 0; index < sources.length; index += 1) {
      const source = sources[index];
      const item = job.items[index];
      const jobId = job.id, itemId = item.id;
      const owner = () => job.id === jobId && job.items[index] === item && item.id === itemId
        ? this.jobs.get(jobId) : undefined;
      let bound = item.promptId;
      const step = (event: 'stage' | 'dispatch' | 'bind' | 'observe' | 'reserve' | 'fault' | 'retire', flag = false, count = 0) =>
        upscaleStep(owner(), job, event, item, bound, flag, count);
      const next = step('stage', uncertainSubmission);
      if (next !== 'stage') {
        if (next === 'hold') {
          item.status = 'failed';
          item.error = 'Not submitted because the previous upscale could not be confirmed. Check the ComfyUI queue before retrying.';
        } else if (next === 'cancel') item.status = 'canceled';
        await disposeSource(sources, index);
        continue;
      }
      item.status = 'staging';
      job.updatedAt = Date.now();
      let promptOutstanding = false;
      let provider: Awaited<ReturnType<typeof watchUpscaleUpload>>;
      const owns = () => step('retire', promptOutstanding) === 'clean';
      try {
        const rawBytes = await source.read();
        const bytes = rawBytes instanceof Uint8Array ? rawBytes : new Uint8Array(rawBytes);
        if (step('dispatch') !== 'dispatch') continue;
        checkUpscaleDispatch(job, bytes.byteLength);
        provider = await watchUpscaleUpload(() => this.getComfyInputRoot?.(),
          jobId, uploads[index], bytes.byteLength, owns).catch(() => undefined);
        if (step('dispatch') !== 'dispatch') continue;
        checkUpscaleDispatch(job);
        let inputName: string;
        try {
          inputName = await this.uploadInput(jobId, uploads[index], bytes);
        } catch (error) {
          await provider?.observe(false);
          throw error;
        }
        await provider?.observe(true);
        if (step('dispatch') !== 'dispatch') continue;
        checkUpscaleDispatch(job);
        const sourcePath = item.sourcePath;
        const placement = upscalePlacement(outputFolder, sourcePath);
        const resolvedOutputFolder = placement === 'custom' ? outputFolder : join(placement === 'source'
          ? dirname(resolve(sourcePath))
          : resolve(this.getDefaultOutputRoot?.() || join(process.cwd(), 'output')), 'Upscaled');
        await mkdir(resolvedOutputFolder, { recursive: true });
        const body = await runBlood<string>('extras-graph', {
          action: 'submit', jobId: job.id, inputName, sourceName: item.name, sourcePath,
          modelName, maxDimension, outputFormat, quality, outputFolder: resolvedOutputFolder, queuePlacement,
        });
        if (step('dispatch') !== 'dispatch') continue;
        checkUpscaleDispatch(job);
        item.status = 'queued';
        job.updatedAt = Date.now();
        // A lost response does not prove ComfyUI rejected this mutation.
        promptOutstanding = true;
        const response = await fetch(`${this.getComfyBaseUrl()}/prompt`, {
          method: 'POST', redirect: 'error',
          signal: AbortSignal.timeout(COMFY_SUBMISSION_TIMEOUT_MS),
          headers: { 'Content-Type': 'application/json' },
          body,
        });
        const promptId = await readUpscalePrompt(response, () => { promptOutstanding = false; });
        if (step('bind') !== 'bind') continue;
        const stopNow = bindUpscalePrompt(promptId, accepted, this.stoppingJobs.has(job));
        bound = promptId;
        item.promptId = promptId;
        item.status = 'running';
        job.updatedAt = Date.now();
        if (stopNow) {
          try {
            if (!await this.stopComfyPrompt(job, item, promptId) && step('observe') === 'observe') {
              job.warning = `ComfyUI did not cancel the active upscale prompt ${promptId}.`;
            }
          } catch (error: any) {
            if (step('observe') === 'observe') {
              job.warning = `Could not cancel the active upscale prompt ${promptId}: ${String(error?.message || error)}`;
            }
          }
        }
        if (step('observe') !== 'observe') continue;
        const result = await waitForServiceHistory({
          label: 'upscale', prompt: promptId, getBaseUrl: () => this.getComfyBaseUrl(),
          isCanceled: () => job.cancelRequested === true,
          onHistory: () => { if (step('observe') === 'observe') job.updatedAt = Date.now(); },
        });
        if (step('observe') !== 'observe') continue;
        promptOutstanding = false;
        if (result.executionError) throw new Error(result.executionError);
        const claim = step('reserve', false, result.outputs.length);
        if (claim === 'empty') throw new Error('ComfyUI finished the upscale without reporting a saved output.');
        if (claim !== 'reserve') continue;
        item.outputs = result.outputs;
        recordGeneratedMediaOutputs(item.outputs);
        item.status = 'completed';
      } catch (error: any) {
        if (step('fault') !== 'fault') continue;
        const failure = upscaleFault(error?.code, !!job.cancelRequested,
          this.acknowledgedStops.get(item) === bound, promptOutstanding);
        promptOutstanding = failure.retain;
        item.status = failure.status;
        item.error = String(error?.message || error || 'Upscale failed.');
        if (promptOutstanding) {
          item.error += ' Submission or completion could not be confirmed. Uploaded inputs were retained; check the ComfyUI queue before retrying.';
        }
      } finally {
        if (this.acknowledgedStops.get(item) === bound) this.acknowledgedStops.delete(item);
        // A stale reply with a possible remote prompt must also hold the
        // remaining serial inputs. Always give back this source's lease.
        uncertainSubmission ||= promptOutstanding;
        if (owns()) await provider?.cleanup();
        await disposeSource(sources, index);
        if (step('retire', promptOutstanding) !== 'ignore') {
          foldServiceJob(job, 'upscale');
          job.updatedAt = Date.now();
        }
      }
    }
  }

  private prune() {
    upscaleInventory(this.jobs, 'prune');
  }

}
