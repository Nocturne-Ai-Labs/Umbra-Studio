import { generationRules } from './GenerationRules';

// One reusable page of integer facts. Strings, work objects, sockets and
// promise identities stay in the host. No callbacks while a page is live.
const capacity = 1024;
const header = 12;
const stride = 6;
let pointer: number | undefined;
let page: Uint32Array | undefined;

function scratch() {
  const api = generationRules();
  const length = header + capacity * stride;
  pointer ??= api.blood_alloc(length * 4, 16);
  if (!page || page.buffer !== api.memory.buffer) page = new Uint32Array(api.memory.buffer, pointer, length);
  return { api, pointer, page };
}

export function indexControllerWork<T extends { requestId: string }>(rows: readonly T[]) {
  const byId = new Map<string, T>();
  for (const row of rows) if (!byId.has(row.requestId)) byId.set(row.requestId, row);
  return byId;
}

type Group = { requestId: string; origin?: string; dispatchDelayMs?: number };
export type ControllerOrder = {
  workers: Iterable<string>;
  queued: Iterable<string>;
  admissions: number;
  fallback: number;
};

function orderOf(ids?: Iterable<string>) {
  const result = new Map<string, number>();
  if (ids) for (const id of ids) if (!result.has(id)) result.set(id, result.size + 1);
  return result;
}

export function controllerView<T extends Group>(
  rows: readonly { row: T; rank: number; phase: number }[], hidden: (id: string) => boolean, order?: ControllerOrder,
) {
  const workers = orderOf(order?.workers);
  const queued = orderOf(order?.queued);
  const visibleRequests: T[] = [];
  const excluded = rows.map(({ row }) => hidden(row.requestId));
  const { api, pointer, page } = scratch();
  // Offsets are one-based. Carry the first 12 words across page boundaries.
  let offset = 0;
  do {
    const count = Math.min(capacity, rows.length - offset);
    for (let i = 0; i < count; ++i) {
      const { row, rank, phase } = rows[offset + i];
      const at = header + stride * i;
      page[at] = rank;
      page[at + 1] = phase;
      page[at + 2] = +excluded[offset + i];
      page[at + 3] = +(row.origin === 'power_prompter');
      page[at + 4] = workers.get(row.requestId) ?? 0;
      page[at + 5] = queued.get(row.requestId) ?? 0;
    }
    if (!api.controllerView(pointer, header + count * stride, offset, order?.admissions ?? 0)) {
      throw new Error('Invalid controller projection.');
    }
    for (let i = 0; i < count; ++i) {
      if (page[header + stride * i]) visibleRequests.push(rows[offset + i].row);
    }
    offset += count;
  } while (offset < rows.length);
  const active = rows[page[1] - 1]?.row;
  const selected = rows[(page[2] || page[4]) - 1]?.row;
  return {
    active, visibleRequests,
    visibleActiveRequest: page[2] ? visibleRequests.find(row => row.requestId === selected.requestId) : selected,
    live: !!page[5], canLoad: !!page[11],
    delay: rows[page[7] - 1]?.row.dispatchDelayMs ?? rows[page[9] - 1]?.row.dispatchDelayMs
      ?? rows[page[10] - 1]?.row.dispatchDelayMs ?? order?.fallback ?? 0,
  };
}

type State = 'pending' | 'accepted' | 'rejected';
type Gate = { status: State };
export function controllerStart(
  pp: boolean, previous: Group | undefined, preserve: boolean | undefined,
  history: { admissionGate?: Gate } | undefined, gate: Gate | undefined,
) {
  const status = (history ? history.admissionGate : pp ? gate : undefined)?.status;
  const bits = generationRules().controllerStart(+pp, +!!previous, +(previous?.dispatchDelayMs != null),
    +(preserve === true), +!!history, +(status === 'pending' || status === 'rejected'));
  return {
    replace: !!(bits & 1), preserve: !!(bits & 2),
    delay: bits & 4 ? previous!.dispatchDelayMs : bits & 8 ? undefined : 0,
    initialize: !!(bits & 16), publish: !!(bits & 32),
  };
}

export function initialControllerRows(count: number, removed?: ReadonlySet<number>) {
  if (!removed?.size) return;
  const result = new Uint8Array(count);
  const { api, pointer, page } = scratch();
  for (let offset = 0; offset < count; offset += capacity) {
    const size = Math.min(capacity, count - offset);
    for (let i = 0; i < size; ++i) page[i] = +removed.has(offset + i);
    if (!api.controllerRows(pointer, size, 1, 0, 0)) throw new Error('Invalid initial controller rows.');
    result.set(page.subarray(0, size), offset);
  }
  return result;
}

