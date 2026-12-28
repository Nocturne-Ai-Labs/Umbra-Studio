export const MAX_METADATA_TEXT_BYTES = 16 * 1024 * 1024;

export interface ImageMetadataRules {
  metadataExport(flags: number): number;
  jpegInspect(state: number, words: number, data: number, count: number, available: number, maximum: number): number;
  jpegPlan(decoded: number, wrapper: number, header: number, main: number, extension: number, maximum: number): number;
  pngTextHeader(type: number, separator: number, flag: number, method: number): number;
  pngRecord(type: number, bytes: number, available: number, index: number, exporting: number): number;
  pngAllowance(wire: number, decoded: number, maximum: number): number;
  stampRevision(regular: number, same: number, identity: number, before: number, after: number): number;
}
