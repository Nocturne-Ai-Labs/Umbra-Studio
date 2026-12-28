export type GalleryFallbackRules = {
  galleryFallbackPartition(pointer: number, length: number): number;
  galleryFallbackAlbums(pointer: number, length: number, discovered: number): number;
  galleryFallbackWindow(phase: number, a: number, b: number, c: number): number;
  galleryFallbackMatch(pointer: number, length: number, width: number, gallery: number,
    ends: number, size: number, prefix: number, prefixLength: number): number;
};
