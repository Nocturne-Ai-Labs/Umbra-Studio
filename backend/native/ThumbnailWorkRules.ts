export type ThumbnailWorkRules = {
  thumbnailDispatch(active: number, slots: number, immediate: number, deferred: number, burst: number): number;
  thumbnailCacheAction(stage: number, valid: number, hit: number, pending: number, deferred: number): number;
  galleryPreloadAction(background: number, filmstrip: number, media: number, cached: number, active: number): number;
  galleryPageAction(cached: number, fast: number, more: number): number;
};
