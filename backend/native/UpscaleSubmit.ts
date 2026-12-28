import { extname } from 'node:path';
import type {
  UmbraUiUpscaleJob as Job, UmbraUiUpscaleJobItem as Item, UmbraUiUpscaleSource as Source,
} from '../UmbraUiUpscaleService';
import { runBlood } from './BloodSession';
import { generationRules } from './GenerationRules';
import { serviceHasMedia, servicePhase } from './JobState';
import { requireUpscaleSources } from './UpscaleService';

type Entry = { path: string; name: string; clientSourceId: string };
type Plan = {
  paths: Entry[]; folders: string[]; staged: Entry[]; files: number[];
  modelName: string; outputFormat: string; queuePlacement: string;
};

export async function readUpscaleForm(form: Pick<FormData, 'get' | 'getAll'>) {
  const text = (key: string) => String(form.get(key) || '');
  const fields = {
    paths: text('paths'), folders: text('folders'), sourceIds: text('sourceIds') || '{}', staged: text('staged'),
  };
  const entries = form.getAll('files') as File[];
  const plan = await runBlood<Plan | { syntax: keyof typeof fields }>('upscale-submit', {
    ...fields, modelName: text('modelName'), outputFormat: text('outputFormat'), queuePlacement: text('queuePlacement'),
    files: entries.map(entry => ({
      named: !!entry && typeof entry === 'object' && typeof entry.name === 'string',
      readable: typeof entry?.arrayBuffer === 'function', size: numericSetting(entry?.size),
    })),
  });
  if ('syntax' in plan) {
    // Reproduce Bun's diagnostic for the first malformed JSON field only.
    const raw = fields[plan.syntax];
    JSON.parse(plan.syntax === 'sourceIds' ? raw : raw.trim());
    throw new Error('Invalid upscale ' + plan.syntax + '.');
  }
  const { paths, staged, folders, files, ...settings } = plan;
  requireUpscaleSources(paths.length + folders.length + staged.length + files.length);
  return {
    paths, staged, folders, files: files.map(index => entries[index]),
    settings: { ...settings, maxDimension: Number(form.get('maxDimension')), quality: Number(form.get('quality')) },
  };
}

export function upscaleOutputPolicy(requested: string, pinned: boolean, host: boolean, absolute: boolean) {
  const action = generationRules().upscaleGate(0, +!!requested, +pinned, +host, +absolute);
  if (action === 2) throw new Error('The upscale output folder must be an absolute local path.');
  return action === 1 ? 'forbidden' : action === 3 ? 'custom' : 'keep';
}

export function upscalePathPolicy(temporary: boolean, inStaging: boolean, restricted: boolean, display: string) {
  const action = generationRules().upscaleGate(1, +temporary, +inStaging, +restricted, 0);
  if (action === 5) throw new Error(`Upscale source is outside Umbra's allowed folders: ${display}`);
  return action === 6 ? 'authorize' : action === 7 ? 'realpath' : 'lease';
}

export function requireUpscaleFolder(path: string | null | undefined, directory: boolean, raw: string): asserts path is string {
  const action = generationRules().upscaleGate(2, +!!path, +directory, 0, 0);
  if (action === 8) throw new Error(`Upscale folder is outside Umbra's allowed folders: ${raw}`);
  if (action === 9) throw new Error(`Upscale folder was not found: ${raw}`);
}

export function upscaleFolderEntry(link: boolean, directory: boolean, file: boolean, image: boolean) {
  const action = generationRules().upscaleGate(4, +link, +directory, +file, +image);
  return action === 12 ? 'descend' : action === 13 ? 'include' : 'skip';
}

function numericSetting(value: unknown) {
  const n = Number(value) || 0;
  // JSON cannot carry infinity. Preserve which side of the clamp it hits.
  return Number.isFinite(n) ? n : Math.sign(n) * Number.MAX_SAFE_INTEGER;
}

export type UpscaleSettings = {
  modelName: string; maxDimension: number; outputFormat?: string; quality?: number;
  outputFolder?: string; queuePlacement?: string;
};

export function queueUpscaleJob(sources: Source[], settings: UpscaleSettings, jobId: string, createdAt: number) {
  switch (generationRules().upscaleGate(3, sources.length, 0, 0, 0)) {
    case 10: throw new Error('Choose at least one image to upscale.');
    case 11: throw new Error('Upscale batches are limited to 512 images per job.');
  }
  // Host basename splitting and numeric conversion precede native planning.
  // Keep the leases and readers in place; only source descriptors cross IPC.
  return runBlood<{ job: Job; uploads: string[] }>('extras-graph', {
    action: 'job', jobId, createdAt,
    sources: sources.map(source => {
      const name = String(source.name || '').trim().replace(/\\/g, '/').split('/').pop() || '';
      const extension = extname(name).toLowerCase();
      return {
        stem: extension ? name.slice(0, -extension.length) : name, extension,
        clientSourceId: source.clientSourceId || '', sourcePath: String(source.sourcePath || ''),
      };
    }),
    modelName: String(settings.modelName || '').trim(), maxDimension: numericSetting(settings.maxDimension),
    outputFormat: typeof settings.outputFormat === 'string' ? settings.outputFormat : '',
    outputFolder: String(settings.outputFolder || ''), quality: numericSetting(settings.quality),
    queuePlacement: String(settings.queuePlacement || '').trim(),
  });
}

const events = ['prepare', 'begin', 'finish', 'stage', 'scheduleFault', 'dispatch', 'bind',
  'stop', 'ack', 'observe', 'reserve', 'fault', 'retire'] as const;
const effects = ['ignore', 'prepare', 'begin', 'finish', 'hold', 'cancel', 'stage', 'fail',
  'dispatch', 'bind', 'stop', 'ack', 'observe', 'empty', 'reserve', 'fault', 'clean', 'retain'] as const;

// The caller commits each effect before its next await. Object and prompt
// identity are separate facts since a row may be rebound while waiting.
export function upscaleStep(owner: Job | undefined, job: Job, event: typeof events[number],
  item?: Item, prompt = item?.promptId, flag = false, incoming = 0) {
  return effects[generationRules().upscaleStep(
    events.indexOf(event), servicePhase(job.status), item ? servicePhase(item.status) : 0,
    +(owner === job && (!item || job.items.includes(item))), +(item?.promptId === prompt),
    +!!prompt, +(!!item && serviceHasMedia(item)), +!!job.cancelRequested, +flag, incoming,
  )];
}
