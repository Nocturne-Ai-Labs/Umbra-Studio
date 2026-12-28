export type GalleryDispatchRules = {
  galleryDispatch(pointer: number, length: number, method: number, continuation: number,
    tokenRequired: number, delegated: number): number;
  galleryListingSlots(pointer: number, length: number, phase: number, offset: number, remaining: number): number;
  galleryListingCache(age: number, matches: number, count: number, bytes: number): number;
};
