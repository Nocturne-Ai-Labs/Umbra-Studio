export interface PreviewRules {
  previewMagic(ptr: number, length: number, paint: number): number;
  previewFormat(event: number, header: number, signature: number, paint: number): number;
  previewBudget(size: number, mime: number): number;
  previewAction(ptr: number, length: number, done: number): number;
  previewDelay(current: number, closed: number, canceled: number, aborted: number, pending: number, prior: number): number;
  previewStep(value: number): number;
}
