export interface VideoTimelineRules {
  timelineBoard(pointer: number, size: number, enabled: number): number;
  timelineCount(kind: number, size: number): number;
  timelineSequence(pointer: number, size: number, valid: number, finalClip: number): number;
  timelineToken(pointer: number, size: number, kind: number): number;
  timelineValue(kind: number, value: number): number;
  h3DirectorPair(pointer: number, size: number, reference: number, index: number): number;
  h3DirectorMode(reference: number, image: number, paired: number, endpoint: number, inpaint: number): number;
  h3GuideSlot(used: number, start: number): number;
}
