export type QueueControlRules = {
  controlPlan(ptr: number, count: number, clear: number, ui: number): number;
  controlApply(action: number, notified: number, sameWorker: number, samePrompt: number,
    held: number, sameController: number): number;
  controlPause(stage: number, current: number, paused: number, live: number, orphan: number,
    busy: number, admitting: number): number;
  controlReply(current: number, paused: number, release: number, check: number, drain: number): number;
};
