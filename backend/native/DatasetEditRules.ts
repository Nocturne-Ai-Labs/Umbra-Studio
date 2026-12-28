export type DatasetEditRules = {
  datasetEditPlan(operation: number, phase: number, facts: number): number;
  datasetEditName(pointer: number, length: number, concept: number, repeats: number, reg: number): number;
  datasetEditPolicy(pointer: number, length: number, method: number): number;
  datasetArchiveMetric(source: number, archive: number, percentage: number): number;
};
