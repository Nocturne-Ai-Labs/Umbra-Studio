import { generationRules } from './GenerationRules';
import { indexControllerWork } from './Controller';
import {
  queueTargets, queueInFlight, captureQueueControl, getQueueClearFutureKeepIds, queueControlReader,
} from '../PowerPrompterQueueLifecycle';

type Entry = { requestId: string };
type Request = Parameters<typeof queueTargets>[4][number];
type Worker = {
  origin: string; canceled: boolean; activePromptIndex: number; promptIds: readonly string[];
  cancelInFlightPromptIds: ReadonlySet<string>; abortController: AbortController;
};
const capacity = 1024;
let pointer: number | undefined;
const owner = (origin?: string) => origin === 'power_prompter' ? 1 : origin === 'umbra_ui' ? 2 : 0;
const effects = ['skip', 'stop', 'interrupt', 'abort', 'dequeue', 'unconfirmed'] as const;
function samePrompt(row: { index: number; promptId: string }, task: Worker | undefined) {
  const index = task?.activePromptIndex ?? -1;
  return index === row.index && String(task?.promptIds[index] || '').trim() === row.promptId;
}

// Planning is synchronous. Only the owner codes enter the scratch page.
// Never keep a WASM view or reread the old prompt arrays across callbacks.
export function planQueueControl<R extends Request, W extends Entry, T extends Worker>(
  type: 'queue_cancel' | 'queue_clear_future', ui: boolean, ids: string[], active: string,
  requests: readonly R[], work: readonly W[], tasks: ReadonlyMap<string, T>,
  held: (id: string) => boolean, workOrigin: (work: W) => string, paused?: boolean,
) {
  const byId = indexControllerWork(requests);
  const queued = indexControllerWork(work);
  const inspect = queueControlReader();
  const clear = type === 'queue_clear_future';
  const targets = queueTargets(type, ui, ids, active, requests, work, tasks.keys(), inspect);
  const protectedIds = clear ? getQueueClearFutureKeepIds(tasks.keys(), requests, inspect) : [];
  const keep = new Set(protectedIds);
  const resolve = () => {
    if (paused === undefined) return;
    let submitted = false;
    for (const [id, task] of tasks) {
      const index = task.activePromptIndex;
      if (queueInFlight(byId.get(id)?.prompts[index], String(task.promptIds[index] || '').trim(),
        task.canceled, task.abortController.signal.aborted, task.cancelInFlightPromptIds.size > 0)) {
        submitted = true;
        break;
      }
    }
    return captureQueueControl(targets, id => byId.get(id)?.prompts, paused, submitted, inspect);
  };
  const noSubmitted = resolve();
  const api = generationRules();
  pointer ??= api.blood_alloc(capacity * 4, 16);
  const ptr = pointer;
  const rows = targets.map(requestId => {
    const request = byId.get(requestId);
    const task = tasks.get(requestId);
    const item = queued.get(requestId);
    const index = task?.activePromptIndex ?? -1;
    const promptId = String(task?.promptIds[index] || '').trim();
    const flags = owner(request?.origin) | (owner(task?.origin) << 2) | (owner(item && workOrigin(item)) << 4)
      | (+held(requestId) << 6) | (+keep.has(requestId) << 7);
    return { requestId, request, task, item, index, promptId, flags, action: 0 };
  });
  const protectedRows = new Map<string, typeof rows[number]>();
  const other: typeof rows = [];
  const page = new Uint32Array(api.memory.buffer, ptr, capacity);
  for (let offset = 0; offset < rows.length; offset += capacity) {
    const count = Math.min(capacity, rows.length - offset);
    for (let i = 0; i < count; i++) page[i] = rows[offset + i].flags;
    if (!api.controlPlan(ptr, count, +clear, +ui)) throw new Error('Invalid queue control plan.');
    for (let i = 0; i < count; i++) {
      const row = rows[offset + i];
      row.action = page[i] & 7;
      if (page[i] & 8) protectedRows.set(row.requestId, row);
      else if (row.action) other.push(row);
    }
  }
  // Protected order comes from controller rows. Ordinary order comes from
  // the request, live rows, queued work and task keys, in that order.
  const operations: typeof rows = [];
  for (const id of protectedIds) {
    const row = protectedRows.get(id);
    if (row) operations.push(row);
  }
  const ordered = operations.concat(other);
  const captured = indexControllerWork(ordered);
  return {
    operations: ordered,
    reason: clear ? 'clear_future' : 'cancel',
    noSubmitted(affected: readonly string[], canceledBatch: boolean) {
      return noSubmitted?.(affected, canceledBatch) ?? false;
    },
    // A same-id replacement is not among the original clear targets.
    cleared(affected: readonly string[], current: readonly R[], pending: readonly W[], workers: ReadonlyMap<string, T>) {
      const result = new Set(affected);
      for (const row of current) if (captured.get(row.requestId)?.request !== row) result.delete(row.requestId);
      for (const row of pending) if (captured.get(row.requestId)?.item !== row) result.delete(row.requestId);
      for (const [id, task] of workers) {
        const row = captured.get(id);
        if (row?.task !== task || !samePrompt(row, task)) result.delete(id);
      }
      return [...result];
    },
  };
}

export function controlEffect(
  row: { action: number; task?: Worker; index: number; promptId: string; request?: Request },
  current: Worker | undefined, held: boolean, notified = false, request: Request | null | undefined = row.request,
) {
  return effects[generationRules().controlApply(row.action, +notified, +(current === row.task),
    +samePrompt(row, current), +held, +((request ?? undefined) === row.request))] ?? 'skip';
}

export function controlPause(stage: 'idle' | 'defer' | 'clear', current: boolean, paused: boolean,
  facts: { live?: boolean; orphan?: boolean; busy?: boolean; admitting?: boolean }) {
  const effect = generationRules().controlPause({ idle: 1, defer: 2, clear: 3 }[stage], +current, +paused,
    +!!facts.live, +!!facts.orphan, +!!facts.busy, +!!facts.admitting);
  return effect === 5 ? 'release' : effect === 6 ? 'defer' : 'none';
}

const replies = ['none', 'cancel', 'clear', 'drain'] as const;
export function controlReply(current: boolean, paused: boolean,
  facts: { release?: boolean; checkIdle?: boolean; drain?: boolean }) {
  return replies[generationRules().controlReply(+current, +paused, +!!facts.release, +!!facts.checkIdle, +!!facts.drain)] ?? 'none';
}
