export type PreviewMonitorRules = {
  previewMonitorState(stage: number, owner: number, closed: number, canceled: number, aborted: number,
    connected: number, socketOwner: number, target: number, pending: number, attempts: number): number;
  previewMessage(action: number, valid: number, named: number, matches: number, blocked: number, frame: number): number;
  previewProgress(fields: number, step: number, limit: number, prior: number, priorLimit: number): number;
  previewGeneration(mode: number, length: number, media: number, h3: number, inpaint: number): number;
  previewSavedState(owner: number, canceled: number, aborted: number, removed: number,
    interrupted: number, samePrompt: number, sameTarget: number, sameRequest: number): number;
  previewSavedStep(prior: number, index: number, total: number, live: number, route: number,
    video: number, image: number, completion: number, claimed: number): number;
  previewReceipt(stage: number, a: number, b: number, c: number): number;
};
