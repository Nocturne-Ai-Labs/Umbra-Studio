export const enum CaptionAdmission {
  Single = 1, Batch, CheckModel, Natural, BatchScriptMissing, McutBlocked, TagScriptMissing,
  NaturalScriptMissing, ModelMissing, InvalidFolder,
}
export const enum CaptionAttempt {
  ParseStdout = 1, ParseStderr, RawError, LaunchError, ExitCode, ExitStdout, ExitStderr, ExitCombined,
  Accept, Invalid, RetryInvalid, Missing, RetryMissing,
}

export interface CaptionInputRules {
  captionLifecycle(stage: number, facts: number, count: number): number;
  captionCandidates(ptr: number, count: number): number;
  captionAdmission(task: number, facts: number): CaptionAdmission;
  captionAttempt(task: number, facts: number): CaptionAttempt;
  captionBatch(flags: number, size: number): number;
  captionCounter(stage: number, total: number, completed: number, failed: number, previous: number): number;
  captionHeader(ptr: number, size: number): number;
  captionFile(found: number, regular: number, size: number, supported: number): number;
}
