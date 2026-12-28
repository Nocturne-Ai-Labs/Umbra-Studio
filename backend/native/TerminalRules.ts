export type TerminalRules = {
  terminalEvent(ptr: number, length: number, diagnostic: number): number;
  terminalFormat(action: number, paused: number, typed: number, detail: number,
    values: number, count: number, out: number, capacity: number): number;
  terminalProgress(values: number, count: number, bucket: number, elapsed: number): number;
  terminalPause(values: number, count: number, paused: number, prior: number, pending: number, active: number): number;
  terminalComfy(ptr: number, length: number, elapsed: number): number;
  terminalField(kind: number): number;
};
