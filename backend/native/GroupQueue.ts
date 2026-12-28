import { generationRules } from './GenerationRules';

// Queue objects never cross this boundary. Numerical facts and exact old
// indices use one reusable page. Perform conversions before touching it.
const capacity = 1024, width = 7, size = capacity * width;
let pointer: number | undefined, page: Float64Array | undefined;
function buffer() {
  const api = generationRules();
  pointer ??= api.blood_alloc(size * 8, 16);
  if (!page || page.buffer !== api.memory.buffer) page = new Float64Array(api.memory.buffer, pointer, size);
  return { pointer, page, api };
}

type Fields = Record<string, any>;
type Row = { promptIndex: number; seed: number; setId: number; generation?: unknown };
type History = {
  initialCommit?: unknown; requiredRevision?: unknown; deleted?: boolean; admissionGate?: { status: string };
};
export function groupFields(kind: 'add' | 'replace', raw: Fields, nested: Fields, source: Fields) {
  const bits = generationRules().groupChoice(+(kind === 'replace'), +!!raw.mode, +!!nested.mode, +!!source.mode,
    +(raw.activeSetId != null), +(nested.activeSetId != null), +(source.activeSetId != null),
    +(raw.editorSnapshot != null), +(nested.editorSnapshot != null));
  const values = [{ mode: 'selected' } as Fields, raw, nested, source];
  return {
    mode: values[bits & 3].mode,
    activeSetId: values[(bits >>> 2) & 3].activeSetId,
    editor: values[(bits >>> 4) & 3].editorSnapshot,
  };
}

export function incomingGroupColumns(fields: Fields, slots: number | readonly number[], activeSetId: unknown,
  limit: number, replacement?: { generations: unknown[]; seeds: string[]; base: unknown },
  labels: 'edit' | 'submission' = 'edit') {
  const count = typeof slots === 'number' ? slots : slots.length;
  const sets = Array.isArray(fields.promptSetIds) ? fields.promptSetIds : null;
  const styles = Array.isArray(fields.promptStyleNames) ? fields.promptStyleNames : [];
  const folders = Array.isArray(fields.promptOutputSubfolders) ? fields.promptOutputSubfolders : [];
  const controls = Array.isArray(fields.generationByPrompt) ? fields.generationByPrompt : null;
  const fallback = sets ? 0 : Number(activeSetId);
  const promptSetIds = new Array<number>(count);
  const promptOutputSubfolders = new Array<string>(count);
  const promptStyleNames = new Array<string>(count);
  const generations = new Array<unknown>(count);
  for (let i = 0; i < count; ++i) {
    const index = typeof slots === 'number' ? i : slots[i];
    promptSetIds[i] = sets ? Number(sets[index]) : 0;
    // Submission preserves explicit values such as 0 and false, but a
    // missing row must not become a literal "undefined" or "null" folder.
    const style = styles[index], folder = folders[index];
    promptStyleNames[i] = String(labels === 'submission' ? style ?? '' : style || '').trim();
    promptOutputSubfolders[i] = String(labels === 'submission' ? folder ?? '' : folder || '').trim();
    generations[i] = replacement ? replacement.generations[i] : controls?.[index];
  }
  const { api, pointer, page } = buffer();
  for (let offset = 0; offset < count; offset += capacity) {
    const n = Math.min(capacity, count - offset);
    for (let i = 0; i < n; ++i) {
      const j = offset + i, at = i * width;
      page[at] = promptSetIds[j];
      // An explicit add column preserves even a null slot. A replacement
      // with a missing row inherits its normalized base generation.
      page[at + 1] = replacement ? +(generations[j] != null) : +!!controls;
      page[at + 6] = +!!replacement?.seeds[j];
    }
    if (!api.groupProjection(pointer, n * width, replacement ? 2 : 1, offset, limit, +!!sets,
      fallback, +(activeSetId != null))) throw new Error('Invalid queue group columns.');
    for (let i = 0; i < n; ++i) {
      const j = offset + i, at = i * width;
      promptSetIds[j] = page[at];
      if (page[at + 1] === 4) generations[j] = replacement ? replacement.base : fields.generation;
      if (page[at + 3] && replacement) replacement.seeds[j] = promptSetIds[j] + ':' + j;
    }
  }
  return { promptSetIds, promptOutputSubfolders, promptStyleNames, generations };
}

