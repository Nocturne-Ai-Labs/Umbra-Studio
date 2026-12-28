// ABI for native/rules/queue_runtime.blood.
export type QueueRuntimeRules = {
  queueInsert(pointer: number, length: number, offset: number, priority: number, named: number,
    worker: number, controller: number, rejected: number): number;
  queueControl(command: number, owner: number, live: number, worker: number, queued: number,
    held: number, pending: number, failed: number, canceled: number, aborted: number): number;
  queueInterrupt(stage: number, owner: number, state: number, known: number, matching: number,
    interrupted: number, busy: number, canceled: number, aborted: number, changed: number,
    withdrawn: number, expired: number): number;
  queueDispatch(stage: number, canceled: number, aborted: number, stopped: number, removed: number,
    interrupt: number, outside: number, workerChanged: number, rowChanged: number,
    blocked: number, paused: number, durable: number, changed: number): number;
  queueHistoryProgress(removing: number, forced: number, pending: number, failed: number, preview: number): number;
  queueRows(pointer: number, length: number, status: number): number;
};
