export type StatsRules = {
  statsAge(now: number, sampledAt: number): number;
  statsRefresh(now: number, sampledAt: number): number;
  statsStale(age: number): number;
  statsInterval(requested: number): number;
  statsMemory(field: number, total: number, free: number): number;
};
