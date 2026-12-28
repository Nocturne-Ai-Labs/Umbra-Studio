export type GroupMutationRules = {
  removalIndices(pointer: number, length: number): number;
  removalRecovery(pointer: number, length: number, offset: number, worker: number, restore: number): number;
  removalLifecycle(stage: number, request: number, history: number, task: number, work: number,
    held: number, valid: number, gate: number): number;
  removalReceipt(previous: number, affected: number, failed: number, durable: number,
    held: number, valid: number, queued: number): number;
  removalCache(pointer: number, length: number, now: number, incoming: number): number;
  mutationSelection(pointer: number, length: number, offset: number, mode: number, expected: number): number;
  mutationOwner(stage: number, request: number, history: number, revision: number, epoch: number,
    deleted: number, task: number, work: number, gate: number, gateState: number, historyGate: number,
    taskState: number): number;
  mutationRemoval(stage: number, owner: number, worker: number, held: number, history: number,
    deleted: number, pending: number, failed: number, same: number, changed: number, count: number,
    selected: number, applying: number, error: number, pause: number): number;
  mutationOrder(stage: number, globalOrder: number, held: number, overlap: number, requests: number,
    work: number, pp: number, history: number, write: number, failed: number, thrown: number, count: number,
    same: number): number;
  mutationTransferPlan(stage: number, count: number, source: number, worker: number, active: number,
    durable: number, available: number, queued: number, running: number, destination: number, current: number,
    same: number, history: number, deleted: number, owner: number, prior: number, matched: number,
    work: number, gate: number, state: number): number;
};
