export type MetadataCaptionRules = {
  metadataCaptionInput(phase: number, flags: number, size: number): number;
  metadataCaptionModel(pointer: number, length: number): number;
  metadataCaptionBatch(phase: number, flags: number, pointer: number, units: number): number;
  metadataCaptionResult(mode: number, pointer: number, count: number): number;
};
