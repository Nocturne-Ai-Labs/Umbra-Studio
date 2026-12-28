export type ToolVersionsRules = {
  toolVersionRef(pointer: number, length: number, continuation: number): number;
  toolVersionStep(route: number, phase: number, state: number, requested: number): number;
  toolUpdateStep(mode: number, stage: number, flags: number, elapsed: number): number;
  toolVideoMode(pointer: number, length: number, reference: number, prompt: number): number;
  toolVideoMissing(pointer: number, length: number): number;
};
