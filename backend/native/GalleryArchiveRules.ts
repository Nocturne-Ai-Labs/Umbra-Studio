export type GalleryArchiveRules = {
  galleryArchiveQueue(pointer: number, length: number): number;
  galleryArchiveAdmission(kind: number, count: number, flags: number): number;
  galleryArchiveMember(pointer: number, length: number, jpeg: number, facts: number): number;
  galleryArchiveLeaf(pointer: number, length: number, count: number): number;
  galleryArchiveReserve(pointer: number, length: number, count: number): number;
  galleryArchiveLifetime(event: number, elapsed: number, attempts: number, flags: number): number;
};
