export type ToolActionRules = {
  toolActionToken(kind: number, pointer: number, size: number): number;
  toolMaintenanceStep(operation: number, host: number, step: number, tool: number, action: number): number;
  toolBackendStep(operation: number, step: number, target: number, busy: number): number;
  toolActionResult(mode: number, a: number, b: number, flags: number): number;
};
