export type ControllerRules = {
  controllerView(pointer: number, length: number, offset: number, admissions: number): number;
  controllerStart(pp: number, existing: number, delay: number, preserve: number, history: number,
    gated: number): number;
  controllerRows(pointer: number, length: number, stage: number, worker: number, finished: number): number;
  controllerPause(stage: number, paused: number, blocked: number, announced: number, canceled: number,
    stale: number, stopped: number, live: number, orphan: number, busy: number,
    admitting: number): number;
  controllerMarker(stage: number, canceled: number, stale: number, request: number, history: number,
    current: number, revision: number, epoch: number, removing: number, stopped: number): number;
  controllerBatch(pointer: number, length: number, clear: number, nameSize: number): number;
  controllerGate(stage: number, state: number, history: number, owned: number, work: number,
    foreign: number, running: number, created: number, current: number): number;
};
