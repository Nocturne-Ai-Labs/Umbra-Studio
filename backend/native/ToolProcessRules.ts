export type ToolProcessRules = {
  toolWaitLimit(value: number): number;
  toolWait(kind: number, flags: number, elapsed: number, limit: number): number;
  toolProbe(stage: number, flags: number, size: number): number;
  toolAdmission(op: number, starting: number, stopping: number, attempted: number, enabled: number, host: number, changed: number): number;
  toolLaunch(phase: number, official: number, alive: number, handle: number, local: number, installed: number, path: number,
    entry: number, open: number, healthy: number, current: number, shutdown: number): number;
  toolDiscovery(toolkit: number, pending: number, target: number, port: number, address: number, path: number, interpreter: number,
    script: number, ready: number, vram: number, attention: number, owner: number, unresolved: number): number;
  toolReadiness(active: number, same: number, alive: number, stopping: number, healthy: number, failed: number, elapsed: number): number;
  toolOwnership(phase: number, force: number, samePort: number, sameHandle: number, samePid: number, alive: number, age: number,
    pending: number, listeners: number, family: number): number;
  toolStop(phase: number, local: number, tracked: number, owner: number, open: number, healthy: number, current: number,
    same: number, gone: number, remaining: number): number;
  toolStatus(phase: number, mode: number, local: number, running: number, reachable: number, listening: number,
    healthy: number, owner: number, alive: number): number;
  toolUptime(mode: number, running: number, open: number, healthy: number, start: number, now: number): number;
};
