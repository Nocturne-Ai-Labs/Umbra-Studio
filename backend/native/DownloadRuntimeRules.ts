export interface DownloadRuntimeRules {
  downloadWorker(event: number, disposed: number, current: number, present: number, running: number,
    killed: number, writable: number, waiting: number, exitCode: number): number;
  downloadQueue(pointer: number, length: number, active: number, cancel: number): number;
  downloadHistory(pointer: number, length: number, mode: number): number;
  downloadChunk(read: number, total: number, elapsed: number): number;
  downloadGuard(mode: number, phase: number, valid: number, identity: number, content: number, canonical: number, alias: number): number;
  downloadFinish(pointer: number, length: number, event: number, status: number, result: number, now: number): number;
  downloadHttp(stage: number, scheme: number, original: number, trusted: number, unsafe: number,
    hops: number, status: number, location: number): number;
}
