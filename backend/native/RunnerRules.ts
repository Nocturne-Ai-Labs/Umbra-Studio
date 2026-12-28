export type RunnerRules = {
  runnerAdmission(stage: number, canceled: number, aborted: number, stopped: number, removed: number,
    interrupt: number, outside: number, stale: number, changed: number, blocked: number, paused: number,
    durable: number, invalid: number, official: number, replace: number, session: number, pinned: number,
    running: number, pending: number, same: number, verified: number): number;
  runnerSettlement(stage: number, known: number, duplicate: number, canceled: number, aborted: number,
    stopAll: number, interrupted: number, extended: number, available: number, preview: number, failed: number,
    stale: number, sent: number, success: number, outputs: number, required: number): number;
  runnerTerminal(pointer: number, length: number, stage: number, stale: number, stop: number,
    canceled: number, aborted: number, interrupt: number, marker: number, reason: number): number;
  runnerPrepare(restored: number, distinct: number, official: number): number;
  runnerProgress(pointer: number, length: number, outcome: number, position: number, extended: number,
    stale: number, canceled: number, interrupted: number): number;
  runnerOutput(stage: number, stale: number, settlement: number, publish: number, folder: number,
    frame: number, video: number, review: number): number;
  runnerReceipts(pointer: number, length: number, offset: number, total: number): number;
};
