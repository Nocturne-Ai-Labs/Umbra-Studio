import * as fs from 'fs/promises';
import { dirname } from 'path';
import { MediaPixels } from './native/MediaPixels';
import { imageFrame, imageBoxes, normalizeImageRegions } from './native/ImageTools';
import sharp, { type OverlayOptions, type Sharp } from 'sharp';
import { MediaExport, exportVideo, exportVideoPath } from './native/MediaExport';

export interface UmbraUiWatermarkPlacement {
  x: number;
  y: number;
  scale: number;
  opacity: number;
}

export type UmbraUiImageExportFormat = 'png' | 'jpeg' | 'webp';

export interface UmbraUiImageExportSettings {
  resizeEnabled: boolean;
  longEdge: number;
  format: UmbraUiImageExportFormat;
  quality: number;
}

export interface UmbraUiCensorRegion {
  x: number;
  y: number;
  width: number;
  height: number;
  maskPngBase64?: string;
}

export type UmbraUiImageCensorMode = 'mosaic' | 'overlay';

async function writeImage(
  output: Sharp, outputPath: string,
  exportSettings: Pick<UmbraUiImageExportSettings, 'format' | 'quality'>, signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  await fs.mkdir(dirname(outputPath), { recursive: true });
  signal?.throwIfAborted();
  if (exportSettings.format === 'jpeg') {
    await output.flatten({ background: '#ffffff' }).jpeg({ quality: exportSettings.quality, chromaSubsampling: '4:4:4' }).toFile(outputPath);
  } else if (exportSettings.format === 'webp') {
    await output.webp({ quality: exportSettings.quality, smartSubsample: true }).toFile(outputPath);
  } else {
    await output.png({ compressionLevel: 9 }).toFile(outputPath);
  }
}

export function isUmbraUiWatermarkVideo(path: string): boolean {
  return exportVideoPath(path, true);
}

async function applyImageWatermark(options: {
  sourcePath: string;
  watermarkPath: string;
  outputPath: string;
  placement: UmbraUiWatermarkPlacement;
  exportSettings: UmbraUiImageExportSettings;
  signal?: AbortSignal;
}): Promise<void> {
  const source = sharp(options.sourcePath).rotate();
  const exportSettings = await imageFrame('image', options, await source.metadata());
  const { outputWidth: sourceWidth, outputHeight: sourceHeight, watermarkWidth } = exportSettings;
  const placement = exportSettings;
  if (exportSettings.resizeEnabled) {
    source.resize({ width: sourceWidth, height: sourceHeight, fit: 'fill', kernel: sharp.kernel.lanczos3 });
  }
  const watermark = await sharp(options.watermarkPath)
    .rotate()
    .resize({
      width: watermarkWidth,
      height: sourceHeight,
      fit: 'inside',
      withoutEnlargement: false,
    })
    .ensureAlpha()
    .png()
    .toBuffer();
  const watermarkMetadata = await sharp(watermark).metadata();
  const overlayWidth = Math.max(1, Number(watermarkMetadata.width) || watermarkWidth);
  const overlayHeight = Math.max(1, Number(watermarkMetadata.height) || 1);
  const left = Math.round((sourceWidth - overlayWidth) * placement.x);
  const top = Math.round((sourceHeight - overlayHeight) * placement.y);
  const opacityOverlay = Buffer.from(
    `<svg width="${overlayWidth}" height="${overlayHeight}" xmlns="http://www.w3.org/2000/svg">`
      + `<image width="${overlayWidth}" height="${overlayHeight}" opacity="${placement.opacity}" href="data:image/png;base64,${watermark.toString('base64')}"/>`
      + '</svg>',
  );

  const output = source.composite([{ input: opacityOverlay, left, top, blend: 'over' }]);
  await writeImage(output, options.outputPath, exportSettings, options.signal);
}

export async function applyUmbraUiWatermark(options: {
  comfyRoot: string;
  sourcePath: string;
  watermarkPath: string;
  outputPath: string;
  workDirectory: string;
  placement: UmbraUiWatermarkPlacement;
  exportSettings: UmbraUiImageExportSettings;
  outputWidth?: number;
  signal?: AbortSignal;
}): Promise<'image' | 'video'> {
  options.signal?.throwIfAborted();
  if (isUmbraUiWatermarkVideo(options.sourcePath)) {
    const frame = await imageFrame('video', options);
    await exportVideo(MediaExport.Watermark, options, {
      width: frame.outputWidth, mark: options.watermarkPath, logo: frame.watermarkWidth,
      x: frame.x.toFixed(4), y: frame.y.toFixed(4), opacity: frame.opacity.toFixed(4),
    });
    return 'video';
  }
  await applyImageWatermark(options);
  return 'image';
}

