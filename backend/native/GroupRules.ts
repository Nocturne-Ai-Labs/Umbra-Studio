// Scalar and bounded-page ABI shared with native/rules/group_edit.blood.
export type GroupRules = {
  groupGuard(stage: number, owner: number, worker: number, queued: number, terminal: number,
    canceled: number, aborted: number, stopped: number, history: number, deleted: number,
    pending: number, failed: number, removing: number, admitting: number, held: number,
    ordering: number, duplicate: number, changed: number): number;
  groupSlots(pointer: number, length: number, offset: number, replacing: number): number;
};
