import { generationRules } from './GenerationRules';

type Prompt = { status: string; promptId?: string; completedAt?: number };
type Owner = { origin: string };
type Request = Owner & { prompts: readonly Prompt[] };
type Work = { requestId: string; queuePlacement?: string; data?: { queuePlacement?: unknown } };
type Worker = Owner & {
  canceled: boolean; abortController: AbortController; stopAfterCurrent: boolean;
  interruptCurrentRequested: boolean;
};
type InterruptTask = Worker & {
  activePromptIndex: number; promptIds: readonly string[]; interruptedPromptIndices: ReadonlySet<number>;
  cancelInFlightPromptIds: Set<string>;
};
const states = ['', 'pending', 'submitting', 'running', 'completed', 'failed', 'canceled', 'interrupted'] as const;
const codes = new Map<string, number>(states.map((state, index) => [state, index]));
const owner = (origin?: string) => origin === 'power_prompter' ? 1 : origin === 'umbra_ui' ? 2 : 0;
const priority = (value: unknown) => {
  const placement = String(value ?? '').trim();
  return placement === 'interrupt' ? 1 : placement === 'next' ? 2 : 3;
};

// No prompt text, endpoint, or ID crosses the WASM boundary. Each scratch
// page lives only within a synchronous call, never across an await.
const capacity = 2048;
let pointer: number | undefined;
let page: Uint32Array | undefined;
function scratch() {
  const api = generationRules();
  pointer ??= api.blood_alloc((capacity + 1) * 4, 16);
  if (!page || page.buffer !== api.memory.buffer) page = new Uint32Array(api.memory.buffer, pointer, capacity + 1);
  return { api, pointer, page };
}

export function queueInsertSlot(rows: readonly Work[], id: string, placement: string, task: boolean, request: boolean, rejected: boolean) {
  const { api, pointer, page } = scratch();
  const rank = priority(placement);
  let offset = 0;
  do {
    const count = Math.min(capacity, rows.length - offset);
    for (let i = 0; i < count; i++) {
      const row = rows[offset + i];
      page[1 + i] = row.requestId === id ? 0 : priority(row.queuePlacement ?? row.data?.queuePlacement);
    }
    if (!api.queueInsert(pointer, count + 1, offset, rank, +!!id, +task, +request, +rejected)) return -1;
    offset += count;
  } while (offset < rows.length);
  return page[0] ? page[0] - 1 : rows.length;
}

const commands = { cancel: 1, stopAll: 2, protect: 3, clear: 4, emergency: 5, remaining: 6 } as const;
const controls = ['skip', 'stop', 'interrupt', 'abort', 'dequeue', 'finish', 'blocked', 'live'] as const;
export function queueControlAction(command: keyof typeof commands, facts: {
  request?: Owner | null; live?: boolean; task?: Worker; queuedOwner?: string; held?: boolean;
  history?: { requiredRevisionPending?: boolean; requiredRevisionFailed?: boolean };
}) {
  const { task, history } = facts;
  const code = generationRules().queueControl(commands[command], owner(facts.request?.origin), +!!facts.live,
    owner(task?.origin), owner(facts.queuedOwner), +!!facts.held, +!!history?.requiredRevisionPending,
    +!!history?.requiredRevisionFailed, +!!task?.canceled, +!!task?.abortController.signal.aborted);
  return controls[code] ?? 'skip';
}

const historyActions = ['defer', 'merge', 'replace', 'dedupe', 'write'] as const;
export function queueHistoryAction(
  history: { promptRemovalPending?: boolean; requiredRevisionPending?: boolean; requiredRevisionFailed?: boolean },
  previews: unknown[] | Promise<unknown[]> | undefined, forcePromptRemoval: boolean,
) {
  const preview = !previews ? 0 : Array.isArray(previews) && !previews.length ? 1 : 2;
  const code = generationRules().queueHistoryProgress(+!!history.promptRemovalPending, +!!forcePromptRemoval,
    +!!history.requiredRevisionPending, +!!history.requiredRevisionFailed, preview);
  return historyActions[code] ?? 'defer';
}

