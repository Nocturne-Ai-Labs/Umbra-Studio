import { basename, dirname, resolve } from 'node:path';

// Only a filename hint. Blood checks registration, directory and file types,
// physical containment, and the colocated JSON record before granting access.
export function modelPreviewName(path: string): string {
  if (basename(dirname(resolve(path))) !== '.umbra') return '';
  return basename(path).match(/^(.+)\.umbra-model-thumb\.(?:jpe?g|png|webp|gif|bmp|avif|tiff?|heic|heif|jxl|mp4|webm|mov|mpg|mpeg|ogg|ogv|bin)$/i)?.[1] || '';
}
