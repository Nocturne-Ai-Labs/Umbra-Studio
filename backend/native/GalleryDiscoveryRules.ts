export type GalleryDiscoveryRules = {
  galleryDiscoveryMatch(pointer: number, length: number, width: number, gallery: number, prefix: number, size: number): number;
  galleryDiscoverySelect(pointer: number, length: number, mode: number, used: number, limit: number): number;
};
