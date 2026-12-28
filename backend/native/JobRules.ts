// Synchronous ABI for native/rules/job_state.blood. Only scalar facts and
// packed state codes enter WASM. Jobs, prompt IDs and paths stay in the host.
export type JobRules = {
  jobClaim(state: number, media: number, prior: number): number;
  jobFold(pointer: number, length: number, offset: number, mode: number, prior: number, canceled: number): number;
  jobReceipt(mode: number, first: number, image: number, embedded: number, original: number, auxiliary: number, temporary: number, duplicate: number): number;
  jobFault(canceled: number, cause: number, acknowledged: number, outstanding: number): number;
  jobPromptId(kind: number, length: number, invalid: number): number;
  jobOrdinal(value: number, count: number): number;
};
