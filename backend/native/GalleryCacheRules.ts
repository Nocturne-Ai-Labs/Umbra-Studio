export type GalleryCacheRules = {
  galleryCacheWords(kind: number): number;
  galleryCacheStep(pointer: number, length: number, kind: number, op: number, slot: number,
    age: number, current: number, bytes: number): number;
  galleryScanStep(action: number, count: number, generation: number, started: number): number;
  gallerySummaryStep(mode: number, cached: number, forced: number): number;
};
