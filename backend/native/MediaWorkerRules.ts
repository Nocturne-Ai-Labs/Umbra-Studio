export type MediaWorkerRules = {
  pixelPlan(mode: number, ptr: number, fields: number, header: number, size: number): number;
  pixelExchange(expected: number, received: number, pieces: number, flags: number, headers: number, size: number): number;
  mediaWorkerLimit(kind: number, field: number): number;
  comfyStageName(pointer: number, length: number, mode: number): number;
  comfyStageRequest(route: number, phase: number, kind: number, detected: number, facts: number): number;
  comfyStageUpload(phase: number, kind: number, declared: number, total: number, chunk: number, aborted: number): number;
  comfyPreviewGrant(event: number, flags: number, size: number, count: number, limit: number): number;
  mediaWorkerEvent(kind: number, event: number, state: number, bytes: number, limit: number, ok: number): number;
  mediaToolPriority(probe: number, configured: number, sibling: number, previous: number): number;
  mediaProbeRevision(kind: number, phase: number, same: number): number;
  mediaProbeDimension(value: number): number;
  mediaProbeField(pointer: number, size: number, field: number): number;
  mediaCommentSpan(pointer: number, size: number, spans: number, count: number): number;
  detectorRuntime(windows: number, specialist: number, previous: number): number;
  detectorInstall(stage: number, active: number, matches: number, response: number, body: number): number;
  detectorArguments(bundled: number, paired: number, model: number, script: number, review: number): number;
};
