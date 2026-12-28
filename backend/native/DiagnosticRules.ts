export type DiagnosticRules = {
  logAllowance(used: number, length: number): number;
  logDeadline(lines: number): number;
  traceBatch(queued: number, rows: number, batch: number, count: number, bytes: number): number;
  traceRoute(status: number, duration: number): number;
  traceProgress(step: number, maximum: number, previous: number, elapsed: number): number;
  traceWindow(kind: number, value: number): number;
  traceEvent(ptr: number, length: number, failed: number, pause: number): number;
  traceCount(value: number, fallback: number): number;
};
