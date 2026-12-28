// Synchronous service-only policy. The shared job reducer remains in JobState.
export type UpscaleRules = {
  mediaCancelStep(ptr: number, length: number, event: number, now: number, earliest: number,
    count: number, active: number, flags: number): number;
  mediaCancelPrune(ptr: number, length: number, now: number): number;
  mediaStagePath(ptr: number, length: number): number;
  upscaleGate(event: number, first: number, second: number, third: number, fourth: number): number;
  upscaleStep(event: number, job: number, item: number, current: number, bound: number,
    prompt: number, saved: number, canceled: number, flag: number, count: number): number;
  upscaleLifecycle(job: number, item: number, age: number): number;
  upscaleInventory(ptr: number, length: number, mode: number, offset: number, now: number): number;
  upscaleProgress(event: number, value: number, first: number, second: number): number;
  upscaleSource(role: number, count: number, index: number, bytes: number, present: number,
    supported: number, seen: number, staged: number): number;
};