export function controllerRemoval({
  request, task, plan,
}: {
  request?: { prompts: readonly { status: string }[] } | null;
  task?: { prompts: readonly unknown[] } | null;
  plan: { remove: readonly number[]; finished: boolean };
}) {
  const mask = new Uint8Array(plan.remove.length);
  const { api, pointer, page } = scratch();
  let action = 0;
  for (let offset = 0; offset < mask.length; offset += capacity) {
    const size = Math.min(capacity, mask.length - offset);
    for (let i = 0; i < size; ++i) {
      const index = plan.remove[offset + i];
      const prompt = request?.prompts[index];
      page[i] = prompt ? +(prompt.status === 'pending') : index >= 0 && index < (task?.prompts.length ?? 0) ? 2 : 0;
    }
    action = api.controllerRows(pointer, size, 2, +!!task, +plan.finished);
    if (!action) throw new Error('Queue changed before prompt removal could be applied.');
    mask.set(page.subarray(0, size), offset);
  }
  return { mask, finished: action === 2 };
}

type Admission = { canceled?: boolean; sourceWs: unknown; batchRequestId: string; groupRequestIds: readonly string[] };
export function controllerBatch<T extends Admission>(
  admissions: Iterable<T>, clear: boolean, ws: unknown, batch: string, ids: ReadonlySet<string>,
) {
  const pending = Array.from(admissions);
  const selected: T[] = [];
  const { api, pointer, page } = scratch();
  let decision = 0;
  let offset = 0;
  do {
    const count = Math.min(capacity, pending.length - offset);
    for (let i = 0; i < count; ++i) {
      const row = pending[offset + i];
      let hits = 0;
      if (ids.size) for (const id of row.groupRequestIds) if (ids.has(id)) ++hits;
      page[i * 4] = +!!row.canceled;
      page[i * 4 + 1] = +(row.sourceWs === ws && row.batchRequestId === batch);
      page[i * 4 + 2] = hits;
      page[i * 4 + 3] = row.groupRequestIds.length;
    }
    decision = api.controllerBatch(pointer, count * 4, +clear, batch.length);
    if (decision < 0) return { error: decision === -2 ? 'invalid' : 'partial' } as const;
    for (let i = 0; i < count; ++i) if (page[i * 4]) selected.push(pending[offset + i]);
    offset += count;
  } while (offset < pending.length);
  return { selected, clear: decision === 2 || decision === 4, named: decision >= 3 } as const;
}

export function controllerGate(stage: 'release' | 'reject' | 'discard' | 'delete' | 'publish', gate: Gate,
  facts: { history?: { admissionGate?: Gate }; work?: boolean; foreign?: boolean; running?: boolean;
    created?: boolean; current?: boolean } = {}) {
  return !!generationRules().controllerGate(
    { release: 1, reject: 2, discard: 3, delete: 4, publish: 5 }[stage],
    { pending: 1, accepted: 2, rejected: 3 }[gate.status],
    +!!facts.history, +(facts.history?.admissionGate === gate), +!!facts.work, +!!facts.foreign,
    +!!facts.running, +!!facts.created, +!!facts.current,
  );
}

type Worker = { canceled: boolean; abortController: AbortController; stopAfterCurrent?: boolean };
const pauseActions = ['ready', 'cancel', 'resume', 'announce', 'sleep'] as const;
export function controllerResume(task: Worker, stale: boolean, paused: boolean, blocked: boolean, announced: boolean) {
  return pauseActions[generationRules().controllerPause(1, +paused, +blocked, +announced,
    +(task.canceled || task.abortController.signal.aborted), +stale, +!!task.stopAfterCurrent, 0, 0, 0, 0)];
}

const markerActions = ['invalid', 'cancel', 'retry', 'pause', 'missing', 'ready', 'wait', 'revision', 'write', 'stop'] as const;
export function controllerMarker(stage: 'read' | 'revision' | 'written' | 'error', task: Worker,
  facts: { stale: boolean; request: boolean; history: boolean; current: boolean; revision: boolean;
    epoch: boolean; removing: boolean }) {
  return markerActions[generationRules().controllerMarker(
    { read: 1, revision: 2, written: 3, error: 4 }[stage],
    +(task.canceled || task.abortController.signal.aborted), +facts.stale, +facts.request,
    +facts.history, +facts.current, +facts.revision, +facts.epoch, +facts.removing, +!!task.stopAfterCurrent,
  )];
}
