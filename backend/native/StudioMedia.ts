import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { GALLERY_UNVERSIONED_MEDIA_CACHE_CONTROL, GALLERY_VERSIONED_MEDIA_CACHE_CONTROL } from '../../gallery/GalleryMediaCache';
import { galleryMediaSecurityHeaders } from '../../shared/galleryMediaResponse';
import { createVariantEtag } from '../../shared/httpCache';
import type { ThumbnailService } from '../ThumbnailService';
import { mediaFileRevision } from '../mediaFileRevision';
import { generationRules } from './GenerationRules';
import { mediaPlan, thumbnailPlan } from './MediaPolicy';

export type StudioMediaRoute = 'image' | 'thumbnail' | 'preview';
type Renderer = Pick<ThumbnailService, 'generateThumbnail' | 'generateGridPreview'
  | 'generateOriginalWebpPreview' | 'generateVideoPreview'>;
const pending = '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2" viewBox="0 0 2 2"><rect width="2" height="2" fill="#18181b"/></svg>';

// Only the current validators, a byte range, or a short extension are in
// scratch space. Reuse it synchronously, including after WASM memory grows.
let pointer = 0, capacity = 0;
function field(value: string, tag = '') {
  const api = generationRules();
  const length = value.length + tag.length;
  if (!capacity || length > capacity) {
    capacity = Math.max(256, capacity * 2, length);
    pointer = api.blood_alloc(capacity * 2, 16);
  }
  const data = new Uint16Array(api.memory.buffer, pointer, length);
  for (let i = 0; i < value.length; i++) data[i] = value.charCodeAt(i);
  for (let i = 0; i < tag.length; i++) data[value.length + i] = tag.charCodeAt(i);
  return length;
}

function matches(value: string, tag: string, mode: number) {
  if (!value) return false;
  const length = field(value, tag);
  return !!generationRules().studioMediaMatch(pointer, length, value.length, mode);
}

export function studioValidator(value: string | null, tag: string, exact = false) {
  return !!value && matches(exact ? value.trim() : value, tag, +exact);
}

export function studioInterval(range: string, size: number) {
  const length = field(range.trim());
  const api = generationRules();
  if (!api.studioMediaRange(pointer, length, size)) return null;
  const result = new DataView(api.memory.buffer, pointer, 16);
  return { start: Number(result.getBigUint64(0, true)), end: Number(result.getBigUint64(8, true)) };
}

async function serveThumbnail(
  route: 'preview' | 'thumbnail', req: Request, params: URLSearchParams, path: string, fullPath: string,
  revision: string, remote: boolean, service: Renderer,
) {
  const api = generationRules();
  const video = route === 'preview';
  const kind = video ? 3 : 2;
  if (video && !matches(fullPath.slice(fullPath.lastIndexOf('.') + 1).toLowerCase(), '', 3)) {
    return new Response('Preview only available for video files', { status: 400 });
  }
  const { size, quality } = thumbnailPlan(params, 'studio', remote);
  const requested = params.get('rev')?.trim() || '';
  const seed = video ? `${path}|${size}|${revision}-preview-${requested}`
    : `${path}|${size}|${quality}|${revision}-plain-${requested}`;
  const digest = createHash('md5').update(seed).digest('hex').slice(0, 16);
  const tag = `W/"${video ? 'preview' : 'thumb'}-${digest}"`;
  const headers = { ETag: tag, 'Cache-Control': matches(requested, '', 2)
    ? GALLERY_VERSIONED_MEDIA_CACHE_CONTROL : GALLERY_UNVERSIONED_MEDIA_CACHE_CONTROL };
  if (studioValidator(req.headers.get('if-none-match'), tag, true)) return new Response(null, { status: 304, headers });

  const deferred = !video && params.get('defer')?.trim() === '1';
  const bytes = video
    ? await service.generateVideoPreview(fullPath, { size, duration: 4, fps: 8 }, revision)
    : await service.generateThumbnail(fullPath, { size, quality, format: 'webp' }, revision, deferred);
  const step = api.studioMediaStep(kind, 0, 0, 0, bytes ? 1 : deferred ? 2 : 0);
  if (step === 1) return new Response(pending, { headers: {
    'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store',
    'Retry-After': '1', 'X-Thumbnail-Pending': '1',
  } });
  if (step === 302) {
    const encoded = encodeURIComponent(path);
    return new Response(null, { status: 302, headers: { Location: video
      ? `/api/fs/thumbnail?path=${encoded}&size=${size}&q=100` : `/api/fs/image?path=${encoded}` } });
  }
  if (video) return new Response(new Uint8Array(bytes!), {
    headers: { ...headers, 'Content-Type': 'video/webm', 'X-Preview-Size': size },
  });
  return new Response(new Uint8Array(bytes!), { headers: {
    ...headers, 'Content-Type': 'image/webp', 'X-Thumbnail-Size': size,
    'X-Thumbnail-Quality': String(quality), 'X-Thumbnail-Edited': '0',
    ...(deferred ? { 'X-Thumbnail-Deferred': 'hit' } : {}),
    ...(remote ? { 'X-Umbra-Remote-Optimized': '1' } : {}),
  } });
}

