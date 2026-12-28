import { stat } from 'node:fs/promises';
import { resolve } from 'path';

export async function resolveGalleryPublicDir(rootDir: string, gallerySourceDir: string): Promise<string> {
  const runtimePublic = resolve(rootDir, 'gallery', 'public');
  const candidates = [
    resolve(rootDir, 'resources', 'app', 'gallery', 'public'),
    runtimePublic,
    resolve(gallerySourceDir, 'public'),
  ];
  for (const candidate of new Set(candidates)) {
    try {
      if ((await stat(candidate)).isDirectory()) return candidate;
    } catch {
      // Standalone Gallery assets are optional in the React Gallery packages.
    }
  }
  // The supervisor and child must agree even when no standalone assets exist.
  return runtimePublic;
}
