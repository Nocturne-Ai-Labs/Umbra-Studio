export type GroupQueueRules = {
  groupChoice(replace: number, mode: number, nestedMode: number, previousMode: number,
    active: number, nestedActive: number, sourceActive: number, editor: number, nestedEditor: number): number;
  groupProjection(ptr: number, len: number, stage: number, offset: number, limit: number, sets: number,
    fallback: number, known: number): number;
  groupPermutation(ptr: number, len: number, transfer: number, entries: number, seeds: number, previous: number): number;
  groupAdmission(stage: number, a: number, b: number, c: number, d: number, e: number): number;
};
