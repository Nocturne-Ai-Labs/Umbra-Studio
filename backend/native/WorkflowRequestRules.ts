export type WorkflowRequestRules = {
  workflowPrompt(rows: number, words: number, twice: number): number;
  workflowOrigin(value: number, length: number): number;
  workflowPrepare(batch: number, present: number, id: number, explicit: number, mode: number, fallback: number): number;
  workflowStep(stage: number, canceled: number, sentinel: number, missing: number, prompt: number, token: number): number;
  workflowCommit(batch: number, before: number, count: number, incompatible: number, duplicates: number, ui: number): number;
  workflowInsert(gated: number, inserted: number, threw: number, ownWork: number, ownHistory: number): number;
};
