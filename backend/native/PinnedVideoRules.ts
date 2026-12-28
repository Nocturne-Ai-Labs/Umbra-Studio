export interface PinnedVideoRules {
  pinnedVideoSource(path: number, units: number, type: number, size: number, direct: number, named: number): number;
  pinnedVideoLabel(id: number, length: number, tail: number, units: number, still: number): number;
}
