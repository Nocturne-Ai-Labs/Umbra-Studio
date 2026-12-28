import { basename, extname } from 'node:path';
import type { CensorReviewSettings, CensorReviewTarget } from '../../shared/umbra-ui/censorReview';
import { runBlood } from './BloodSession';
import { CoreError } from './CoreError';
import { CensorReviewError } from './ReviewProject';

type Rect = { x: number; y: number; width: number; height: number; maskPngBase64?: string };
type Format = 'png' | 'jpeg' | 'webp';
type FormPlan = {
  mode: 'overlay' | 'mosaic';
  autoDetect: boolean;
  targets: CensorReviewTarget[];
  regions: Rect[];
  format: Format;
  resizeEnabled: boolean;
  outputExtension: '.mp4' | '.jpg' | '.png' | '.webp' | '.gif';
};
type FileRef = Pick<File, 'name' | 'size'>;
export function imageUpload(entry: File | string | null): File | undefined {
  return entry && typeof entry !== 'string' && typeof entry.name === 'string' &&
    typeof entry.arrayBuffer === 'function' && entry.size > 0 ? entry : undefined;
}

export async function watermarkAssetStem(watermark?: FileRef) {
  const name = watermark?.name || '';
  const raw = basename(name.trim().replace(/\\/g, '/'));
  return runBlood<string>('image-tools', {
    action: 'asset', name, size: watermark?.size, extension: extname(name).toLowerCase(),
    stem: raw.slice(0, raw.length - extname(raw).length),
  });
}

export function imageToolForm(
  kind: 'censor' | 'watermark' | 'gif', form: { get(key: string): unknown; has(key: string): boolean },
  source: FileRef | undefined, gallerySourcePath: string, asset?: FileRef, savedPath?: string,
) {
  const name = source ? source.name : basename(gallerySourcePath);
  const assetName = asset ? asset.name : basename(savedPath || '');
  const field = (key: string) => String(form.get(key) || '');
  return runBlood<FormPlan>('image-tools', {
    action: 'form', kind,
    hasSource: !!source || !!gallerySourcePath, source: name, extension: extname(name).toLowerCase(), size: source?.size,
    hasAsset: !!asset || !!savedPath, asset: assetName, assetExtension: extname(assetName).toLowerCase(), assetSize: asset?.size,
    imageFormat: field('imageFormat'), resizeEnabled: field('resizeEnabled'),
    ...(kind === 'censor' ? {
      mode: field('mode'), regionMode: field('regionMode'), autoDetect: form.has('autoDetect') ? field('autoDetect') : undefined,
      targets: field('targets'), manualRegions: field('manualRegions'),
      x: field('x'), y: field('y'), width: field('width'), height: field('height'),
    } : {}),
  });
}

type DetectorOptions = { targets: CensorReviewTarget[]; threshold?: number; padding?: number; reviewThreshold?: number };
export type DetectorPlan = {
  labels: string[]; specialist: boolean; threshold: number; padding: number; reviewThreshold?: number | null;
};
export function detectorPlan({ targets, threshold, padding, reviewThreshold }: DetectorOptions) {
  return runBlood<DetectorPlan>('image-tools', { action: 'detector', targets, threshold, padding, reviewThreshold });
}

type Detection = Rect & {
  index: number; target: CensorReviewTarget; reviewOnly: boolean; score: number;
  maskKind: 'contour' | 'box-fallback'; maskScore: number;
};

export async function detectorResults(
  { targets, threshold, padding, reviewThreshold }: DetectorOptions, raw: any,
) {
  const rows: any[] = Array.isArray(raw?.detections) ? raw.detections : [];
  const result = await runBlood<{ warnings: string[]; detections: Detection[] }>('image-tools', {
    action: 'detections', targets, threshold, padding, reviewThreshold, warnings: raw?.warnings,
    detections: rows.map(r => ({
      label: r?.label, reviewOnly: r?.reviewOnly, score: r?.score,
      x: r?.x, y: r?.y, width: r?.width, height: r?.height, maskKind: r?.maskKind, maskScore: r?.maskScore,
      hasMask: typeof r?.maskPngBase64 === 'string' && !!r.maskPngBase64,
    })),
  });
  return {
    warnings: result.warnings,
    detections: result.detections.map(({ index, reviewOnly, ...r }) => ({
      ...r, ...(reviewOnly ? { reviewOnly: true } : {}),
      maskPngBase64: r.maskKind === 'contour' ? rows[index].maskPngBase64 as string : undefined,
    })),
  };
}

type Metadata = { width?: number; height?: number; orientation?: number; pages?: number };
type FrameOptions = {
  placement?: { x: number; y: number; scale: number; opacity: number };
  outputWidth?: number;
  exportSettings?: { resizeEnabled: boolean; longEdge: number; quality: number; format: Format };
  mosaicSize?: number;
};
type FramePlan = {
  originalWidth: number; originalHeight: number; outputWidth: number; outputHeight: number;
  watermarkWidth: number; x: number; y: number; opacity: number;
  resizeEnabled: boolean; quality: number; format: Format; block: number;
};

export function imageFrame(
  kind: 'image' | 'video' | 'gif' | 'import', options: FrameOptions, metadata: Metadata = {},
) {
  const { width, height, orientation, pages } = metadata;
  const { x, y, scale, opacity } = options.placement || {};
  const { resizeEnabled, longEdge, format, quality } = options.exportSettings || {};
  return runBlood<FramePlan>('image-tools', {
    action: 'frame', kind, width, height, orientation, pages, x, y, scale, opacity, resizeEnabled,
    longEdge, format, quality, outputWidth: options.outputWidth, mosaicSize: options.mosaicSize,
  });
}

const geometry = ({ x, y, width, height, maskPngBase64 }: Rect) => ({ x, y, width, height, masked: !!maskPngBase64 });
export async function normalizeImageRegions(manual: Rect[], auto: Rect[]) {
  const source = [...manual, ...auto];
  if (!source.length) return { manual: [], auto: [] };
  const plan = await runBlood<Rect[]>('image-tools', { action: 'regions', normalize: true, regions: source.map(geometry) });
  if (plan.length !== source.length) throw new Error('Invalid native censor region count.');
  const regions = plan.map((rect, index) => ({ ...rect, maskPngBase64: source[index].maskPngBase64 }));
  return { manual: regions.slice(0, manual.length), auto: regions.slice(manual.length) };
}

type Box = { left: number; top: number; width: number; height: number; overlaps: boolean };
export async function imageBoxes(width: number, height: number, regions: Rect[], overlap = false) {
  const boxes = await runBlood<Box[]>('image-tools', { action: 'regions', width, height, overlap, regions: regions.map(geometry) });
  if (boxes.length !== regions.length) throw new Error('Invalid native censor region count.');
  return boxes;
}

async function review<T>(action: string, request: object): Promise<T> {
  try {
    return await runBlood<T>('image-tools', { ...request, action });
  } catch (error) {
    if (error instanceof CoreError) throw new CensorReviewError(error.message, error.status);
    throw error;
  }
}

export function reviewSettings(value: unknown) {
  const v = (value || {}) as CensorReviewSettings;
  return review<CensorReviewSettings>('settings', {
    autoDetect: v.autoDetect, targets: v.targets, cutoff: v.cutoff, reviewThreshold: v.reviewThreshold, padding: v.padding,
    mosaicSize: v.mosaicSize, mode: v.mode, overlayPath: v.overlayPath, resizeEnabled: v.resizeEnabled,
    longEdge: v.longEdge, format: v.format, quality: v.quality,
  });
}
