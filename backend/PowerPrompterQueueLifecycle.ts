import { generationRules } from './native/GenerationRules';
import { controllerView, type ControllerOrder } from './native/Controller';

type PromptState = { status: string; promptId?: string; promptIndex?: number; updatedAt?: number };
type RequestState = { requestId: string; status: string; prompts: readonly PromptState[] };

// Codes at the queue.blood boundary. Zero is an unknown state. The distinct
// interrupted-with-id code protects in-flight work during clear-future.
const phases = ['', 'pending', 'submitting', 'running', 'completed', 'failed', 'canceled', 'interrupted'] as const;
const codes = Object.assign(Object.create(null), Object.fromEntries(phases.map((phase, i) => [phase, i]))) as Record<string, number>;
const header = 12;
const capacity = 4096;
let pointer: number | undefined;
let page: Uint32Array | undefined;

function scan(prompts: readonly PromptState[], prior = '') {
  const api = generationRules();
  pointer ??= api.blood_alloc((capacity + header) * 4, 16);
  if (!page || page.buffer !== api.memory.buffer) {
    page = new Uint32Array(api.memory.buffer, pointer, capacity + header);
  }
  // No await, nested callback or prompt content enters the page. Only the
  // counters and one-based offsets in the header survive between chunks.
  let updatedAt = 0;
  let offset = 0;
  do {
    const count = Math.min(capacity, prompts.length - offset);
    for (let j = 0; j < count; ++j) {
      const prompt = prompts[offset + j];
      page[header + j] = prompt.status === 'interrupted' && prompt.promptId ? 8 : codes[prompt.status] ?? 0;
      updatedAt = Math.max(updatedAt, Number(prompt.updatedAt) || 0);
    }
    if (!api.scanQueue(pointer, header + count, offset, codes[prior] ?? 0)) throw new Error('Invalid queue page');
    offset += count;
  } while (offset < prompts.length);
  return {
    completed: page[0], failed: page[1], canceled: page[2],
    activeIndex: prompts[page[8] - 1]?.promptIndex ?? 0,
    rank: page[9], phase: page[10], keep: !!page[11], updatedAt,
  };
}

export function hasLivePowerPrompterQueuePrompts(prompts: readonly PromptState[] | null | undefined) {
  return !!prompts && scan(prompts).rank < 3;
}

// One synchronous control can ask for liveness, protection, and submission
// evidence from the same prompts. Never reuse this reader after a mutation.
export function queueControlReader() {
  const snapshots = new Map<readonly PromptState[], ReturnType<typeof scan>>();
  return (prompts: readonly PromptState[]) => {
    let snapshot = snapshots.get(prompts);
    if (!snapshot) {
      snapshot = scan(prompts);
      snapshots.set(prompts, snapshot);
    }
    return snapshot;
  };
}

export function getQueueClearFutureKeepIds(
  activeTaskIds: Iterable<string>, requests: readonly { requestId: string; prompts: readonly PromptState[] }[], inspect = scan,
) {
  const tasks = new Set(activeTaskIds);
  return [...new Set(requests.filter(row => tasks.has(row.requestId) && inspect(row.prompts).keep).map(row => row.requestId))];
}

export function isPowerPrompterQueueControllerTerminalStatus(status: unknown) {
  return !!generationRules().queueTerminal(codes[String(status || '').trim()]);
}

const retentionCapacity = 1024;
let retentionPointer: number | undefined;

export function retainedQueueRequests<T extends RequestState>(
  requests: T[], held: (id: string) => boolean, age?: (row: T) => number, editing?: (id: string) => boolean,
) {
  if (!requests.length) return [];
  const rules = generationRules();
  const width = Math.min(requests.length, retentionCapacity);
  const ptr = retentionPointer ??= rules.blood_alloc(retentionCapacity * 16, 16);
  const states = new Uint32Array(rules.memory.buffer, ptr, width);
  const inspect = new Uint8Array(requests.length);
  const recent = new Set<string>();
  let count = 0;
  for (let end = requests.length; end > 0; end -= width) {
    const start = Math.max(0, end - width);
    for (let i = start; i < end; ++i) states[i - start] = codes[requests[i].status] ?? 0;
    count = rules.queueRetentionPlan(ptr, end - start, +!!age, count);
    for (let i = start; i < end; ++i) {
      const action = states[i - start];
      if (action === 1) recent.add(requests[i].requestId);
      if (action === 2) inspect[i] = 1;
    }
  }

  // Stage callback results outside WASM. A nested retention call or
  // memory growth must not clobber an unfinished page.
  let facts: Float64Array | undefined;
  for (let start = 0; start < requests.length; start += width) {
    const end = Math.min(start + width, requests.length);
    let used = 0;
    for (let i = start; i < end; ++i) {
      if (!inspect[i]) continue;
      const row = requests[i];
      if (recent.has(row.requestId)) {
        inspect[i] = 0;
        continue;
      }
      facts ??= new Float64Array(width * 2);
      facts[used++] = +held(row.requestId) | (+!!editing?.(row.requestId) << 1);
      facts[used++] = age?.(row) ?? Infinity;
    }
    if (!used || !facts) continue;
    const page = new Float64Array(rules.memory.buffer, ptr, used);
    page.set(facts.subarray(0, used));
    if (!rules.queueRetentionPage(ptr, used)) throw new Error('Invalid retention page');
    let at = 0;
    for (let i = start; i < end; ++i) {
      if (inspect[i]) {
        inspect[i] = +!page[at];
        at += 2;
      }
    }
  }
  return requests.filter((_, i) => !inspect[i]);
}

