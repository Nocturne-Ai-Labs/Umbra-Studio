export interface PromptProjectionRules {
  promptPlan(mode: number, diversity: number, prompt: number, shuffle: number, count: number): number;
  promptSlot(pointer: number, length: number, custom: number, style: number, wildcard: number): number;
  promptVariant(pointer: number, length: number, slot: number, first: number, prompt: number, skip: number, rerolls: number): number;
  promptSelection(pointer: number, length: number): number;
  promptMembers(pointer: number, length: number, limit: number, present: number, disabled: number): number;
  promptWeight(weight: number): number;
  promptOrder(value: number, index: number): number;
  promptText(pointer: number, capacity: number, size: number, mode: number, prior: number): number;
}
