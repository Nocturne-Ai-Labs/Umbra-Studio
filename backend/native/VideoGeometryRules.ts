export interface VideoGeometryRules {
  videoTarget(ptr: number, length: number, requested: number, fallback: number, useSource: number): number;
  videoSampling(ptr: number, length: number, family: number, staged: number, upscale: number): number;
  videoLoraSlot(index: number, family: number, count: number, stage: number): number;
  videoKeyframes(count: number): number;
}
