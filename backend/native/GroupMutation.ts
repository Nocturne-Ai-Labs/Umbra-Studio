import { generationRules } from './GenerationRules';

type Prompt = { status: string; promptIndex: number; error?: string };
type Gate = { status: string };
type History = {
  deleted?: boolean; requiredRevisionPending?: boolean; requiredRevisionFailed?: boolean;
  admissionGate?: Gate; requiredRevision?: unknown; promptRemovalEpoch?: number;
};
type Task = { origin?: string; canceled?: boolean; stopAfterCurrent?: boolean; abortController?: AbortController };
type Owner = {
  request?: { origin: string } | null; history?: History; task?: Task | null;
  work?: { admissionGate?: Gate } | null;
};

// Only scalar facts cross the synchronous ABI. Sparse logical indices are
// mapped to dense page positions and never narrowed into a WASM integer.
const header = 7, stride = 6, capacity = 1024, length = header + stride * capacity;
let pointer: number | undefined;
let page: Uint32Array | undefined;
export function mutationRows<T extends Prompt>(
  prompts: readonly T[], mode: 'capture' | 'check' | 'refresh' | 'replay' | 'commit',
  selected?: readonly number[], expected?: ReadonlyMap<number, T>, acknowledged?: ReadonlySet<number>,
) {
  const api = generationRules();
  pointer ??= api.blood_alloc(length * 4, 16);
  if (!page || page.buffer !== api.memory.buffer) page = new Uint32Array(api.memory.buffer, pointer, length);
  const pending = new Map<number, T>(), canceled = new Set<number>();
  const selection = mode === 'commit' ? 2 : expected ? 1 : 0;
  const total = selected?.length ?? prompts.length;
  let offset = 0;
  do {
    const count = Math.min(capacity, total - offset);
    for (let i = 0; i < count; ++i) {
      const index = selected?.[offset + i] ?? offset + i;
      const row = prompts[index];
      const at = header + i * stride;
      page[at] = !row ? 0 : row.status === 'pending' ? 1 :
        row.status === 'running' || row.status === 'submitting' ? 2 : row.status === 'canceled' ? 3 : 4;
      page[at + 1] = +(row?.error === 'removed');
      page[at + 2] = +!!expected?.has(index);
      page[at + 3] = +(expected?.get(index) === row);
      page[at + 4] = +(row?.promptIndex === index);
      page[at + 5] = +!!acknowledged?.has(index);
    }
    if (!api.mutationSelection(pointer, header + count * stride, offset, selection, expected?.size ?? 0)) {
      throw new Error('Invalid queued prompt page.');
    }
    if (mode === 'capture' || mode === 'refresh') {
      for (let i = 0; i < count; ++i) {
        const index = selected?.[offset + i] ?? offset + i;
        const action = page[header + i * stride];
        if (action === 1 && mode === 'capture') pending.set(index, prompts[index]);
        if (action === 2 && mode === 'refresh') canceled.add(prompts[index].promptIndex);
      }
    }
    offset += count;
  } while (offset < total);
  return {
    pending, canceled, firstPending: page[0] - 1, pendingCount: page[1], active: page[2] !== 0,
    removedCount: page[3], changed: !!page[6], replayMiss: !!page[5],
  };
}

const ownership = { plan: 1, held: 2, cleanup: 3, pipeline: 4 } as const;
// Snapshot mutable values, not just object references. A group can complete
// a removal and release the same gate during a pipeline validation await.
export function captureMutationOwner({ request, task, history, work }: Owner) {
  const revision = history?.requiredRevision, epoch = history?.promptRemovalEpoch ?? 0;
  const admission = history?.admissionGate, gate = work?.admissionGate, status = gate?.status;
  const canceled = task?.canceled, stopping = task?.stopAfterCurrent, aborted = task?.abortController?.signal.aborted;
  return (stage: keyof typeof ownership, current: Owner) => {
    const result = generationRules().mutationOwner(ownership[stage], +(current.request === request),
      +(current.history === history), +(current.history?.requiredRevision === revision),
      +((current.history?.promptRemovalEpoch ?? 0) === epoch), +!!current.history?.deleted,
      +((current.task ?? null) === (task ?? null)), +((current.work ?? null) === (work ?? null)),
      +(current.work?.admissionGate === gate), +(current.work?.admissionGate?.status === status),
      +(current.history?.admissionGate === admission),
      +(current.task?.canceled === canceled && current.task?.stopAfterCurrent === stopping
        && current.task?.abortController?.signal.aborted === aborted));
    return result === 1;
  };
}

