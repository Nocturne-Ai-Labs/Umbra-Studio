// Synchronous ABI for native/rules/pipeline_catalog.blood.
export type PipelineCatalogRules = {
  pipelineToken(pointer: number, length: number, mode: number): number;
  pipelinePath(pointer: number, length: number, catalog: number, previous: number): number;
  pipelineTarget(strict: number, feature: number, family: number, source: number): number;
  pipelineArchitecture(adapter: number, familyXL: number, familySD: number, fileXL: number, fileSD: number, variantXL: number, variantSD: number): number;
  pipelineSummary(pointer: number, length: number, sources: number): number;
  pipelineContract(feature: number, adapter: number): number;
  pipelineClipSkip(value: number, layer: number): number;
  pipelineResource(source: number, required: number, empty: number, catalog: number, exact: number, names: number, prior: number): number;
};
