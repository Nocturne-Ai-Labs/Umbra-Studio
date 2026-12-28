import { generationRules } from './GenerationRules';

type History = {
  deleted?: boolean; requiredRevisionPending?: boolean; requiredRevisionFailed?: boolean;
  promptRemovalPending?: boolean; admissionGate?: { status: string };
};
type Worker = { canceled?: boolean; stopAfterCurrent?: boolean; abortController?: AbortController };
type GroupFacts = {
  request?: { origin: string } | null; task?: Worker; queued?: boolean; terminal?: boolean;
  history?: History; held?: boolean; ordering?: boolean; duplicate?: boolean; changed?: boolean;
};
const stages = {
  reserve: 1, order: 2, history: 3, replace: 4, replaceApply: 5, move: 6, moveApply: 7, pipeline: 8,
} as const;
const results = ['ready', 'stale', 'missing', 'pending', 'failed', 'duplicate', 'busy'] as const;

export function groupGuard(stage: keyof typeof stages, facts: GroupFacts) {
  const { request, task, history } = facts;
  const code = generationRules().groupGuard(stages[stage],
    request ? (request.origin === 'power_prompter' ? 1 : 2) : 0, +!!task, +!!facts.queued, +!!facts.terminal,
    +!!task?.canceled, +!!task?.abortController?.signal.aborted, +!!task?.stopAfterCurrent,
    +!!history, +!!history?.deleted, +!!history?.requiredRevisionPending, +!!history?.requiredRevisionFailed,
    +!!history?.promptRemovalPending, +(history?.admissionGate?.status === 'pending'),
    +!!facts.held, +!!facts.ordering, +!!facts.duplicate, +!!facts.changed);
  return results[code] ?? 'stale';
}

type Slot = { promptIndex: number; status: string };
type SlotOwner = {
  removedPromptIndices: ReadonlySet<number>;
  interruptedPromptIndices: ReadonlySet<number>;
  activePromptIndex: number;
};
const rows = 2048, width = 5, header = 2;
let pointer: number | undefined;
let page: Uint32Array | undefined;

// Existing references are host-owned. Blood only sees cursor matches and
// state flags, so even sparse logical IDs need no integer narrowing.
export function groupSlots(mode: 'order' | 'replace', prompts: readonly Slot[], activeIndex: number, task?: SlotOwner) {
  const api = generationRules();
  pointer ??= api.blood_alloc((rows * width + header) * 4, 16);
  if (!page || page.buffer !== api.memory.buffer) page = new Uint32Array(api.memory.buffer, pointer, rows * width + header);
  const removed = new Set<number>(), interrupted = new Set<number>(), canceled = new Set<number>();
  let offset = 0;
  do {
    const count = Math.min(rows, prompts.length - offset);
    for (let i = 0; i < count; i++) {
      const row = prompts[offset + i], slot = header + i * width;
      page[slot] = +(row.promptIndex === activeIndex);
      page[slot + 1] = +(row.promptIndex === task?.activePromptIndex);
      page[slot + 2] = +!!task?.removedPromptIndices.has(row.promptIndex);
      page[slot + 3] = +!!task?.interruptedPromptIndices.has(row.promptIndex);
      page[slot + 4] = +(row.status === 'canceled');
    }
    if (!api.groupSlots(pointer, header + count * width, offset, +(mode === 'replace'))) throw new Error('Invalid group edit page.');
    for (let i = 0; i < count; i++) {
      const slot = header + i * width;
      if (page[slot]) removed.add(page[slot] - 1);
      if (page[slot + 1]) interrupted.add(page[slot + 1] - 1);
      if (page[slot + 2]) canceled.add(page[slot + 2] - 1);
    }
    offset += count;
  } while (offset < prompts.length);
  return {
    activeIndex: page[0] ? page[0] - 1 : activeIndex,
    workerIndex: page[1] ? page[1] - 1 : task?.activePromptIndex ?? -1,
    removed, interrupted, canceled,
  };
}
