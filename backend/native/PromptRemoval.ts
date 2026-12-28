import { generationRules } from './GenerationRules';

export type RemovalEntry = { requestId: string; promptIndices: number[] };
type RawEntry = { requestId?: unknown; promptIndices?: unknown };

// One growable scratch area shared by short, synchronous calls. Never retain
// a view across await, callbacks or other WASM allocations.
let bytes = 0, pointer = 0;
function scratch(required: number) {
  const api = generationRules();
  if (required > bytes) {
    const size = 2 ** Math.ceil(Math.log2(Math.max(1024, required)));
    if (size >= 2 ** 32) throw new RangeError('Prompt selection is too large.');
    pointer = api.blood_alloc(size, 16);
    bytes = size;
  }
  return api;
}

export function normalizeBackendPromptRemovalEntries(data: { promptRemovals?: RawEntry[] } | null): RemovalEntry[] {
  const groups = new Map<string, number[]>();
  for (const row of Array.isArray(data?.promptRemovals) ? data.promptRemovals : []) {
    const requestId = String(row?.requestId || '').trim();
    if (!requestId || !Array.isArray(row?.promptIndices)) continue;
    const values = groups.get(requestId) ?? [];
    for (const index of row.promptIndices) if (typeof index === 'number') values.push(index);
    if (values.length) groups.set(requestId, values);
  }
  const selected: RemovalEntry[] = [];
  for (const [requestId, indices] of groups) {
    const api = scratch(indices.length * 16);
    const page = new Float64Array(api.memory.buffer, pointer, indices.length * 2);
    page.set(indices);
    const count = api.removalIndices(pointer, page.length);
    if (count < 0 || count > indices.length) throw new Error('Invalid removal selection.');
    if (count) selected.push({ requestId, promptIndices: Array.from(page.subarray(0, count)) });
  }
  return selected.sort((a, b) => a.requestId.localeCompare(b.requestId));
}

type Owners = { request?: object; history?: object; task?: object; work?: object };
type References = { [K in keyof Owners]: WeakRef<object> };
const weak = (owner?: object) => owner && new WeakRef(owner);
const identity = (prior?: WeakRef<object>, current?: object) =>
  current ? prior?.deref() === current ? 1 : 3 : prior ? 2 : 0;

export function captureRemovalOwners(entries: readonly RemovalEntry[], lookup: (id: string) => Owners) {
  const refs = new Map<string, References>();
  for (const { requestId } of entries) {
    const owner = lookup(requestId);
    refs.set(requestId, {
      request: weak(owner.request), history: weak(owner.history), task: weak(owner.task), work: weak(owner.work),
    });
  }
  return refs;
}

export function removalOwnersMatch(owners: ReadonlyMap<string, References>, lookup: (id: string) => Owners,
  stage: 'acquire' | 'retry') {
  const api = generationRules();
  for (const [id, prior] of owners) {
    const current = lookup(id);
    if (!api.removalLifecycle(stage === 'acquire' ? 1 : 2, identity(prior.request, current.request),
      identity(prior.history, current.history), identity(prior.task, current.task),
      identity(prior.work, current.work), 0, 0, 0)) return false;
  }
  return true;
}

export function pruneRemovalReceipts<T extends { expiresAt: number }>(cache: Map<string, T>, now: number,
  insert?: string) {
  const api = scratch((cache.size + 1) * 8);
  const page = new Float64Array(api.memory.buffer, pointer, cache.size + 1);
  let i = 1;
  for (const entry of cache.values()) page[i++] = entry.expiresAt;
  if (!api.removalCache(pointer, page.length, now, +(insert !== undefined && !cache.has(insert)))) {
    throw new Error('Invalid removal cache.');
  }
  i = 1;
  for (const key of cache.keys()) if (page[i++]) cache.delete(key);
  return page[0];
}

