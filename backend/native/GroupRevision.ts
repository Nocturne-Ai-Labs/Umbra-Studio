import { generationRules } from './GenerationRules';

// Identity comparisons stay on the owning turn. The page never retains
// prompt text, work objects, sockets or promises across callbacks or I/O.
const capacity = 1024, size = capacity * 7;
let base: number | undefined;
let view: Uint32Array | undefined;
function scratch() {
  const api = generationRules();
  base ??= api.blood_alloc(size * 4, 16);
  if (!view || view.buffer !== api.memory.buffer) view = new Uint32Array(api.memory.buffer, base, size);
  return { api, page: view, pointer: base };
}

type Prompt = { promptIndex: number; status: string; error?: string };
type Layout = { locked: readonly number[]; holes: readonly number[]; keep: readonly number[] };
type Fields = { generationByPrompt?: unknown; promptEntries?: unknown; promptSeedGroupIds?: unknown };

export function revisionLayout<T extends Prompt>(previous: readonly T[], plan: Layout, text: readonly string[],
  fields: Fields, now: number) {
  const invalid = () => new Error('The queue changed during replacement. Refresh Queue Manager and try again.');
  const prefix = plan.locked.length;
  if (prefix > previous.length || plan.keep.length > text.length || plan.holes.length > prefix) throw invalid();
  const holes = new Uint8Array(prefix);
  for (const i of plan.holes) {
    if (!Number.isSafeInteger(i) || i < 0 || i >= prefix || holes[i]) throw invalid();
    holes[i] = 1;
  }
  const locked = new Array<T>(prefix);
  const generations = new Array<unknown>(plan.keep.length);
  const entries = new Array<Record<string, unknown> | null>(plan.keep.length);
  const seeds = new Array<string>(plan.keep.length);
  const inputs = Array.isArray(fields.generationByPrompt) ? fields.generationByPrompt : [];
  const metadata = Array.isArray(fields.promptEntries) ? fields.promptEntries : [];
  const groups = Array.isArray(fields.promptSeedGroupIds) ? fields.promptSeedGroupIds : [];
  const length = prefix + plan.keep.length;
  // String conversion precedes the page walk. Avoid invoking application
  // code or sharing a scratch view during generation normalization.
  const named = plan.keep.map(index => String(groups[index] || '').trim());
  const { api, page, pointer } = scratch();
  for (let offset = 0; offset < length; offset += capacity) {
    const count = Math.min(capacity, length - offset);
    for (let i = 0; i < count; ++i) {
      const position = offset + i;
      const at = i * 7;
      if (position < prefix) {
        const row = previous[plan.locked[position]];
        page[at] = +!!row;
        page[at + 1] = +(position === 0 || row?.promptIndex > previous[plan.locked[position - 1]]?.promptIndex);
        page[at + 2] = +(row?.status === 'pending');
        page[at + 3] = holes[position];
      } else {
        const j = position - prefix;
        const index = plan.keep[j];
        const entry = metadata[index];
        page[at] = +(Number.isSafeInteger(index) && index >= 0 && index < text.length);
        page[at + 1] = +(j === 0 || index > plan.keep[j - 1]);
        page[at + 2] = +!!text[index];
        page[at + 3] = 0;
        page[at + 4] = +(inputs[index] != null);
        page[at + 5] = +(!!entry && typeof entry === 'object');
        page[at + 6] = +!!named[j];
      }
    }
    if (!api.revisionLayout(pointer, count * 7, offset, prefix)) throw invalid();
    for (let i = 0; i < count; ++i) {
      const position = offset + i;
      const action = page[i * 7];
      if (action & 4) {
        const j = position - prefix;
        const source = plan.keep[j];
        generations[j] = action & 8 ? inputs[source] : undefined;
        entries[j] = action & 16 ? metadata[source] : null;
        seeds[j] = action & 32 ? named[j] : '';
      } else {
        const prior = previous[plan.locked[position]];
        locked[position] = action === 2 ? { ...prior, status: 'canceled', error: 'removed', updatedAt: now } : prior;
      }
    }
  }
  return { locked, entries, generations, seeds };
}

