export type ToolShutdownRules = {
  toolShutdownStep(phase: number, windows: number, pid: number, host: number, livePid: number,
    absent: number, exited: number, current: number, captured: number, observed: number, parent: number,
    original: number, originalLength: number, latest: number, latestLength: number): number;
  toolShutdownRoster(phase: number, tracked: number, host: number, rows: number, count: number): number;
  toolProcessRecord(windows: number, host: number, text: number, length: number, rows: number, count: number): number;
  toolStopEvidence(phase: number, toolkit: number, first: number, second: number, count: number): number;
};