type Generation = { seed: number };
export function groupGenerationRows(kind: 'locked' | 'order' | 'refresh', rows: readonly Row[],
  task: readonly Generation[] | undefined, previous: readonly unknown[] | undefined, fallback: unknown, limit: number) {
  const stage = kind === 'locked' ? 3 : kind === 'order' ? 4 : 5;
  const generations = new Array<unknown>(rows.length);
  const promptSetIds = stage === 5 ? [] : new Array<number>(rows.length);
  const { api, pointer, page } = buffer();
  for (let offset = 0; offset < rows.length; offset += capacity) {
    const n = Math.min(capacity, rows.length - offset);
    for (let i = 0; i < n; ++i) {
      const row = rows[offset + i], index = row.promptIndex, at = i * width;
      const current = task?.[index];
      page[at] = row.setId;
      page[at + 1] = +(row.generation != null);
      page[at + 2] = +(current != null);
      page[at + 3] = +(previous?.[index] != null);
      page[at + 4] = row.seed;
      page[at + 5] = stage === 3 ? (current ?? fallback as Generation)?.seed ?? 0 : 0;
    }
    if (!api.groupProjection(pointer, n * width, stage, offset, limit, 1, 0, 0)) {
      throw new Error('Invalid queue group generation page.');
    }
    for (let i = 0; i < n; ++i) {
      const j = offset + i, row = rows[j], index = row.promptIndex, at = i * width;
      const origin = page[at + 1], seed = page[at + 2];
      if (stage !== 5) promptSetIds[j] = page[at];
      if (origin === 5) {
        generations[j] = { ...(fallback && typeof fallback === 'object' ? fallback : {}), seed: row.seed };
      } else {
        const selected = origin === 1 ? row.generation : origin === 2 ? task?.[index] : origin === 3 ? previous?.[index] : fallback;
        generations[j] = stage === 3 ? { ...(selected as Generation), seed } : selected;
      }
    }
  }
  return { generations, promptSetIds };
}

export function stagedGroupRemoval(indices: readonly number[], proposed: readonly number[], markers?: ReadonlySet<number>) {
  if (indices.length !== proposed.length) return null;
  const preserved = new Set<number>();
  const { api, pointer, page } = buffer();
  for (let offset = 0; offset < indices.length; offset += capacity) {
    const n = Math.min(capacity, indices.length - offset);
    for (let i = 0; i < n; ++i) {
      const index = indices[offset + i];
      page[3 * i] = index;
      page[3 * i + 1] = proposed[offset + i];
      page[3 * i + 2] = +!!markers?.has(index);
    }
    if (!api.groupPermutation(pointer, 3 * n, 1, 0, 0, 0)) return null;
    if (markers) for (let i = 0; i < n; ++i) {
      if (page[3 * i + 1]) preserved.add(page[3 * i]);
    }
  }
  return preserved;
}

export function queuedGroupPermutation(state: Fields | undefined, order: readonly number[]) {
  const entries = state?.promptEntries, seeds = state?.promptSeedGroupIds, inputs = state?.generationByPrompt;
  const output: Fields = {};
  const { api, pointer, page } = buffer();
  for (let offset = 0; offset < order.length; offset += capacity) {
    const n = Math.min(capacity, order.length - offset);
    for (let i = 0; i < n; ++i) page[2 * i] = order[offset + i];
    if (!api.groupPermutation(pointer, 2 * n, 0, +Array.isArray(entries), +Array.isArray(seeds), +Array.isArray(inputs))) {
      throw new Error('Invalid queued group permutation.');
    }
    if (!page[1]) return null;
    for (let i = 0; i < n; ++i) {
      const mask = page[2 * i + 1], index = page[2 * i];
      if (mask & 1) (output.promptEntries ??= []).push(entries[index] ?? null);
      if (mask & 2) (output.promptSeedGroupIds ??= []).push(seeds[index]);
      if (mask & 4) (output.generationByPrompt ??= []).push(inputs[index]);
    }
  }
  return order.length ? output : null;
}

export function groupInput(kind: 'add' | 'replace', raw: unknown, request?: { origin: string } | null) {
  const status = generationRules().groupAdmission(kind === 'add' ? 1 : 6, +(!!raw && typeof raw === 'object'),
    +!!request, +(request?.origin === 'power_prompter'), 0, 0);
  if (status === 2) throw new Error('New queue group payload is required.');
  if (status === 3) throw new Error('The source queue group is no longer available in the backend queue. Reopen the queue editor from the current Queue Manager state.');
  if (status === 4) throw new Error('The source queue group has no durable Power Prompter history.');
  return status === 1;
}

export function groupTarget(id: string, duplicate: boolean, count: number) {
  switch (generationRules().groupAdmission(2, +!!id, +duplicate, count, 0, 0)) {
    case 1: return;
    case 5: throw new Error('New queue group request id is required.');
    case 6: throw new Error('Duplicate backend queue request id (' + id + ') is already queued.');
    default: throw new Error('The new group has no queueable prompts.');
  }
}

export function groupReceipt(request: object, history: History | undefined, gate: { status: string }) {
  const initial = history?.initialCommit;
  return (released: boolean, current: object | null | undefined, active: History | undefined) =>
    generationRules().groupAdmission(released ? 4 : 3, +(request === current),
      +(!!active && active === history && !active.deleted), +(!!initial && initial === active?.initialCommit),
      +(gate === active?.admissionGate), gate.status === 'pending' ? 1 : gate.status === 'accepted' ? 2 : 0) === 1;
}

export function groupReorderOwner(powerPrompter: boolean, prior?: History) {
  const gate = prior?.admissionGate;
  return (current: History | undefined, write: unknown) => generationRules().groupAdmission(5,
    +powerPrompter, +(!!current && prior === current && !current.deleted), +(gate === current?.admissionGate),
    +(!!write && write === current?.requiredRevision), +(gate?.status !== 'rejected')) === 1;
}
