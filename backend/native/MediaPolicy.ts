import { extname } from 'node:path';
import { generationRules, mediaOption } from './GenerationRules';

type Lane = 'studio' | 'proxy' | 'gallery';
const lanes = { studio: 1, proxy: 2, gallery: 3 };
const thumbNames = { 256: 'small', 512: 'medium', 768: 'large' } as const;

function previewMode(params: URLSearchParams) {
  const raw = (params.get('preview') || '').trim().toLowerCase();
  return raw ? mediaOption(raw) || 8 : 0;
}

export const viewerHint = (url: URL) => previewMode(url.searchParams) === 4;
export const galleryStill = (path: string) => {
  const kind = mediaOption(extname(path).toLowerCase());
  return kind === 1 || kind === 2;
};

export function thumbnailPlan(params: URLSearchParams, lane: Lane, remote: boolean) {
  const rules = generationRules();
  const sizeKey = lane === 'proxy' ? 'small' : params.get('size') || '';
  const sizePx = rules.mediaThumb(mediaOption(lane === 'gallery' ? sizeKey.toLowerCase() : sizeKey), +(lane === 'gallery'));
  const q = params.get('q') || '';
  const quality = rules.mediaQuality(lanes[lane], lane === 'gallery' ? Number(q) : Number.parseInt(q, 10), +remote, 1);
  return { size: thumbNames[sizePx], sizePx, quality };
}

export function mediaPlan(params: URLSearchParams, lane: Lane, path: string, enabled: boolean, ranged = false) {
  const api = generationRules();
  const mode = lane !== 'proxy' && params.get('original') === '1' ? 0 : previewMode(params);
  const downloadMode = (params.get('download') || '').trim() === '1';
  const resize = (params.get('gpr') || '1').trim() !== '0';
  const flags = api.mediaPreview(lanes[lane], mode, mediaOption(extname(path).toLowerCase()),
    +enabled, +downloadMode, +ranged, +resize);
  const remoteOptimized = !!(flags & 4);
  const q = params.get('gpq');
  const parsed = lane === 'proxy' ? Number.parseInt(q || '', 10) : q === null ? NaN : Number(q);
  const maxLongSide = api.mediaSide(lanes[lane], Number(params.get('gpm')), +params.has('gpm'), +remoteOptimized);
  const quality = api.mediaQuality(lanes[lane], parsed, +remoteOptimized, 0);
  return { grid: !!(flags & 1), viewer: !!(flags & 2), setGrid: !!(flags & 8),
    remoteOptimized, maxLongSide, quality, downloadMode };
}

export function optimizeBridgeQuery(targetPath: string, params: URLSearchParams) {
  if (targetPath === '/api/fs/thumbnail') {
    const plan = thumbnailPlan(params, 'proxy', true);
    params.set('size', plan.size);
    params.set('q', String(plan.quality));
    return true;
  }
  if (targetPath !== '/api/fs/image') return false;
  const plan = mediaPlan(params, 'proxy', (params.get('path') || '').trim(), true);
  if (!plan.remoteOptimized) return false;
  if (plan.setGrid) params.set('preview', 'grid');
  params.set('gpr', '1');
  params.set('gpm', String(plan.maxLongSide));
  params.set('gpq', String(plan.quality));
  return true;
}

export function deliverRemoteEvent(
  state: { lastPreviewAt: number; lastProgressAt: number }, now: number, preview: boolean,
  data: { step?: unknown; progress?: unknown; maxStep?: unknown; progressMax?: unknown },
) {
  const key = preview ? 'lastPreviewAt' : 'lastProgressAt';
  if (!generationRules().remoteEvent(+preview, now - state[key],
    preview ? 0 : Number(data.step ?? data.progress) || 0, preview ? 0 : Number(data.maxStep ?? data.progressMax) || 0)) return false;
  state[key] = now;
  return true;
}
