import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { generationRules } from './GenerationRules';
import { runBlood } from './BloodSession';

export type MergeInput = { mode?: unknown; a?: unknown; b?: unknown; ratio?: unknown; name?: unknown; blocks?: unknown; lorasA?: unknown; lorasB?: unknown; cleanMetadata?: unknown };
export type LoraEntry = { id: string; model: string; strength: number; enabled: boolean };
type Mode = 'merge' | 'lora_bake';

const errors = [
  '', 'Invalid model merge mode.', 'Invalid metadata setting.', 'Invalid block weights.',
  'LoRA baking uses only Model A and its LoRA stack, with no blend weights.',
  'Choose two different source models.', 'Mix must be between 0 and 100 percent.',
  'Enable at least one LoRA with a non-zero strength.', 'A source supports up to 32 LoRAs.',
];
function requireValid(code: number) {
  if (code !== 0) throw new Error(errors[code] || 'Invalid merge request.');
}
const number = (input: unknown) => typeof input === 'number' ? input : NaN;
const modeTag = (value: unknown) => value === 'lora_bake' ? 2 : value === undefined || value === 'merge' ? 1 : 0;

export function mergeMode(value: unknown): Mode {
  const mode = modeTag(value);
  requireValid(generationRules().mergeRequest(0, mode, 1, 0, 0, 0, 0));
  return mode === 2 ? 'lora_bake' : 'merge';
}

function entryPolicy(entry: LoraEntry | undefined, duplicate: boolean) {
  const model = entry?.model;
  return generationRules().mergeLora(
    Number(typeof entry?.id === 'string' && !!entry.id), Number(duplicate),
    Number(typeof model === 'string' && model.startsWith('loras/') && model.endsWith('.safetensors')),
    entry?.enabled === true ? 2 : entry?.enabled === false ? 1 : 0, number(entry?.strength),
  );
}

export function normalizeMergeOptions(input: MergeInput) {
  const api = generationRules();
  const mode = modeTag(input.mode);
  const blocks = input.blocks ?? {};
  const keys = typeof blocks === 'object' && !Array.isArray(blocks) ? Object.keys(blocks) : undefined;
  requireValid(api.mergeRequest(0, mode, Number(input.cleanMetadata === undefined || typeof input.cleanMetadata === 'boolean'),
    keys?.length ?? -1, 0, 0, 0));
  for (const key of keys!) {
    const index = Number(key);
    if (!api.mergeBlock(String(index) === key ? index : NaN, number((blocks as Record<string, unknown>)[key]))) throw new Error(errors[3]);
  }
  const stack = (raw: unknown): LoraEntry[] => {
    if (raw === undefined) return [];
    requireValid(api.mergeRequest(4, mode, 0, 0, 0, Array.isArray(raw) ? raw.length : -1, 0));
    const ids = new Set<string>();
    return (raw as LoraEntry[]).map(entry => {
      if (!entryPolicy(entry, ids.has(entry?.id))) throw new Error('Invalid LoRA stack entry.');
      ids.add(entry.id);
      return { id: entry.id, model: entry.model, strength: entry.strength, enabled: entry.enabled };
    });
  };
  const lorasA = stack(input.lorasA), lorasB = stack(input.lorasB);
  requireValid(api.mergeRequest(1, mode, 0, keys!.length, Number(!!input.b), lorasB.length, number(input.ratio)));
  const normalized: Mode = mode === 2 ? 'lora_bake' : 'merge';
  return { mode: normalized, blocks: blocks as Record<string, number>, lorasA, lorasB, cleanMetadata: input.cleanMetadata !== false };
}

let nameBuffer: number | undefined;
export function mergeName(mode: Mode, active: number, value: unknown): string {
  const api = generationRules();
  requireValid(api.mergeRequest(3, modeTag(mode), 0, 0, 0, active, 0));
  const name = typeof value === 'string' ? value.trim().replace(/\.safetensors$/i, '') : '';
  nameBuffer ??= api.blood_alloc(200, 16);
  const units = new Uint16Array(api.memory.buffer, nameBuffer, 100);
  for (let i = 0; i < Math.min(name.length, units.length); ++i) units[i] = name.charCodeAt(i);
  if (name.length > units.length || !api.mergeName(nameBuffer, name.length)) {
    throw new Error('Use a filename of 1-100 letters, numbers, spaces, dots, underscores, or hyphens.');
  }
  return name;
}

type RecordData = Record<string, unknown>;
export function workerEvent(request: RecordData, event: RecordData) {
  const code = generationRules().mergeWorker(0, Number(request.action === 'merge'),
    Number(typeof event.error === 'string' && !!event.error), Number(event.phase === 'completed'),
    Number(event.output === request.output), Number(event.compatible === true), 0, 0);
  return (['ignore', 'fail', 'progress', 'inspection', 'hold'] as const)[code];
}

