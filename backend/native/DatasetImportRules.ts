// In-process policy only. Keep credentials, complete URLs, file handles and
// binary payloads on the host. Text windows carry original UTF-16 units.

export type DatasetImportRules = {
  datasetImportText(pointer: number, length: number, mode: number): number;
  datasetImportBatch(mode: number, count: number, flags: number, size: number): number;
  datasetImportSlot(pointer: number, length: number, busy: number, slots: number, start: number): number;
  datasetImportCommit(phase: number, flags: number, planned: number, selected: number): number;
  datasetImportSidecar(index: number, caption: number): number;
  importHost(pointer: number, length: number, family: number, local: number, invalid: number): number;
  importHttp(pointer: number, length: number, mode: number, status: number, hop: number): number;
  importBytes(mode: number, read: number, declared: number, limit: number): number;
  importFormat(pointer: number, length: number, dimensions: number, av1: number): number;
  importData(pointer: number, length: number, first: number, last: number): number;
  booruProvider(source: number, status: number, failed: number, page: number): number;
  booruPage(flat: number, post: number, posts: number, empty: number, limit: number): number;
  booruPost(pointer: number, length: number, source: number): number;
  booruTags(pointer: number, length: number, inside: number): number;
  booruExtension(pointer: number, length: number): number;
  booruMedia(pointer: number, length: number, mode: number): number;
};

// Reacquire the view on each call in case another rule grew linear memory.
// Use only for immediate synchronous calls, never across an await.
type Memory = { memory: WebAssembly.Memory; blood_alloc(bytes: number, alignment: number): number };
let textPointer: number | undefined;
export const datasetWindow = 16384;
export function datasetText(api: Memory, value: string) {
  if (value.length > datasetWindow) throw new Error('Dataset metadata field exceeds the import limit.');
  textPointer ??= api.blood_alloc(datasetWindow * 2, 16);
  const data = new Uint16Array(api.memory.buffer, textPointer, value.length);
  for (let i = 0; i < value.length; i++) data[i] = value.charCodeAt(i);
  return data;
}
