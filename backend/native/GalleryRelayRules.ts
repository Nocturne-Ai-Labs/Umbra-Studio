export type GalleryRelayRules = {
  galleryRelayRoute(pointer: number, length: number, method: number): number;
  galleryRelayStep(stage: number, plan: number, post: number, aborted: number, stopped: number,
    current: number, alive: number, suppressed: number, remaining: number, result: number, failures: number): number;
  galleryRelayCache(mode: number, present: number, scoped: number, value: number): number;
  galleryRelaySample(mode: number, current: number, retry: number, issued: number, committed: number): number;
};