type Prompt = { status: string; error?: string };
type Worker = { removedPromptIndices: Set<number> };
export function trackRemoval<T extends Prompt>(indices: readonly number[], pending: ReadonlyMap<number, T>,
  task: Worker | null) {
  const markers = task?.removedPromptIndices;
  const prior = new Set<number>();
  if (markers) for (const index of indices) if (markers.has(index)) prior.add(index);
  const applied = new Map<number, T>();

  function inspect(rows: T[], worker: Worker | undefined, restore: boolean) {
    const stride = 7, capacity = 1024;
    const api = scratch((1 + capacity * stride) * 4);
    const page = new Uint32Array(api.memory.buffer, pointer, 1 + capacity * stride);
    const owner = !markers ? 0 : worker === task && worker?.removedPromptIndices === markers ? 1 : 2;
    let offset = 0;
    do {
      const count = Math.min(capacity, indices.length - offset);
      for (let i = 0; i < count; ++i) {
        const index = indices[offset + i], row = rows[index], at = 1 + stride * i;
        page[at] = +pending.has(index);
        page[at + 1] = +(!!row && row === applied.get(index));
        page[at + 2] = +(row?.status === 'canceled');
        page[at + 3] = +(row?.error === 'removed');
        page[at + 4] = +!row;
        page[at + 5] = +prior.has(index);
        page[at + 6] = +!!markers?.has(index);
      }
      if (!api.removalRecovery(pointer, 1 + count * stride, offset, owner, +restore)) {
        throw new Error('Invalid prompt removal page.');
      }
      if (restore) for (let i = 0; i < count; ++i) {
        const action = page[1 + i * stride], index = indices[offset + i];
        if (action & 1) rows[index] = pending.get(index)!;
        if (action & 2) markers!.delete(index);
      }
      offset += count;
    } while (offset < indices.length);
    return page[0] === 0;
  }

  return {
    applied,
    restore: (rows: T[], worker?: Worker) => inspect(rows, worker, true),
    commit(rows: T[], worker: Worker | undefined, held: boolean, queued: boolean) {
      return { valid: inspect(rows, worker, false), held, queued };
    },
  };
}

export function finishRemoval(history: { promptRemovalPending?: boolean; promptRemovalEpoch?: number },
  epoch: number | undefined, owns: boolean, gate: boolean) {
  const action = generationRules().removalLifecycle(3, 0, 0, 0, 0,
    +(!!history.promptRemovalPending && history.promptRemovalEpoch === epoch), +owns, +gate);
  return { clear: !!(action & 1), flush: !!(action & 2), release: !!(action & 4) };
}

type Applied = { affectedRequestIds: string[]; removedRequestIds: string[]; promptRemovals: RemovalEntry[] };
type Receipt = Applied & { error?: string; failedRequestId?: string; partial?: boolean };
type Outcome = { applied: Applied; commit?: { valid: boolean; held: boolean; queued: boolean } }
  | { error: unknown; requestId?: string };
export function settleRemovalReceipt(result: Receipt, outcome: Outcome) {
  const success = 'applied' in outcome;
  const commit = success ? outcome.commit : undefined;
  const action = generationRules().removalReceipt(result.affectedRequestIds.length,
    success ? outcome.applied.affectedRequestIds.length : 0, +!success,
    +!!commit, +!!commit?.held, +!!commit?.valid, +!!commit?.queued);
  if (!success && (action & 8)) {
    result.error = String(outcome.error instanceof Error ? outcome.error.message : outcome.error);
    if (outcome.requestId) result.failedRequestId = outcome.requestId;
    result.partial = !!(action & 16);
  }
  if (success && (action & 1)) {
    // Avoid argument-count limits for a large batch of non-history groups.
    for (const id of outcome.applied.affectedRequestIds) result.affectedRequestIds.push(id);
    for (const id of outcome.applied.removedRequestIds) result.removedRequestIds.push(id);
    for (const row of outcome.applied.promptRemovals) result.promptRemovals.push(row);
  }
  return { detached: !!(action & 4), refresh: !!(action & 2) };
}
