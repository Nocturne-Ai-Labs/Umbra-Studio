import type { BigIntStats } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { readRequestJson, RequestBodyTooLargeError } from '../BoundedRequestBody';
import { resolveAllowedGalleryPath } from '../GalleryPathAccess';
import { StageRoute, stagedKind, stagedVideoMime, StagingError } from '../native/ComfyStaging';
import { generationRules } from '../native/GenerationRules';
import { studioInterval } from '../native/StudioMedia';
import type { UmbraStagedVideoPreviewGrants } from '../UmbraStagedVideoPreviewGrants';
import { uploadComfyMedia } from '../UmbraUiMediaUploadService';
import { stageComfyMedia } from '../UmbraUiStagedMedia';

interface StagingHost {
  json(data: unknown, init?: number | ResponseInit): Response;
  rootDir: string;
  inputRoot(): string;
  galleryRoots(): string[];
  grants: Pick<UmbraStagedVideoPreviewGrants, 'register' | 'open'>;
  probe(path: string): Promise<Buffer | null>;
}

export class ComfyStagingRoutes {
  constructor(private readonly host: StagingHost) {}

  private async remember(root: string, media: { kind: string; filename: string; destPath: string; expected: BigIntStats }) {
    if (media.kind !== 'video') return;
    await this.host.grants.register(root, media.filename, media.destPath, media.expected)
      .catch(error => console.warn('[Umbra UI] Could not register staged video preview:', error));
  }

  async post(req: Request, route: 'image' | 'media' | 'ensure' | 'upload') {
    const { json, inputRoot, galleryRoots, rootDir } = this.host;
    try {
      req.signal.throwIfAborted();
      if (route === 'upload') {
        const root = inputRoot();
        const media = await uploadComfyMedia(req, root);
        await this.remember(root, media);
        return json({ success: true, filename: media.filename, sourcePath: media.destPath.replace(/\\/g, '/'),
          kind: media.kind, size: media.size });
      }
      const mode = { image: StageRoute.Image, media: StageRoute.Media, ensure: StageRoute.Ensure }[route];
      const limit = generationRules().comfyStageRequest(mode, 0, 0, 0, 0);
      const body = await readRequestJson(req, limit);
      const root = inputRoot();
      const media = await stageComfyMedia(mode, body, root, galleryRoots(), rootDir, req.signal);
      const { filename, destPath, kind, copied } = media;
      if (route === 'image') return json({ success: true, filename, destPath });
      await this.remember(root, media);
      return json(route === 'ensure' ? { success: true, filename, kind, copied }
        : { success: true, filename, destPath, kind });
    } catch (error: any) {
      if (req.signal.aborted) return new Response(null, { status: 499 });
      const status = error instanceof StagingError ? error.status : error instanceof RequestBodyTooLargeError ? 413 : 500;
      const fallback = route === 'upload' ? 'Failed to upload media for ComfyUI.' : 'Failed to stage media for ComfyUI.';
      return json({ error: error?.message || fallback }, status);
    }
  }

  async metadata(url: URL) {
    const { json, inputRoot, probe } = this.host;
    const api = generationRules();
    const filename = (url.searchParams.get('filename') || '').trim();
    if (api.comfyStageRequest(StageRoute.Metadata, 1, 0, stagedKind(filename), 0) !== 1) {
      return json({ error: 'Select a staged video file.' }, 400);
    }
    const root = inputRoot();
    const path = await resolveAllowedGalleryPath(join(root, filename), [root]);
    if (!path) return json({ error: 'Staged video is unavailable.' }, 403);
    if (!(await stat(path).catch(() => null))?.isFile()) return json({ error: 'Staged video is unavailable.' }, 404);
    let stream: { width?: number; height?: number } | undefined;
    try { stream = JSON.parse((await probe(path))?.toString('utf8') || 'null')?.streams?.[0]; }
    catch { /* Missing or unreadable dimensions. */ }
    const width = api.mediaProbeDimension(Number(stream?.width));
    const height = api.mediaProbeDimension(Number(stream?.height));
    if (width <= 0 || height <= 0) return json({ error: 'Could not read staged video dimensions.' }, 422);
    return json({ success: true, width, height }, { headers: { 'Cache-Control': 'no-store' } });
  }

  async preview(req: Request, url: URL) {
    const filename = url.searchParams.get('filename') || '';
    const granted = await this.host.grants.open(this.host.inputRoot(), filename);
    if (!granted) return new Response('Staged video preview is unavailable', {
      status: 404, headers: { 'Cache-Control': 'private, no-store' },
    });
    const { size, handle } = granted;
    let streaming = false;
    try {
      const headers: Record<string, string> = {
        'Content-Type': stagedVideoMime(filename), 'Content-Length': String(size),
        'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
      };
      if (req.method === 'HEAD') return new Response(null, { headers });
      const range = req.headers.get('range')?.trim() || '';
      const bounds = range ? studioInterval(range, size) : null;
      const status = generationRules().mediaFileGrant(7, 0, +!!range, +!!bounds, 0, 0);
      if (status === 416) return new Response(null, {
        status, headers: { ...headers, 'Content-Length': '0', 'Content-Range': 'bytes */' + size },
      });
      if (bounds) {
        headers['Content-Length'] = String(bounds.end - bounds.start + 1);
        headers['Content-Range'] = 'bytes ' + bounds.start + '-' + bounds.end + '/' + size;
      }
      const stream = handle.createReadStream({
        start: bounds?.start ?? 0, end: bounds?.end ?? size - 1, autoClose: true, signal: req.signal,
      });
      const body = Readable.toWeb(stream, { strategy: { highWaterMark: 256 * 1024, size: chunk => chunk.byteLength } });
      const response = new Response(body as unknown as Response['body'], { status, headers });
      streaming = true;
      return response;
    } finally { if (!streaming) await handle.close().catch(() => undefined); }
  }
}