export async function applyUmbraUiImageCensor(options: {
  sourcePath: string;
  outputPath: string;
  mode: UmbraUiImageCensorMode;
  overlayPath?: string;
  region?: UmbraUiCensorRegion;
  regions?: UmbraUiCensorRegion[];
  autoRegions?: UmbraUiCensorRegion[];
  mosaicSize: number;
  exportSettings: UmbraUiImageExportSettings;
  signal?: AbortSignal;
}): Promise<boolean> {
  options.signal?.throwIfAborted();
  const requested = options.regions ?? (options.region ? [options.region] : []);
  const source = sharp(options.sourcePath).rotate();
  const exportSettings = await imageFrame('image', options, await source.metadata());
  const { originalWidth, originalHeight, outputWidth, outputHeight, block } = exportSettings;
  const normalized = await normalizeImageRegions(requested, options.autoRegions || []);
  let regions: UmbraUiCensorRegion[] = normalized.manual;
  if (options.autoRegions !== undefined) {
    const { unionCensorRegions } = await import('./UmbraUiCensorMaskService');
    const autoMask = await unionCensorRegions(originalWidth, originalHeight, normalized.auto, 3, options.signal);
    if (autoMask) regions.unshift(autoMask);
    if (options.mode === 'mosaic') {
      const combined = await unionCensorRegions(originalWidth, originalHeight, regions, 0, options.signal);
      regions = combined ? [combined] : [];
    }
  }
  options.signal?.throwIfAborted();
  const prepared = await source
    .resize(exportSettings.resizeEnabled ? { width: outputWidth, height: outputHeight, fit: 'fill', kernel: sharp.kernel.lanczos3 } : undefined)
    .ensureAlpha()
    .png()
    .toBuffer();
  const writeOutput = (image: Sharp) => writeImage(image, options.outputPath, exportSettings, options.signal);
  if (regions.length === 0) {
    await writeOutput(sharp(prepared));
    return false;
  }
  const compositeLayers: OverlayOptions[] = [];
  // Keep the working frame private until the worker has accepted every
  // tile. Changing RGB in place preserves the source alpha exactly.
  const mosaicPixels = options.mode === 'mosaic'
    ? await sharp(prepared).ensureAlpha().raw().toBuffer()
    : undefined;
  const boxes = await imageBoxes(outputWidth, outputHeight, regions, !!mosaicPixels);
  let worker: MediaPixels | undefined;
  try {
    for (const [index, region] of regions.entries()) {
      options.signal?.throwIfAborted();
      const { left, top, width, height, overlaps } = boxes[index];
      const mask = region.maskPngBase64 ? await sharp(Buffer.from(region.maskPngBase64, 'base64'))
        .resize({ width, height, fit: 'fill', kernel: sharp.kernel.nearest })
        .removeAlpha().greyscale().raw().toBuffer() : undefined;

      if (mosaicPixels) {
        // Disjoint regions already contain their original samples. Where
        // regions overlap, average the pristine crop and blend into the
        // destination left by prior regions, in the caller's order.
        const rect = { left, top, width, height };
        const original = overlaps ? await sharp(prepared).extract(rect).ensureAlpha().raw().toBuffer() : undefined;
        worker ??= new MediaPixels(options.signal);
        await worker.apply(mosaicPixels, { ...rect, stride: outputWidth, block, mask, original });
        continue;
      }

      if (!options.overlayPath) throw new Error('Choose a censor overlay image.');
      let censorLayer = await sharp(options.overlayPath)
        .rotate()
        .resize({ width, height, fit: 'fill', kernel: sharp.kernel.nearest })
        .ensureAlpha()
        .png()
        .toBuffer();
      if (mask) {
        const layer = await sharp(censorLayer).ensureAlpha().raw().toBuffer();
        worker ??= new MediaPixels(options.signal);
        await worker.apply(layer, { width, height, block: 0, mask });
        censorLayer = await sharp(layer, { raw: { width, height, channels: 4 } }).png().toBuffer();
      }
      compositeLayers.push({ input: censorLayer, left, top, blend: 'over' });
    }
  } finally {
    await worker?.close();
  }

  const output = mosaicPixels
    ? sharp(mosaicPixels, { raw: { width: outputWidth, height: outputHeight, channels: 4 } })
    : sharp(prepared).composite(compositeLayers);
  await writeOutput(output);
  return true;
}

export async function convertUmbraUiVideoToGif(options: {
  comfyRoot: string;
  sourcePath: string;
  outputPath: string;
  workDirectory: string;
  width: number;
  signal?: AbortSignal;
}): Promise<void> {
  options.signal?.throwIfAborted();
  const { outputWidth: width } = await imageFrame('gif', { outputWidth: options.width });
  await exportVideo(MediaExport.Gif, options, { width });
}