// The owner resolves both remote and local permissions before entering this
// adapter. A single asynchronous stat drives HTTP and cache identity.
export async function serveStudioMedia(
  route: StudioMediaRoute, req: Request, params: URLSearchParams, path: string, fullPath: string,
  remote: boolean, service: Renderer,
): Promise<Response> {
  const source = await stat(fullPath).catch(() => null);
  if (!source?.isFile()) return new Response('File not found', { status: 404 });
  if (route !== 'image') return serveThumbnail(route, req, params, path, fullPath, mediaFileRevision(source), remote, service);

  const { size, mtimeMs } = source;
  const api = generationRules();
  const tag = `W/"${size}-${Math.floor(mtimeMs)}"`;
  const requested = params.get('rev')?.trim();
  const range = req.headers.get('range')?.trim() || '';
  const validator = req.headers.get('if-none-match');
  const { downloadMode, maxLongSide, quality, remoteOptimized, grid, viewer } =
    mediaPlan(params, 'studio', fullPath, remote, !!range);
  if (grid || viewer) {
    const headers = {
      'Content-Type': 'image/webp',
      'Cache-Control': requested ? GALLERY_VERSIONED_MEDIA_CACHE_CONTROL : 'private, max-age=120, stale-while-revalidate=600',
      ETag: createVariantEtag(tag, grid ? `grid-${maxLongSide}-${quality}` : `viewer-webp-${quality}`),
      ...(grid ? { 'X-Grid-Preview': '1', 'X-Grid-Preview-Max': String(maxLongSide), 'X-Grid-Preview-Quality': String(quality) }
        : { 'X-Viewer-Preview': 'original-webp', 'X-Viewer-Preview-Quality': String(quality) }),
      ...(remoteOptimized ? { 'X-Umbra-Remote-Optimized': '1' } : {}),
    };
    if (studioValidator(validator, headers.ETag)) return new Response(null, { status: 304, headers });
    const revision = mediaFileRevision(source);
    const preview = grid
      ? await service.generateGridPreview(fullPath, { maxLongSide, quality, format: 'webp' }, revision)
      : await service.generateOriginalWebpPreview(fullPath, { quality }, revision);
    if (api.studioMediaStep(1, 0, 0, 0, +!!preview) === 200 && preview) {
      return new Response(new Uint8Array(preview), { headers: { ...headers, 'Content-Length': String(preview.length) } });
    }
  }

  const file = Bun.file(fullPath);
  const headers: Record<string, string> = {
    'Content-Type': file.type || 'application/octet-stream',
    ...galleryMediaSecurityHeaders(fullPath),
    'Cache-Control': requested ? GALLERY_VERSIONED_MEDIA_CACHE_CONTROL : 'private, max-age=10, stale-while-revalidate=30',
    ETag: tag, 'Last-Modified': new Date(mtimeMs).toUTCString(), 'Accept-Ranges': 'bytes',
  };
  if (downloadMode) {
    const rawName = basename(fullPath) || 'umbra-media';
    const asciiName = rawName.replace(/[^\x20-\x7E]+/g, '_').replace(/["\\\r\n]/g, '_') || 'umbra-media';
    headers['Content-Disposition'] = `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(rawName)}`;
  }
  return serveOriginalMedia(req, file, size, headers, range);
}

// Both hosts issue weak source validators. Keep their headers and tag
// formats separate while sharing the Blood conditional and range decisions.
export function serveOriginalMedia(req: Request, file: ReturnType<typeof Bun.file>, size: number,
  headers: Record<string, string>, range = req.headers.get('range')?.trim() || '') {
  const api = generationRules();
  const matched = studioValidator(req.headers.get('if-none-match'), headers.ETag);
  // A weak entity tag cannot validate If-Range. Dates also cannot identify
  // two writes in the same second.
  const ranged = !matched && !!range && !req.headers.has('if-range');
  const bounds = ranged ? studioInterval(range, size) : null;
  const status = api.studioMediaStep(0, +matched, bounds ? 2 : +ranged, size, 0);
  if (status === 304) return new Response(null, { status, headers });
  if (status === 416) return new Response(null, { status, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
  if (status === 206 && bounds) {
    const { start, end } = bounds;
    return new Response(file.slice(start, end + 1), { status, headers: {
      ...headers, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}`,
    } });
  }
  return new Response(file, { headers: { ...headers, 'Content-Length': String(size) } });
}
