export type StudioCatalogRules = {
  catalogQuery(length: number, expression: number, sources: number, browse: number, fast: number, sort: number): number;
  catalogWindow(page: number, limit: number, count: number): number;
  catalogTagRank(pointer: number, length: number, direct: number): number;
  catalogTagScore(prior: number, value: number): number;
  studioCatalogProbe(stage: number, cursor: number, count: number, found: number): number;
  studioCatalogNode(ptr: number, count: number, lora: number): number;
  studioCatalogChoice(ptr: number, count: number, full: number, extension: number): number;
  studioCatalogCandidate(lora: number, slot: number): number;
  studioCatalogCache(stage: number, flags: number, age: number, ttl: number): number;
};
