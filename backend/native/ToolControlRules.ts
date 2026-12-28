export type ToolControlRules = {
  toolControlFinish(stop: number, phase: number, toolkit: number): number;
  toolControlResult(stop: number, phase: number, toolkit: number, healthy: number, hadRunning: number): number;
  toolStartStep(phase: number, toolkit: number, result: number, current: number, shutdown: number, same: number): number;
  toolStopStep(phase: number, toolkit: number, result: number, current: number, same: number, gone: number, alive: number): number;
  toolChildEvent(toolkit: number, event: number, same: number, stopping: number, clean: number, signal: number): number;
  setupLaunchText(kind: number, pointer: number, capacity: number): number;
  setupLaunchStep(stage: number, a: number, b: number, c: number, d: number, elapsed: number): number;
  setupReadyLine(pointer: number, bytes: number): number;
  vhsPatchSite(pointer: number, bytes: number, limit: number, slots: number, capacity: number): number;
  vhsPatchText(kind: number, pointer: number, capacity: number): number;
};
