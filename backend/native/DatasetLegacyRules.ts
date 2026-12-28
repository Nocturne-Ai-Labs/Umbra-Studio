export type DatasetLegacyRules = {
  datasetLegacyGate(phase: number, facts: number, count: number, ptr: number, length: number): number;
  datasetLegacyKeys(mode: number, ptr: number, length: number): number;
  datasetLegacySelection(ptr: number, length: number): number;
  datasetLegacyTags(ptr: number, length: number): number;
  datasetLegacyCatalog(ptr: number, length: number): number;
};
