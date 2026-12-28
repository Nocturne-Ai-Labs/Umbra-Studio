export type GraphControlRules = {
  outputSegment(pointer: number, length: number, mode: number): number;
  outputLayout(prompter: number, image: number, set: number): number;
  graphClipDepth(value: number): number;
  graphControl(name: number, length: number, mode: number, depth: number, exact: number, disabled: number): number;
  graphLinks(slots: number, count: number, operation: number, connected: number, self: number): number;
  h3CatalogMatch(offered: number, width: number, wanted: number, length: number): number;
};
