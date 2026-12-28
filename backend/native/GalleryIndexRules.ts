export type GalleryIndexRules = {
  galleryQueryTerms(pointer: number, words: number, offset: number, last: number): number;
  galleryIndexNumber(field: number, value: number): number;
  gallerySnippetOffset(end: number, first: number, length: number): number;
  galleryRefreshStep(step: number, a: number, b: number, c: number, d: number, e: number, f: number): number;
  galleryMetadataKind(pointer: number, length: number): number;
};
