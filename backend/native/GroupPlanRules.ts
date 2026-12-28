export type GroupPlanRules = {
  groupLocate(page: number, length: number, offset: number, wanted: number): number;
  groupSettlement(stage: number, source: number, destination: number, worker: number,
    same: number, owned: number, retire: number): number;
  groupRevisionRows(page: number, length: number, stage: number, offset: number, prefix: number): number;
};
