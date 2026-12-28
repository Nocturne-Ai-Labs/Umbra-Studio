export type StudioBatchRules = {
  studioBudget(remaining: number, immediate: number, blocked: number): number;
  studioGroup(media: number, count: number, bytes: number): number;
  studioEnvelope(editor: number, write: number, action: number, units: number, count: number): number;
  studioPartition(write: number, status: number, count: number): number;
};
