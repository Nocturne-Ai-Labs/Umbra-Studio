export type WildcardRules = {
  forgeNumber(value: number, fallback: number, optional: number, blank: number): number;
  forgeKind(pointer: number, units: number, names: number): number;
  forgeEntry(mask: number, explicit: number, count: number, category: number, remote: number): number;
  forgeRetry(status: number, changed: number, attempt: number): number;
};
