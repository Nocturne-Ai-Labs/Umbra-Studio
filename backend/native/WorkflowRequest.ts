import { generationRules } from './GenerationRules';
import { pipelineBatch } from './PipelineQueue';

const capacity = 256;
let pointer: number | undefined;
function scratch() {
  const api = generationRules();
  pointer ??= api.blood_alloc(capacity * 8 * 4, 16);
  return { api, pointer };
}

export function normalizePowerPrompterQueueRequestOrigin(value: unknown): 'power_prompter' | 'umbra_ui' {
  const text = String(value || '').trim();
  const { api, pointer } = scratch();
  const units = new Uint16Array(api.memory.buffer, pointer, 16);
  const count = Math.min(text.length, units.length);
  for (let i = 0; i < count; ++i) units[i] = text.charCodeAt(i);
  return api.workflowOrigin(pointer, count) ? 'umbra_ui' : 'power_prompter';
}

// Marshal at most two checkbox prefixes. Preserve duplicates and the
// first-pass nonempty fact independently of the eventual expansion text.
function lines(input: unknown, twice: boolean, dedupe: boolean, selected?: number[]) {
  const prompts: string[] = [];
  let present = false;
  if (!Array.isArray(input)) return { prompts, present };
  const seen = dedupe ? new Set<string>() : null;
  const text: string[] = [];
  for (let offset = 0; offset < input.length; offset += capacity) {
    const count = Math.min(capacity, input.length - offset);
    for (let i = 0; i < count; i++) text[i] = String(input[offset + i] || '').trim();
    const { api, pointer } = scratch();
    const page = new Uint32Array(api.memory.buffer, pointer, count * 8);
    for (let i = 0; i < count; i++) {
      const at = i * 8;
      const value = text[i];
      const end = value.slice(0, 3).indexOf(']') + 1;
      const start = end ? value.length - value.slice(end).trimStart().length : 0;
      for (let j = 0; j < 3; j++) {
        page[at + j] = value.charCodeAt(j);
        page[at + j + 3] = value.charCodeAt(start + j);
      }
      page[at + 6] = start;
      page[at + 7] = value.length;
    }
    if (!api.workflowPrompt(pointer, page.length, +twice)) throw new Error('Invalid workflow prompt page.');
    for (let i = 0; i < count; i++) {
      if (!page[i * 8]) continue;
      present = true;
      const value = text[i].slice(page[i * 8 + 1]).trimStart();
      if (!value || seen?.has(value)) continue;
      seen?.add(value);
      selected?.push(offset + i);
      prompts.push(value);
    }
  }
  return { prompts, present };
}

// Edits compact parallel metadata by the same positions as the first
// prompt pass. Repeated text is intentional and keeps distinct metadata.
export function groupPromptLines(input: unknown) {
  const slots: number[] = [];
  const { prompts } = lines(input, false, false, slots);
  return { prompts, slots };
}

export function sanitizePrompterPromptLines(input: unknown, options?: { dedupe?: boolean }): string[] {
  return lines(input, false, options?.dedupe !== false).prompts;
}

export function prepareWorkflowRequest(data: any, randomId: () => string) {
  const { prompts, present } = lines(data?.prompts, true, false);
  const wireId = String(data?.requestId || (present ? randomId() : ''));
  const requestId = wireId.trim();
  const result = generationRules().workflowPrepare(0, +present, +!!requestId, 0, 0, 0);
  const error = result === 2 ? '' : result === 0 ? 'No prompts provided for queue request.' : 'Invalid queue request id.';
  return { wireId, requestId, prompts, error };
}

export function prepareWorkflowGroups(groups: readonly any[], mode: unknown) {
  const prepared: Array<{ requestId: string; mode: string; prompts: string[]; state: any }> = [];
  const { workflowPrepare } = generationRules();
  for (const group of groups) {
    const requestId = String(group?.requestId || '').trim();
    const own = String(group?.mode || '').trim();
    const fallback = group?.mode ? '' : String(mode || '').trim();
    const { prompts, present } = lines(group?.prompts, true, false);
    const result = workflowPrepare(1, +present, +!!requestId, +!!group?.mode, +!!own, +!!fallback);
    if (result < 3) continue;
    prepared.push({
      requestId, mode: result === 4 ? own : result === 5 ? fallback : 'prompt', prompts,
      state: group?.state && typeof group.state === 'object' ? group.state : {},
    });
  }
  return prepared;
}

export function hasPrompterQueueWildcardReferences(prompts: unknown, state: any) {
  const prompt = Array.isArray(prompts) && prompts.some(value => String(value || '').includes('__'));
  const token = !prompt && Array.isArray(state?.promptEntries) && state.promptEntries.some((entry: any) =>
    Array.isArray(entry?.tokens) && entry.tokens.some((row: any) => String(row?.text || '').includes('__')));
  return generationRules().workflowStep(0, 0, 0, 0, +prompt, +token) === 1;
}

type Admission = { canceled: boolean } | null;
export function workflowResume<T>(result: T, sentinel: symbol, admission: Admission, aggregate: true): result is Exclude<T, symbol | undefined>;
export function workflowResume<T>(result: T, sentinel: symbol, admission?: Admission): result is Exclude<T, symbol>;
export function workflowResume(result: unknown, sentinel: symbol, admission?: Admission, aggregate = false) {
  return generationRules().workflowStep(aggregate ? 2 : 1, +!!admission?.canceled, +(result === sentinel), +!result, 0, 0) === 3;
}

const decisions = ['empty', 'incompatible', 'duplicate', 'validate', 'direct', 'gated'] as const;
type Scan = Parameters<typeof pipelineBatch>;

// Sample occupancy in the caller's continuation. No promise may interleave
// a competing request between this scan and the insertion loop.
export function workflowPreflight(groups: Scan[0], occupancy: Scan[1], validation?: Scan[2], single?: { origin: unknown }) {
  const { duplicates, incompatible } = pipelineBatch(groups, occupancy, validation);
  const batch = !single;
  const ui = !batch && normalizePowerPrompterQueueRequestOrigin(single.origin) === 'umbra_ui';
  const code = generationRules().workflowCommit(+batch, +!validation, groups.length, +(incompatible >= 0), duplicates.size, +ui);
  const action = decisions[code];
  if (!action) throw new Error('Invalid workflow preflight result.');
  return { action, duplicates, incompatible };
}

type Owned<G> = { admissionGate?: G };
export function insertWorkflow<G extends object>(gate: G | null, requestId: string, enqueue: () => boolean,
  queue: readonly (Owned<G> & { requestId: string })[], history: { get(id: string): Owned<G> | undefined }) {
  let inserted = false;
  let threw = false;
  let failure: unknown;
  try {
    inserted = enqueue();
  } catch (error) {
    threw = true;
    failure = error;
  }
  const ownWork = !!(threw && gate && queue.some(work => work.admissionGate === gate && work.requestId === requestId));
  const ownHistory = !!(threw && gate && !ownWork && history.get(requestId)?.admissionGate === gate);
  const action = generationRules().workflowInsert(+!!gate, +inserted, +threw, +ownWork, +ownHistory);
  if (action === 2) throw failure;
  return {
    accepted: action === 1 || action === 3,
    error: action === 1 ? null : action === 0 ? new Error('Backend queue request ' + requestId + ' could not be enqueued.')
      : failure || new Error('Backend queue admission failed.'),
  };
}
