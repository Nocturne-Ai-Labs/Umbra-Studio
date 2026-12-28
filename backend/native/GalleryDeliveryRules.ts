export type GalleryDeliveryRules = {
  galleryLinks(input: number, bytes: number, slots: number, words: number, output: number, capacity: number): number;
  gallerySamplePlan(changed: number, watched: number, sampling: number, active: number,
    now: number, retry: number, due: number, count: number, capacity: number): number;
  galleryWatchRows(pointer: number, length: number, mode: number, current: number, threshold: number): number;
  galleryWatchSignal(event: number, live: number, flag: number, extra: number, now: number, retry: number): number;
  galleryWatchPolicy(action: number, value: number, limit: number): number;
  galleryTreeRequest(mode: number, count: number, flag: number, other: number): number;
  galleryPreviewRoute(stage: number, primary: number, secondary: number, alternate: number): number;
};
