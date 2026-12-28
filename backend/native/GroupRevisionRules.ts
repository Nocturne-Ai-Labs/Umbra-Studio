export type GroupRevisionRules = {
  revisionLayout(pointer: number, length: number, offset: number, locked: number): number;
  revisionColumns(pointer: number, length: number, raw: number, kept: number): number;
  revisionOwnerCheck(failed: number, request: number, same: number, previous: number, task: number,
    retained: number, work: number, prompts: number, history: number, revision: number, deleted: number,
    gate: number, rejected: number): number;
  revisionRestore(pointer: number, length: number, source: number, worker: number): number;
  revisionTransfer(stage: number, count: number, same: number, durable: number, applied: number,
    recovery: number): number;
};
