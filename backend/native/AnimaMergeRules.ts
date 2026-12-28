// native/rules/anima_merge.blood. Only shape tags, scalar values and bounded
// UTF-16 filenames cross this synchronous boundary. No model data enters WASM.
export type AnimaMergeRules = {
  mergeRequest(event: number, mode: number, metadata: number, blocks: number, second: number, size: number, ratio: number): number;
  mergeBlock(index: number, weight: number): number;
  mergeLora(named: number, duplicate: number, model: number, enabled: number, strength: number): number;
  mergeName(pointer: number, length: number): number;
  mergeWorker(closed: number, merge: number, failed: number, complete: number, same: number, compatible: number, ok: number, received: number): number;
};
