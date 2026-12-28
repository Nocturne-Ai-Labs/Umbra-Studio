import { runtimeSpelling } from './native/RuntimePaths';

export function normalizeGalleryDirectoryPath(value: unknown): string {
  return runtimeSpelling(String(value || '').trim(), 'directory');
}
