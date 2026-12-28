export type ModelIntakeRules = {
  modelIntakePath(ptr: number, len: number, origin: number, unsafe: number): number;
  modelIntakeStage(stage: number, a: number, b: number, c: number): number;
  modelCatalogPage(stage: number, kind: number, status: number, fallback: number, remaining: number): number;
  modelCatalogRetry(attempt: number, status: number, delay: number, after: number): number;
  modelTransferStep(done: number, size: number, read: number, total: number): number;
  modelTransferWrite(offset: number, count: number, length: number): number;
  modelTransferRetry(copy: number, fallback: number, collision: number, owned: number, aborted: number): number;
  modelTransferJob(stage: number, current: number, a: number, b: number, c: number): number;
};
