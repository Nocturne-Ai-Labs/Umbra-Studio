export interface CanvasExportRules {
  canvasStoredId(pointer: number, length: number, workspace: number): number;
  canvasExportPlan(pointer: number, length: number): number;
  canvasExportLoras(pointer: number, length: number, prior: number): number;
  canvasExportGate(stage: number, amount: number, first: number, second: number): number;
  canvasExportName(pointer: number, size: number, initialize: number, length: number): number;
  canvasExportChunks(size: number, first: number, details: number): number;
}
