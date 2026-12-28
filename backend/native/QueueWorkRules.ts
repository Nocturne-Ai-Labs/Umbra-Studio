export type QueueWorkRules = {
  workTurn(stage: number, pp: number, index: number, canceled: number, aborted: number, stale: number,
    stopped: number, removed: number, interrupt: number, outside: number): number;
  workBuild(stage: number, canceled: number, aborted: number, stopped: number, removed: number, interrupt: number,
    outside: number, stale: number, changed: number, official: number, policy: number, video: number,
    provenance: number, forge: number, held: number): number;
  workMetadata(loaders: number, moss: number, original: number, resolutions: number, restore: number, source: number,
    provenance: number, target: number): number;
  workReport(stage: number, stale: number, canceled: number, same: number, interrupted: number, status: number,
    extended: number): number;
};
