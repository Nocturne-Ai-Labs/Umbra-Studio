export interface GalleryLifecycleRules {
  galleryLifecycleOwnership(shutdown: number, desired: number, epoch: number, capturedEpoch: number,
    requestEpoch: number, revision: number, capturedRevision: number, sameHandle: number,
    captured: number, occupied: number, pidMatches: number): number;
  galleryLifecycleStart(stage: number, current: number, same: number, alive: number, healthy: number,
    occupied: number, entry: number, elapsed: number): number;
  galleryLifecycleIntent(stage: number, current: number, same: number, active: number, alive: number,
    stopping: number, starting: number, recovering: number, internal: number): number;
  galleryLifecycleCleanup(stage: number, same: number, alive: number, pending: number,
    writable: number, elapsed: number): number;
  galleryLifecycleRecovery(stage: number, enabled: number, active: number, current: number,
    same: number, released: number, recovering: number, elapsed: number, alive: number, healthy: number,
    starting?: number): number;
  galleryLifecycleResult(code: number, alive: number, healthy: number, stopped: number, had: number, enabled: number): number;
}
