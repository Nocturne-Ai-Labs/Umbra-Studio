export type QueueSubmissionRules = {
  submissionPlacement(value: number, length: number): number;
  submissionChoice(mode: number, stateMode: number, queueSet: number, active: number, workSlot: number,
    wireSlot: number, origin: number, pause: number, paused: number, model: number): number;
  submissionDelay(stage: number, value: number, revision: number, present: number, inherit: number, restored: number): number;
  submissionRows(rows: number, length: number, active: number, limit: number): number;
  submissionOwner(stage: number, own: number, sameGate: number, rejected: number, occupied: number,
    sameHistory: number, gated: number, priority: number): number;
  submissionWait(stage: number, stopped: number, started: number, delay: number, now: number): number;
};
