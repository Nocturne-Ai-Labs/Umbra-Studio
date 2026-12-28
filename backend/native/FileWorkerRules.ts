export const enum ScanDispatch {
  Write = 1, Transfer = 2, Progressive = 4, Immediate = 8, CancelListing = 16, CancelTransfer = 32,
}

export type FileWorkerRules = {
  fsWorkerRows(pointer: number, words: number, route: number, now: number): number;
  fsWorkerPaths(input: number, bytes: number, slots: number, words: number, output: number, capacity: number): number;
  fsWorkerCursor(stage: number, flags: number, count: number): number;
  fsTransferBatch(pointer: number, words: number, event: number, lane: number, units: number): number;
  fsWorkerProgress(stage: number, flags: number): number;
  fsScanLane(write: number, busy: number): number;
  fsScanInvalidate(pointer: number, words: number): number;
  fsScanPage(pointer: number, count: number): number;
  fsScanAction(op: number, flags: number, value: number): number;
  fsWorkerPlan(pointer: number, count: number): number;
  fsRetry(pointer: number, count: number, attempt: number, limit: number, link: number): number;
  fsOperation(moving: number, cloud: number, exact: number): number;
  fsIdentity(phase: number, inode: number, mode: number, content: number, directory: number): number;
  fsAdvance(remaining: number, requested: number): number;
};
