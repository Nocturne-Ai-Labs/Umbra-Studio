// Synchronous ABI for inpaint decisions that cannot yield between reading
// a job, claiming a prompt or output, and committing the resulting state.
export type InpaintRules = {
  inpaintClaims(mode: number, job: number, cancel: number, ptr: number, length: number): number;
  inpaintLaunch(step: number, cursor: number, job: number, item: number, flags: number): number;
  inpaintWorkflow(free: number, native: number, layout: number): number;
  inpaintDestinations(mode: number, ptr: number, length: number): number;
  inpaintTransition(event: number, job: number, state: number, owner: number, bound: number, prompt: number,
    saved: number, cancel: number, count: number): number;
  inpaintBatch(event: number, job: number, owner: number, cancel: number, busy: number): number;
  inpaintRoute(event: number, job: number, state: number, owner: number, bound: number, prompt: number,
    saved: number, single: number, result: number): number;
  inpaintPreview(job: number, state: number, owner: number, bound: number, detached: number, saved: number,
    cancel: number, prompt: number, source: number, sameRow: number, prior: number, image: number,
    serial: number, previous: number, latest: number): number;
  inpaintSettle(mode: number, prior: number, next: number, live: number, staging: number,
    failed: number, submitted: number): number;
  inpaintCatalog(cached: number, age: number, pending: number, count: number): number;
  inpaintSeed(requested: number, increment: number, samples: number): number;
  inpaintPhase(state: number, now: number, updated: number): number;
  inpaintBudget(length: number, mime: number): number;
  inpaintFrame(event: number, header: number, size: number, embedded: number): number;
};
