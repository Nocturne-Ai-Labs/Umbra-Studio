export type H3ContinuityRules = {
  continuityLimits(key: number, requested: number): number;
  continuityRequest(mode: number, session: number, length: number, selected: number, selectedLength: number): number;
};
