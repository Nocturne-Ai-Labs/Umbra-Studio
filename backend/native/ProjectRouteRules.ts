export type ProjectRouteRules = {
  projectRoute(page: number, length: number, offset: number, total: number, verb: number): number;
  projectReply(page: number, length: number, op: number, facts: number, coreStatus: number): number;
  projectFeatures(nodes: number): number;
};