const columns = ['promptSetIds', 'promptStyleNames', 'promptOutputSubfolders', 'promptEntries',
  'promptSeedGroupIds', 'generationByPrompt'] as const;
export function revisionColumns(state: Record<string, unknown>, input: unknown, kept: number,
  slots: readonly number[]) {
  if (!Array.isArray(input) || input.length === kept) return state;
  if (slots.length !== kept || slots.some((index, i) =>
    !Number.isSafeInteger(index) || index < 0 || index >= input.length || (i > 0 && index <= slots[i - 1]))) {
    throw new Error('The new group prompt selection changed during validation.');
  }
  const arrays = columns.map(name => state[name]);
  const { api, page, pointer } = scratch();
  for (let i = 0; i < columns.length; ++i) {
    const values = arrays[i];
    page[i] = Array.isArray(values) ? values.length : 0;
  }
  if (!api.revisionColumns(pointer, columns.length, input.length, kept)) throw new Error('Invalid group columns.');
  const next = { ...state };
  for (let i = 0; i < columns.length; ++i) {
    const values = arrays[i];
    if (page[i] && Array.isArray(values)) next[columns[i]] = slots.map(index => values[index]);
  }
  return next;
}

type History = { requiredRevision?: unknown; deleted?: boolean; admissionGate?: { status: string } };
type Owner = { request?: object | null; history?: History; task?: { prompts: readonly string[] };
  work?: { prompts: readonly string[] } };
const decisions = ['stale', 'confirm', 'pause'] as const;
export function captureRevisionOwner(prior: Owner) {
  const gate = prior.history?.admissionGate;
  return (current: Owner, write: unknown, failed = false) => {
    const history = current.history;
    return decisions[generationRules().revisionOwnerCheck(+failed, +!!current.request, +(prior.request === current.request),
      +!!prior.task, +!!current.task, +(current.task === prior.task), +!!prior.work,
      +(prior.work?.prompts === current.task?.prompts),
      +(!!history && history === prior.history), +(!!write && history?.requiredRevision === write),
      +!!history?.deleted, +(gate === history?.admissionGate), +(gate?.status === 'rejected'))] ?? 'stale';
  };
}

export function revisionRestore<T extends Prompt>(
  rows: T[], indices: readonly number[], original: ReadonlyMap<number, T>, applied: ReadonlyMap<number, T>,
  owned: boolean, markers?: Set<number>, prior?: ReadonlySet<number>,
) {
  const { api, page, pointer } = scratch();
  let restored = false;
  for (let offset = 0; offset < indices.length; offset += capacity) {
    const count = Math.min(capacity, indices.length - offset);
    for (let i = 0; i < count; ++i) {
      const index = indices[offset + i], row = rows[index], at = i * 4;
      page[at] = +(applied.get(index) === row);
      page[at + 1] = +(row?.status === 'canceled');
      page[at + 2] = +(row?.error === 'removed');
      page[at + 3] = +!!prior?.has(index);
    }
    if (!api.revisionRestore(pointer, count * 4, +owned, +!!markers)) throw new Error('Invalid restore page.');
    for (let i = 0; i < count; ++i) {
      const action = page[i * 4];
      if (!action) continue;
      const index = indices[offset + i];
      rows[index] = original.get(index)!;
      if (action === 2) markers?.delete(index);
      restored = true;
    }
  }
  return restored;
}

export function revisionTransfer(stage: 'plan' | 'write', count: number, same: boolean) {
  return !!generationRules().revisionTransfer(stage === 'plan' ? 1 : 2, count, +same, 0, 0, 0);
}

const recoveries = { stale: 0, continue: 1, retire: 2, rollback: 3, release: 4, requeue: 5, detach: 6, accepted: 7 } as const;
export function revisionRecovery(recovery: keyof typeof recoveries, durable: boolean, applied: boolean) {
  const flags = generationRules().revisionTransfer(3, 0, 0, +durable, +applied, recoveries[recovery]);
  return {
    restore: !!(flags & 1), unlink: !!(flags & 2), reject: !!(flags & 4), rollback: !!(flags & 8),
    requeue: !!(flags & 16), release: !!(flags & 32), drain: !!(flags & 64), confirm: !!(flags & 128),
  };
}
