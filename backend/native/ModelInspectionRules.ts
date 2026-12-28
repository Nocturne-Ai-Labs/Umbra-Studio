export type ModelInspectionRules = {
  inspectionSchema(output: number, bytes: number): number;
  inspectionFields(rows: number, count: number): number;
  inspectionTags(page: number, length: number, cuts: number, capacity: number): number;
};
