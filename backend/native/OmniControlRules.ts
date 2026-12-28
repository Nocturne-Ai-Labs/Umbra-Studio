export type OmniControlRules = {
  omniValue(kind: number, value: number, fallback: number): number;
  omniTrack(pointer: number, length: number, width: number): number;
  omniChoice(kind: number, pointer: number, length: number): number;
};
