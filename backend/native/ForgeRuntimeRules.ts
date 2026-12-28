// Bounded synchronous arithmetic only. No credentials, prompts, database
// contents or paths enter the shared WebAssembly module.
export type ForgeRuntimeRules = {
  corpusStatus(pointer: number, length: number, state: number, all: number, failed: number, now: number): number;
  corpusRefresh(available: number, checked: number, now: number): number;
  corpusMatrix(pointer: number, length: number, count: number, rows: number): number;
  forgeSummary(pointer: number, length: number, explicit: number, include: number): number;
  forgeBudget(known: number, rows: number): number;
  forgeLabels(pointer: number, length: number, mask: number, explicit: number, count: number, category: number,
    remote: number, overrideCategory: number): number;
  forgeCatalogStep(stage: number, same: number, changed: number, status: number, attempt: number): number;
  forgeJobAdmission(running: number, pending: number, duplicate: number): number;
  forgeArtistBlock(pointer: number, length: number, mode: number): number;
  forgeJobKeep(rank: number, finished: number, now: number): number;
  forgeJobNewer(active: number, started: number, priorActive: number, priorStarted: number): number;
  forgeJobControl(running: number, stopping: number, action: number, rate: number): number;
  forgeJobResult(exit: number, requested: number, transform: number): number;
};
