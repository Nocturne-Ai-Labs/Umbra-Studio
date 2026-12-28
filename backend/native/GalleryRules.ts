// Listing, response and host chooser rules. Picker pages contain
// UTF-16 filenames only. Files and process handles stay in the host.
export type GalleryRules = {
  hostSelectionStep(event: number, platform: number, mode: number, flags: number, exit: number): number;
  hostSelectionCommand(pointer: number, length: number, platform: number, mode: number, retry: number): number;
  hostSelectionField(pointer: number, length: number, mode: number, field: number): number;
  hostSelectionPage(pointer: number, length: number, spans: number, slots: number, platform: number, mode: number): number;
  fsWriteDecision(text: number, active: number, linked: number, sidecar: number, current: number, expected: number, missing: number, supplied: number, matches: number): number;
  fsUploadStep(event: number, flags: number, length: number, observed: number): number;
  fsMutationRoute(event: number, a: number, b: number, c: number): number;
  studioMediaRange(pointer: number, length: number, size: number): number;
  studioMediaMatch(pointer: number, length: number, width: number, mode: number): number;
  studioMediaStep(target: number, matched: number, range: number, size: number, result: number): number;
  studioThumbnailStep(event: number, flags: number, value: number): number;
  fsListStep(op: number, flags: number, first: number, second: number): number;
  fsListPage(address: number, length: number, step: number): number;
  fsListRefresh(address: number, length: number, requested: number): number;
  fsBrowseFlags(route: number, target: number, legacy: number, filter: number, recursive: number): number;
  fsBrowseNumber(field: number, value: number, offset: number, total: number): number;
  runtimePath(pointer: number, length: number, mode: number, prior: number): number;
  runtimeScope(mode: number, a: number, b: number, c: number, d: number): number;
  fsNavigation(tree: number, present: number, trash: number, force: number, depth: number): number;
  fsBrowseCache(kind: number, age: number, count: number, weight: number): number;
  galleryRoute(pointer: number, length: number, method: number, alias: number, continuation: number): number;
  activitySource(kind: number, path: number, filename: number, saved: number): number;
  galleryFormat(pointer: number, length: number): number;
  galleryCacheState(cache: number, age: number, current: number, count: number, bytes: number): number;
  galleryWarmPage(cursor: number, folders: number, media: number): number;
  galleryWarmAccess(managed: number, opened: number, now: number, gallery: number, strip: number): number;
  galleryWarmExpiry(permanent: number, now: number): number;
  galleryMetadataStep(live: number, count: number, limit: number): number;
  galleryToken(pointer: number, length: number): number;
  galleryFlags(route: number, sort: number, direction: number, force: number, fast: number,
    filter: number, recursive: number, length: number, cursor: number): number;
  galleryNumber(route: number, field: number, value: number): number;
  gallerySearchStep(offset: number, elapsed: number, budget: number, count: number, size: number): number;
  galleryOverlay(sort: number, indexed: number, kind: number, extension: number): number;
  galleryField(kind: number, value: number, fallback: number): number;
  gallerySortValue(sort: number, created: number, modified: number, custom: number): number;
};
