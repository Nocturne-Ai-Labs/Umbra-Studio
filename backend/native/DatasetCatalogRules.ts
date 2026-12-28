export interface DatasetCatalogRules {
  datasetFolder(pointer: number, length: number, mode: number, repeats: number, fields: number): number;
  datasetFiles(pointer: number, length: number): number;
  datasetLayout(images: number, nested: number): number;
  datasetSource(pointer: number, length: number, phase: number, regular: number, size: number, detected: number): number;
  datasetRepair(regular: number, size: number, authorized: number, parsed: number, digest: number, allowed: number): number;
}
