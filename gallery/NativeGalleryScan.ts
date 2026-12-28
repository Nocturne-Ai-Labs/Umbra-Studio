import { runBlood } from '../backend/native/BloodSession';

export type ScannedGalleryMedia = { name: string; kind: 'image' | 'gif' | 'video' };
export type GalleryInventory = {
  entries: (ScannedGalleryMedia | { name: string; kind: 'folder' })[];
  counts: { subfolderCount: number; imageCount: number; videoCount: number; gifCount: number };
  warmFolders: string[];
  warmMedia: number[];
};

// Keep visible listings independent of slow background drives. Each lane is
// bounded to one active scan and expires with the normal Blood session timer.
export function scanGalleryInventory(
  directory: string,
  lane: 'list' | 'summary' | 'search' | 'warm',
  cursor = 0,
  managed = false,
) {
  return runBlood<GalleryInventory>('gallery-scan', {
    action: lane === 'warm' ? 'warm' : 'inventory', directory, cursor, managed,
  }, { lane });
}

export function scanGalleryFolders(directory: string, lane: 'tree' | 'watch') {
  return runBlood<string[]>('gallery-scan', { action: 'tree', directory }, { lane });
}

export function scanGalleryWatch(directory: string) {
  return runBlood<string>('gallery-scan', { action: 'watch', directory }, { lane: 'watch' });
}

export async function liveGalleryMedia(paths: string[], authorize: (path: string) => Promise<string | null>) {
  const permitted = await Promise.all(paths.map(async path => await authorize(path) ? path : ''));
  return runBlood<boolean[]>('gallery-scan', { action: 'live', paths: permitted }, { lane: 'metadata' });
}
