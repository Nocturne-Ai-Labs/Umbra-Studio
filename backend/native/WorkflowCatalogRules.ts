export type WorkflowCatalogRules = {
  workflowReadiness(pointer: number, length: number, dictionary: number, status: number, online: number): number;
  workflowResolution(stage: number, flags: number, depth: number): number;
  workflowFileName(id: number, units: number, bounds: number, count: number): number;
  workflowCatalogEntry(registry: number, valid: number, held: number, graph: number, issues: number): number;
  workflowCatalogRead(bridge: number, present: number, capture: number, failed: number, bytes: number): number;
  workflowCatalogBridge(pointer: number, length: number, supplied: number, compatible: number, prior: number): number;
  workflowCatalogOrder(pointer: number, length: number, kind: number): number;
};
