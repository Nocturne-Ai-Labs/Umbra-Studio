export type GalleryHandlerRules = {
  galleryTagEdit(mode: number, valid: number, allowed: number, ids: number, raw: number, tags: number): number;
  galleryTagLimit(kind: number): number;
  galleryOrigin(web: number, local: number, bridgeLocal: number, port: number, worker: number, bridge: number): number;
  galleryAdmission(loopback: number, origin: number, trusted: number, token: number,
    referer: number, fetchSite: number, options: number): number;
  galleryScope(direct: number, delegated: number, get: number, post: number, route: number, multipart: number): number;
  galleryInputPolicy(mode: number, path: number): number;
  galleryMutation(kind: number, direct: number, resolved: number, tags: number): number;
  galleryRows(pointer: number, words: number, size: number): number;
  galleryReconcile(pointer: number, words: number, count: number, authorized: number, keys: number): number;
  galleryRetry(pointer: number, words: number, prior: number, resume: number): number;
  galleryStat(field: number, birth: number, change: number, modified: number, size: number): number;
  galleryCapacity(lane: number, threads: number): number;
  galleryWorkAdmission(known: number, background: number, queued: number, maximum: number): number;
  galleryWorkNext(active: number, capacity: number, queued: number, visible: number, prefetch: number): number;
  galleryFolder(action: number, empty: number, invalid: number, missing: number, managed: number, failures: number): number;
  galleryResult(cancelled: number, busy: number, status: number): number;
};