const interruptStages = { placement: 1, stopAll: 2, direct: 3, commit: 4, mark: 5, abort: 6 } as const;
const interrupts = ['skip', 'send', 'wait', 'timeout', 'unconfirmed', 'commit'] as const;
export function queueInterruptAction(stage: keyof typeof interruptStages, task: InterruptTask, request: Request | null | undefined,
  index: number, id: string, changed = false, withdrawn = false, expired = false) {
  const prompt = request?.prompts[index];
  const code = generationRules().queueInterrupt(interruptStages[stage], owner(request?.origin),
    codes.get(prompt?.status ?? '') ?? 0, +!!id, +(!prompt?.promptId || prompt.promptId === id),
    +task.interruptedPromptIndices.has(index), +task.cancelInFlightPromptIds.has(id),
    +task.canceled, +task.abortController.signal.aborted,
    +(changed || task.activePromptIndex !== index || String(task.promptIds[index] || '').trim() !== id),
    +withdrawn, +expired);
  return interrupts[code] ?? 'skip';
}

// Check before resolving the endpoint, before sending, and after the reply.
// Reservation begins on the synchronous send turn. A hard cancel during
// endpoint resolution must remain free to target the submitted ID.
export async function sendQueueInterrupt(
  stage: 'direct' | 'stopAll' | 'placement', task: InterruptTask, index: number, id: string,
  io: {
    current: () => InterruptTask | undefined; request: () => Request | null | undefined;
    endpoint: () => Promise<string>; send: (url: string, id: string) => Promise<boolean>;
    commit: () => boolean; withdrawn?: () => boolean;
  },
) {
  const valid = () => queueInterruptAction(stage, task, io.request(), index, id,
    io.current() !== task, io.withdrawn?.()) === 'send';
  if (!valid()) return 'stale';
  const url = await io.endpoint();
  if (!valid()) return 'stale';
  task.cancelInFlightPromptIds.add(id);
  try {
    if (!await io.send(url, id)) return 'miss';
  } finally {
    task.cancelInFlightPromptIds.delete(id);
  }
  // Withdrawal after sending cannot reverse a confirmed cancellation.
  if (queueInterruptAction('commit', task, io.request(), index, id, io.current() !== task) !== 'commit') return 'changed';
  return io.commit() ? 'done' : 'changed';
}

const dispatchStages = { delay: 1, compiled: 2 } as const;
const actions = ['ready', 'cancel', 'stop', 'skip', 'interrupt', 'recompile'] as const;
export function queueDispatchAction(stage: keyof typeof dispatchStages, task: Worker & {
  removedPromptIndices: ReadonlySet<number>; prompts: readonly unknown[];
}, index: number, facts: { workerChanged: boolean; rowChanged?: boolean }) {
  const code = generationRules().queueDispatch(dispatchStages[stage], +task.canceled, +task.abortController.signal.aborted,
    +task.stopAfterCurrent, +task.removedPromptIndices.has(index), +task.interruptCurrentRequested, +(index >= task.prompts.length),
    +facts.workerChanged, +!!facts.rowChanged, 0, 0, 0, 0);
  return actions[code] ?? 'cancel';
}

export function queueTerminalRows<T extends Prompt>(rows: readonly T[], terminal: string, now: number, error?: string): T[] {
  const { api, pointer, page } = scratch();
  const status = terminal === 'stop' ? 0 : codes.get(terminal) ?? 255;
  const next = new Array<T>(rows.length);
  for (let offset = 0; offset < rows.length; offset += capacity) {
    const count = Math.min(capacity, rows.length - offset);
    for (let i = 0; i < count; i++) page[i] = codes.get(rows[offset + i].status) ?? 0;
    if (!api.queueRows(pointer, count, status)) throw new Error('Invalid terminal queue page.');
    for (let i = 0; i < count; i++) {
      const prompt = rows[offset + i];
      const outcome = states[page[i]];
      next[offset + i] = !outcome ? prompt : outcome === 'completed'
        ? { ...prompt, status: outcome, completedAt: prompt.completedAt || now, updatedAt: now }
        : { ...prompt, status: outcome, error, completedAt: now, updatedAt: now };
    }
  }
  return next;
}