export function projectQueue<T extends RequestState>(
  requests: readonly T[], hidden: (id: string) => boolean, order?: ControllerOrder,
) {
  const rows = requests.map(row => {
    const { phase, rank, completed, failed, canceled, activeIndex, updatedAt } = scan(row.prompts, row.status);
    return { row, phase, rank, completed, failed, canceled, activeIndex, updatedAt,
      status: phases[phase] as Exclude<typeof phases[number], '' | 'submitting'> };
  });
  return { rows, ...controllerView(rows, hidden, order) };
}

type Command = 'queue_cancel' | 'queue_clear_future' | 'queue_interrupt_active';

export function queueTargets(
  command: Command, ui: boolean, ids: string[], active: string,
  requests: readonly (RequestState & { origin: string })[], queued: readonly { requestId: string }[], tasks: Iterable<string>, inspect = scan,
) {
  const source = generationRules().queueSource(command === 'queue_cancel' ? 1 : command === 'queue_clear_future' ? 2 : 3,
    +ui, +!!ids.length, +!!active);
  switch (source) {
    case 1: return ids;
    case 2: return [active];
    case 3: return [...tasks];
    case 4: return requests.filter(row => row.origin === 'umbra_ui' && inspect(row.prompts).rank < 3).map(row => row.requestId);
    case 5: return [...new Set([...ids, ...requests.filter(row => inspect(row.prompts).rank < 3)
      .map(row => row.requestId), ...queued.map(row => row.requestId), ...tasks])];
    default: return [];
  }
}

export function queueInFlight(prompt: PromptState | undefined, promptId: string, canceled: boolean, aborting: boolean, canceling: boolean) {
  return !!generationRules().queueInFlight(codes[prompt?.status ?? ''], +!!promptId, +canceled, +aborting, +canceling);
}

// Read before applying a cancellation. The cancellation may resume the
// controller or replace prompt rows. Only its result is read afterwards.
export function captureQueueControl(
  ids: readonly string[], promptsFor: (id: string) => readonly PromptState[] | undefined, paused: boolean, inFlight: boolean, inspect = scan,
) {
  const live: string[] = [];
  let pendingOnly = true;
  for (const id of ids) {
    const prompts = promptsFor(id);
    if (!prompts) continue;
    const { rank } = inspect(prompts);
    if (rank < 3) live.push(id);
    if (rank === 1) pendingOnly = false;
  }
  return (affected: readonly string[], canceledBatch: boolean) => {
    const canceled = new Set(affected);
    return !!generationRules().noSubmitted(+paused, +inFlight, +!!live.length, +pendingOnly, +canceledBatch,
      +live.every(id => canceled.has(id)));
  };
}

export function placeAddedGroup<T extends { requestId: string }>(
  rows: T[], sourceId: string, previous: number, addedId: string, activeWorker = false,
  plan?: { remove: number; current: number; added: number },
) {
  // A transfer validates both collections before altering either one.
  // Its insertion coordinates already account for source retirement.
  if (plan && plan.remove >= 0) rows.splice(plan.remove, 1);
  const current = plan?.current ?? rows.findIndex(row => row.requestId === sourceId);
  const added = plan?.added ?? rows.findIndex(row => row.requestId === addedId);
  const slot = generationRules().groupPlacement(current, previous, added, rows.length, +activeWorker);
  if (slot >= 0) rows.splice(slot, 0, rows.splice(added, 1)[0]);
}

type PauseTask = {
  activePromptIndex: number;
  abortController: AbortController;
  canceled: boolean;
  cancelInFlightPromptIds: { size: number };
};
type PausePrompt = { status?: string; interruptionDrainConfirmed?: boolean };

export function blocksPauseRelease(
  task: PauseTask, request: { prompts: readonly PausePrompt[] } | null | undefined, defer = false,
) {
  const prompt = request?.prompts[task.activePromptIndex];
  return !!generationRules().pauseBlocker(codes[prompt?.status ?? ''], +(prompt?.interruptionDrainConfirmed === true),
    +(task.canceled || task.abortController.signal.aborted), +!request, +(task.cancelInFlightPromptIds.size > 0), +defer);
}

export function pauseSettlement(patch: PausePrompt, pending: number | null, epoch: number) {
  return generationRules().pauseSettlement(codes[patch.status ?? ''], +(patch.interruptionDrainConfirmed === true),
    +(pending !== null), +(pending === epoch));
}
