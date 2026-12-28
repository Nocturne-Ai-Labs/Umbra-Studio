export type PipelineQueueRules = {
  workflowProjection(pointer: number, length: number, stage: number, flags: number): number;
  workflowNode(pointer: number, length: number, field: number): number;
  workflowAssembly(pointer: number, length: number, stage: number, flags: number): number;
  workflowValidation(pointer: number, length: number, stage: number, flags: number): number;
  pipelineSequence(pointer: number, length: number, offset: number, size: number, count: number,
    declared: number, limit: number): number;
  pipelineClip(stage: number, size: number, position: number, feature: number, frame: number): number;
  pipelineMedia(pointer: number, length: number, offset: number, video: number): number;
  pipelineAdmission(stage: number, previous: number, named: number, success: number, failed: number,
    canceled: number, rejected: number, connected: number, expected: number, accepted: number, sent: number): number;
  pipelineResolve(total: number, loaded: number, context: number, checked: number, canceled: number): number;
  pipelineBatch(pointer: number, length: number, offset: number, prepare: number): number;
  pipelineSettle(stage: number, ok: number, status: number, known: number, duplicate: number,
    canceled: number, aborted: number, stopAll: number, interrupted: number, extended: number,
    available: number, preview: number, failed: number, stale: number): number;
};