export function workerExit(request: RecordData, failure: Error | undefined, exit: number | null, stderr: string, result?: RecordData) {
  const code = generationRules().mergeWorker(1, Number(request.action === 'merge'), Number(!!failure),
    0, 0, 0, Number(exit === 0), Number(!!result));
  if (code === 1) throw failure;
  if (code === 5) throw new Error(stderr || 'Merge worker stopped.');
  if (code === 6 || !result) throw new Error('Merge worker exited without a completed response.');
  return { result, publish: code === 7 };
}

export type AnimaMergeJob = {
  mode?: Mode;
  id: string; phase: string; progress: number; a: string; b: string; ratio: number;
  output: string; outputModelId?: string; family?: string; blueprintId?: string; error?: string; processed?: number; total?: number;
};

type Model = { id: string; name: string; bytes: number };
type CatalogModel = Model & { family: string; blueprintId?: string; umbra?: boolean };
type Recipe = { id: string; title: string; version: 1; setup: ReturnType<typeof normalizeMergeOptions> & {
  a: string; b: string; name: string; ratio: number;
} };
type Blueprint = Recipe & { kind: 'umbra-model-merge'; createdAt?: string; family?: string } & RecordData;
type Summary = Pick<Blueprint, 'id' | 'title' | 'createdAt' | 'family'>;
export type MergeOwner = { id: string; category: string; models: string; work: string };
type Launch = { job: AnimaMergeJob; request: RecordData; owner: MergeOwner };

// Keep inventory, user history and active worker control on separate lanes.
// A slow disk walk must never queue in front of a cancellation marker.
function mergeCall<T>(action: string, data: object, lane = 'history') {
  const inventory = lane === 'inventory';
  return runBlood<T>('anima-merge', { action, ...data }, {
    lane, timeoutMs: inventory ? 120_000 : 30_000,
    // Preserve the size-bounded header cache between visits to Data Forge.
    keepAlive: inventory,
  });
}

async function document<T>(action: string, work: string, value: unknown, id?: string) {
  return (await mergeCall<{ document: T }>(action, { work: resolve(work), value, id })).document;
}

async function inventory<T extends Model>(action: string, models: string) {
  const items = await mergeCall<T[]>(action, { models: resolve(models) }, 'inventory');
  return items.sort((a, b) => a.id.localeCompare(b.id));
}

export const mergeService = {
  catalog: (models: string) => inventory<CatalogModel>('catalog', models),
  loras: (models: string) => inventory<Model>('loras', models),
  async words(models: string, value: unknown) {
    const folds: { text: string; lower: string }[] = [];
    for (;;) {
      const reply = await mergeCall<{ triggers: string[] } | { missing: string[] }>('words', { models: resolve(models), value, folds }, 'words');
      if ('triggers' in reply) return reply;
      // Only contextual Greek sigma requires the ECMAScript case mapping.
      for (const text of reply.missing) folds.push({ text, lower: text.toLowerCase() });
    }
  },
  blueprint: (work: string, id: unknown) => document<Blueprint>('blueprint', work, id),
  import: (work: string, value: unknown) => document<Blueprint>('import', work, value),
  async blueprints(work: string) {
    const items = await mergeCall<Summary[]>('blueprints', { work: resolve(work) });
    return items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  },
  async recipes(work: string) {
    const items = await mergeCall<Recipe[]>('recipes', { work: resolve(work) });
    return items.sort((a, b) => a.title.localeCompare(b.title));
  },
  save: (work: string, value: unknown) => document<Recipe>('save', work, value, randomUUID()),
  async delete(work: string, value: unknown) {
    await mergeCall('delete', { work: resolve(work), value });
  },
  inspect: (models: string, value: MergeInput) => mergeCall<RecordData>('inspect', { models: resolve(models), value }, 'inspect'),
  start: (work: string, models: string, comfyRoot: string | undefined, value: MergeInput) => mergeCall<Launch>('start', {
    work: resolve(work), models: resolve(models), comfyRoot, value, id: randomUUID(), created: new Date().toISOString(),
  }, 'jobs'),
  async mark(owner: MergeOwner) { await mergeCall('mark', owner, 'jobs'); },
  finish: (owner: MergeOwner, failed: boolean) => mergeCall<'failed' | 'cancelled' | null>('finish', { ...owner, failed }, 'jobs'),
};

export function sameBlueprint(left: unknown, right: unknown) {
  return runBlood<boolean>('anima-merge', { action: 'same', left, right });
}
