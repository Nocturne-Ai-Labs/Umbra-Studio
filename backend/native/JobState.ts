import { extname } from 'node:path';
import { generationRules } from './GenerationRules';

const phases = ['unknown', 'staging', 'queued', 'running', 'completed', 'partial', 'failed', 'canceled'] as const;
type Phase = Exclude<typeof phases[number], 'unknown'>;
type Row = { status: Exclude<Phase, 'partial'>; promptId: string; outputs: readonly unknown[]; error: string };
type ServiceJob = { status: Phase; items: Row[]; total: number; completed: number; failed: number; cancelRequested?: boolean };
const code = (value: string) => Math.max(0, phases.indexOf(value as Phase));
const capacity = 512, header = 8;
let pointer: number | undefined;
let page: Uint32Array | undefined;

// Do not coerce an object, boolean or lossy JSON integer into a remote target.
// Preserve Unicode and slash-containing IDs; the transport URL-encodes them.
export function jobPromptId(value: unknown) {
  const kind = typeof value === 'string' ? 1 : Number.isSafeInteger(value) ? 2 : 0;
  const text = kind ? String(value).trim() : '';
  const invalid = text === '.' || text === '..' || text === '[object Object]' || /[\x00-\x1f\x7f\ud800-\udfff]/u.test(text);
  return generationRules().jobPromptId(kind, text.length, +invalid) ? text : '';
}

export function promptOrdinal(id: string, count: number) {
  const rules = generationRules();
  return { promptIndex: rules.jobOrdinal(Number(id), 0), promptCount: rules.jobOrdinal(count, 1) };
}

function hasRecordedMedia(row: Row) {
  return row.outputs.some(output => {
    const saved = output as { filename?: unknown; fullpath?: unknown };
    return !!saved && ((typeof saved.filename === 'string' && !!saved.filename.trim())
      || (typeof saved.fullpath === 'string' && !!saved.fullpath.trim()));
  });
}

// Resolve every owner before folding the first page. A later saved
// sample can supersede an earlier pending claim across page boundaries.
function restoreClaims(items: Row[], api: ReturnType<typeof generationRules>) {
  const ids = new Array<string>(items.length);
  const evidence = new Uint8Array(items.length);
  const owners = new Map<string, number>();
  let aliases: number[] | undefined;
  for (let i = 0; i < items.length; i++) {
    const row = items[i];
    const id = jobPromptId(row.promptId);
    ids[i] = id;
    if (!id) continue;
    const prior = owners.get(id);
    if (prior !== undefined && items[prior] === row) {
      // In-memory callers may repeat a reference. Resolve it after the
      // last claim, since saved media can still displace its original.
      (aliases ??= []).push(i);
      continue;
    }
    const claim = api.jobClaim(code(row.status), +hasRecordedMedia(row),
      prior === undefined ? 0 : evidence[prior]);
    evidence[i] = claim;
    if (claim === 2) continue;
    if (prior !== undefined) evidence[prior] = 2;
    owners.set(id, i);
  }
  if (aliases) for (const i of aliases) {
    const owner = owners.get(ids[i])!;
    evidence[i] = items[owner] === items[i] ? evidence[owner] : 2;
  }
  return { ids, evidence };
}

