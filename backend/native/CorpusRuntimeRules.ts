// Synchronous, bounded corpus policy. No database handles or worker streams cross into WASM.
export interface CorpusRuntimeRules {
  corpusLifecycle(op: number, closed: number, current: number, aborted: number, runner: number,
    starting: number, resetting: number, state: number, indexed: number): number;
  corpusWorker(op: number, disposed: number, aborted: number, stopping: number, active: number,
    queued: number, maximum: number, bytes: number): number;
  corpusReply(matched: number, page: number, success: number, valid: number): number;
  corpusQuery(pointer: number, length: number): number;
  corpusMatrixWork(importRows: number, elapsed: number): number;
  corpusTag(pointer: number, length: number): number;
}
