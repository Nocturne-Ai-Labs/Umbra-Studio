import { basename, extname } from 'node:path';
import type { UmbraUiUpscaleJob } from '../UmbraUiUpscaleService';
import { runBlood } from './BloodSession';
import { generationRules } from './GenerationRules';
import { jobPromptId, servicePhase as phase } from './JobState';

export function upscaleLive(job: UmbraUiUpscaleJob) {
  return !!(generationRules().upscaleLifecycle(phase(job.status), 0, 0) & 1);
}

const header = 40, capacity = 256, stride = 4;
let inventoryPointer: number | undefined;

// Only service-owned data crosses this synchronous frame. Do not pass
// caller callbacks or retain the WASM view across asynchronous work.
export function upscaleInventory(jobs: Map<string, UmbraUiUpscaleJob>, view: 'prune' | 'recent' | 'active',
  now = Date.now()): UmbraUiUpscaleJob[] {
  if (!jobs.size) return [];
  const api = generationRules();
  const words = header + capacity * stride;
  inventoryPointer ??= api.blood_alloc(words * 8, 16);
  const page = new Float64Array(api.memory.buffer, inventoryPointer, words);
  page.fill(0, 0, header);
  const mode = view === 'recent' ? 1 : view === 'active' ? 2 : 0;
  const rows = Array.from(jobs.values());
  const selected: UmbraUiUpscaleJob[] = [];
  for (let start = 0; start < rows.length; start += capacity) {
    const count = Math.min(capacity, rows.length - start);
    for (let i = 0; i < count; i++) {
      const at = header + stride * i;
      const job = rows[start + i];
      page[at] = phase(job.status);
      page[at + 1] = job.updatedAt;
      page[at + 2] = job.createdAt;
      let mask = 0;
      if (view === 'active') for (const item of job.items) mask |= 1 << phase(item.status);
      page[at + 3] = mask;
    }
    if (api.upscaleInventory(inventoryPointer, header + count * stride, mode, start, now)) {
      throw new Error('Invalid upscale inventory frame.');
    }
    for (let i = 0; i < count; i++) {
      const action = page[header + stride * i];
      const job = rows[start + i];
      if (action < 0) jobs.delete(job.id);
      if (action > 0) selected.push(job);
    }
  }
  if (view === 'recent') {
    for (let i = 0; i < header && page[i]; i += 2) selected.push(rows[page[i] - 1]);
  }
  return selected;
}

export function upscaleExpired(job: UmbraUiUpscaleJob, now: number) {
  return !!(generationRules().upscaleLifecycle(phase(job.status), 0, now - job.updatedAt) & 4);
}

export function checkUpscaleDispatch(job: UmbraUiUpscaleJob, size?: number) {
  switch (generationRules().upscaleProgress(size === undefined ? 1 : 0, size ?? 0, +!!job.cancelRequested, 0)) {
    case 1: throw Object.assign(new Error('Upscale canceled before submission.'), { code: 'UPSCALE_CANCELED' });
    case 2: throw new Error('The source image is empty.');
    case 3: throw new Error('The source image exceeds the 512 MB upscale limit.');
  }
}

export function upscalePlacement(outputFolder: string, sourcePath: string) {
  switch (generationRules().upscaleProgress(5, 0, +!!outputFolder, +!!sourcePath)) {
    case 10: return 'custom';
    case 11: return 'source';
    default: return 'default';
  }
}

export async function readUpscaleInput(response: Response, name: string, subfolder: string) {
  return runBlood<string>('upscale-service', {
    action: response.ok ? 'upload' : 'upload-failed', status: response.status, name, subfolder,
    body: await response.text().catch(() => ''),
  });
}

// Mark definitive rejection before the first await. An unreadable body or
// failed diagnostics worker cannot resurrect a rejected prompt.
export async function readUpscalePrompt(response: Response, rejected: () => void) {
  const outcome = generationRules().upscaleProgress(2, response.status, +response.ok, 0);
  if (outcome === 4) rejected();
  const body = await response.text().catch(() => '');
  if (outcome) {
    throw new Error(await runBlood<string>('upscale-service', { action: 'rejected', body, status: response.status }));
  }
  return jobPromptId(await runBlood<unknown>('upscale-service', { action: 'prompt', body }));
}

// Check duplicate and stop flags only after the async parse, in the same
// turn as binding this prompt to its item.
export function bindUpscalePrompt(promptId: string, accepted: Set<string>, stopping: boolean) {
  const effect = generationRules().upscaleProgress(3, promptId.length, +accepted.has(promptId), +stopping);
  if (effect === 6) throw new Error('ComfyUI did not return an upscale prompt id.');
  if (effect === 7) throw new Error('ComfyUI returned a duplicate upscale prompt id.');
  accepted.add(promptId);
  return effect === 8;
}

const images = new Set(['.avif', '.bmp', '.gif', '.jpeg', '.jpg', '.png', '.tif', '.tiff', '.webp']);
export const upscaleImageName = (name: string) => images.has(extname(name).toLowerCase());
type Candidate = {
  name: string;
  count?: number;
  index?: number;
  size?: number;
  present?: boolean;
  seen?: boolean;
  staged?: boolean;
  display?: string;
};

export function admitUpscaleSource(kind: 'stage' | 'path' | 'file', candidate: Candidate) {
  const { name, count = 0, index = 0, size = 0, present = true, seen = false, staged = false, display = name } = candidate;
  const verdict = generationRules().upscaleSource(kind === 'stage' ? 0 : kind === 'path' ? 1 : 2, count, index,
    size, +present, +upscaleImageName(name), +seen, +staged);
  switch (verdict) {
    case 0: return 'include';
    case 1: throw new Error('Choose an image to stage.');
    case 2: throw new Error('The source image exceeds the 512 MB upscale limit.');
    case 3: throw new Error('Upscale source is not a supported image: ' + display);
    case 4: throw new Error('Upscale batches are limited to 512 images per job.');
    case 5: throw new Error('Upscale source was not found: ' + display);
    case 6: return 'skip';
    case 7: return 'lease';
    default: throw new Error('Invalid upscale source.');
  }
}

export function upscaleFolderBudget(count: number) {
  return generationRules().upscaleSource(3, count, 0, 0, 0, 0, 0, 0);
}

export function requireUpscaleSources(count: number, discovered = false) {
  switch (generationRules().upscaleSource(discovered ? 5 : 4, count, 0, 0, 0, 0, 0, 0)) {
    case 10: throw new Error('Choose at least one image or folder to upscale.');
    case 11: throw new Error('No supported images were found.');
  }
}

export function upscaleStageName(file: unknown, index: number) {
  const entry = file as { name?: unknown; arrayBuffer?: unknown; size?: unknown } | null;
  const name = typeof entry?.name === 'string' ? entry.name : '';
  admitUpscaleSource('stage', { name, index, size: Number(entry?.size),
    present: typeof entry?.name === 'string' && typeof entry.arrayBuffer === 'function' });
  const raw = basename(name.trim().replace(/\\/g, '/')) || 'image-' + (index + 1);
  const extension = extname(raw).toLowerCase();
  return runBlood<string>('upscale-service', { action: 'stage', ordinal: index + 1,
    stem: extension ? raw.slice(0, -extension.length) : raw, extension });
}
