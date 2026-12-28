export interface LastFrameRules {
  lastFrameEvidence(scope: number, facts: number): number;
  lastFrameFormat(tail: number, length: number, output: number): number;
  lastFrameOwner(phase: number, facts: number, subscribers: number): number;
  lastFrameStep(code: number, length: number, cursor: number, success: number, suffix: number, capacity: number): number;
  lastFrameReceipt(header: number, length: number): number;
  lastFrameExit(code: number, signalFailed: number, aborted: number, expired: number, spawnFailed: number): number;
}
