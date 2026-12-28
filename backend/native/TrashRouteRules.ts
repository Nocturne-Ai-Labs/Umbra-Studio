export type TrashRouteRules = {
  trashRequest(route: number, phase: number, aborted: number, count: number): number;
  trashLegacyDate(value: number, now: number, days: number): number;
  trashDays(value: number, explicit: number): number;
  trashRemoval(route: number, phase: number, count: number, failures: number, available: number): number;
  trashTransfer(phase: number, count: number, state: number): number;
};