// Run to completion without an await. Recovery updates only the projected
// fields and returns the original row objects to the host for monitoring.
export function foldServiceJob<T extends ServiceJob>(job: T, mode: 'inpaint' | 'restore' | 'upscale') {
  const api = generationRules();
  const restore = mode === 'restore';
  const active: T['items'][number][] = [];
  const claims = restore ? restoreClaims(job.items, api) : undefined;
  const length = header + 2 * capacity;
  pointer ??= api.blood_alloc(length * 4, 16);
  if (!page || page.buffer !== api.memory.buffer) page = new Uint32Array(api.memory.buffer, pointer, length);
  const previous = code(job.status);
  let changed = false;
  let offset = 0;
  do {
    const count = Math.min(capacity, job.items.length - offset);
    for (let i = 0; i < count; i++) {
      const row = job.items[offset + i];
      const slot = header + 2 * i;
      page[slot] = code(row.status);
      if (claims) page[slot + 1] = claims.evidence[offset + i];
    }
    if (!api.jobFold(pointer, header + 2 * count, offset, restore ? 1 : mode === 'upscale' ? 2 : 0,
      previous, +!!job.cancelRequested)) throw new Error('Invalid service job page.');
    if (claims) for (let i = 0; i < count; i++) {
      const row = job.items[offset + i];
      const slot = header + 2 * i;
      const action = page[slot + 1];
      if (!action) continue;
      const status = phases[page[slot]] as Row['status'];
      if (row.status !== status) { changed = true; row.status = status; }
      if (action === 1) {
        const id = claims.ids[offset + i];
        if (id !== row.promptId) { row.promptId = id; changed = true; }
        active.push(row);
      } else if (action === 2) row.error ||= 'Canceled by user.';
      else if (action === 3) row.error = 'Umbra restarted before this sample reached ComfyUI.';
      else if (action === 4) row.error = 'The persisted ComfyUI prompt id is missing.';
      else if (action === 5) row.error = 'The persisted ComfyUI prompt id is duplicated.';
    }
    offset += count;
  } while (offset < job.items.length);
  const completed = page[0], failed = page[1], staging = page[2], live = page[7];
  const status = phases[page[6]] as Phase;
  if (job.total !== offset || job.completed !== completed || job.failed !== failed) changed = true;
  job.total = offset;
  job.completed = completed;
  job.failed = failed;
  if (restore) {
    if (job.status !== status) { job.status = status; changed = true; }
    if (!live && job.cancelRequested) { job.cancelRequested = false; changed = true; }
  }
  return { active, changed, status, live, staging };
}

export { code as servicePhase, hasRecordedMedia as serviceHasMedia };

export function upscaleFault(code: unknown, cancel: boolean, acknowledged: boolean, pending: boolean) {
  const cause = code === 'UPSCALE_PROMPT_MISSING' ? 1 : code === 'UPSCALE_CANCELED' ? 2 : 0;
  const effects = generationRules().jobFault(+cancel, cause, +acknowledged, +pending);
  return { status: (effects & 1 ? 'canceled' : 'failed') as 'canceled' | 'failed', retain: !!(effects & 2) };
}

type ReceiptSource = { fullpath: string; type?: unknown; lastFrameFor?: unknown };
type Owner = { outputOwner?: string; outputMode?: string };

export function outputReceipts<T extends ReceiptSource>(rows: T[], generation: Owner | undefined,
  promptIndex: number, original: boolean) {
  const mode = generation?.outputOwner === 'umbra_ui'
    ? ['none', 'txt2img', 'img2img', 'ref2img'].indexOf(generation.outputMode || '') : 0;
  const seen = new Set<string>();
  const result: { output: T; stamp: boolean; parse: boolean; latest: boolean; primary: boolean; image: boolean; completion: boolean }[] = [];
  for (const output of rows) {
    const path = output.fullpath.trim();
    const extension = extname(path).toLowerCase();
    const key = path.replace(/\\/g, '/');
    const effects = generationRules().jobReceipt(mode, +(promptIndex === 0),
      +/^\.(?:avif|bmp|gif|jpe?g|png|tiff?|webp)$/.test(extension),
      +['.png', '.jpg', '.jpeg'].includes(extension), +original, +!!output.lastFrameFor,
      +(output.type === 'temp' || output.type === 'input'), +(!!key && seen.has(key)));
    if (!(effects & 1)) continue;
    seen.add(key);
    result.push({
      output, stamp: !!(effects & 2), parse: !!(effects & 4), image: !!(effects & 8),
      primary: !!(effects & 16), latest: !!(effects & 32), completion: !!(effects & 64),
    });
  }
  return result;
}
