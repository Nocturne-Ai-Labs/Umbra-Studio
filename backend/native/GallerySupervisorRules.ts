export type GallerySupervisorRules = {
  galleryProxyPlan(pointer: number, length: number, fast: number, byName: number, snapshot: number): number;
  galleryBridgePort(port: number, overridePort: number): number;
  galleryBridgeProbe(useCache: number, cached: number, age: number, pending: number): number;
  galleryBridgeReady(ok: number, accepted: number, url: number, root: number, publicDir: number): number;
  galleryBridgeStatus(desired: number, running: number, healthy: number, elapsed: number): number;
  galleryBridgeWatch(active: number, current: number, probing: number, running: number,
    healthy: number, failures: number): number;
  galleryBridgeTime(kind: number, now: number): number;
};