const origin = (owner?: { origin?: string } | null) => !owner ? 0 : owner.origin === 'power_prompter' ? 1 : 2;
const removalStages = { reserve: 1, validate: 2, write: 3, recover: 4, replay: 5, notify: 6, foreign: 7, enter: 8 } as const;
const removals = ['stale', 'proceed', 'foreign', 'held', 'missing', 'unsaved', 'skip', 'restore',
  'replay', 'remember', 'resume'] as const;
export function mutationRemoval(stage: keyof typeof removalStages, facts: Owner & {
  held?: boolean; same?: boolean; changed?: boolean; count?: number; selected?: boolean;
  applying?: boolean; error?: boolean; pause?: boolean;
}) {
  const { history } = facts;
  return removals[generationRules().mutationRemoval(removalStages[stage], origin(facts.request), origin(facts.task),
    +!!facts.held, +!!history, +!!history?.deleted, +!!history?.requiredRevisionPending, +!!history?.requiredRevisionFailed,
    +!!facts.same, +!!facts.changed, facts.count ?? 0, +!!facts.selected, +!!facts.applying, +!!facts.error, +!!facts.pause)]
    ?? 'stale';
}

const orderStages = { acquire: 1, project: 2, revision: 3, settle: 4, replace: 5 } as const;
const orders = ['reject', 'proceed', 'requests', 'work', 'both', 'require', 'pause',
  'failed', 'partial', 'empty'] as const;
export function mutationOrder(stage: keyof typeof orderStages, facts: {
  global?: boolean; held?: boolean; overlap?: boolean; requests?: boolean; work?: boolean; pp?: boolean;
  history?: boolean; write?: boolean; failed?: boolean; thrown?: boolean; count?: number; same?: boolean;
}) {
  return orders[generationRules().mutationOrder(orderStages[stage], +!!facts.global, +!!facts.held, +!!facts.overlap,
    +!!facts.requests, +!!facts.work, +!!facts.pp, +!!facts.history, +!!facts.write, +!!facts.failed,
    +!!facts.thrown, facts.count ?? 0, +!!facts.same)] ?? 'reject';
}

const transferStages = { admission: 1, commit: 2, recover: 3 } as const;
const transfers = ['stale', 'continue', 'retire', 'rollback', 'release', 'requeue', 'detach', 'accepted'] as const;
export function mutationTransfer(stage: keyof typeof transferStages, facts: {
  count?: number; source?: boolean; worker?: boolean; active?: boolean; durable?: boolean;
  destination: object | null; current?: object | null; history?: History; prior?: History; gate: Gate;
  expected?: { admissionGate?: Gate } | null; queued?: { admissionGate?: Gate } | null; running: boolean;
}) {
  const { destination, current, history, expected, queued, gate } = facts;
  return transfers[generationRules().mutationTransferPlan(transferStages[stage], facts.count ?? 0, +!!facts.source,
    +!!facts.worker, +!!facts.active, +!!facts.durable, +!!expected, +!!queued, +facts.running,
    +!!destination, +!!current, +(current === destination), +!!history, +!!history?.deleted,
    +(history?.admissionGate === gate), +!!facts.prior, +(history === facts.prior), +(queued === expected),
    +(expected?.admissionGate === gate), gate.status === 'pending' ? 1 : gate.status === 'accepted' ? 2 : 0)] ?? 'detach';
}
