export interface CanvasCutoutRules {
  canvasCutoutRequest(state: number, count: number, id: number, length: number,
    cancel: number, now: number, active: number, duplicate: number, aborted: number): number;
  canvasCutoutProbe(commit: number, now: number, expires: number, pending: number, available: number): number;
  canvasCutoutWorker(state: number, event: number, aborted: number, signalFailed: number, failed: number): number;
  canvasCutoutStep(phase: number, current: number, aborted: number, size: number, read: number, observed: number,
    provider: number, providerLength: number, mask: number, maskLength: number): number;
}
