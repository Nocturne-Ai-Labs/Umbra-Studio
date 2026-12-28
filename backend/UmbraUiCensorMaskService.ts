import sharp from 'sharp';
import { MediaPixels } from './native/MediaPixels';
import { imageBoxes } from './native/ImageTools';
import type { UmbraUiCensorRegion } from './UmbraUiMediaToolsService';

/** Union in source-image coordinates before rendering, so overlaps share one mosaic grid. */
export async function unionCensorRegions(width: number, height: number, regions: UmbraUiCensorRegion[], edgePixels = 0, signal?: AbortSignal): Promise<UmbraUiCensorRegion | null> {
  if (!regions.length) return null;
  let union: Buffer = Buffer.alloc(width * height);
  signal?.throwIfAborted();
  const boxes = await imageBoxes(width, height, regions);
  const worker = new MediaPixels(signal);
  try {
    for (const [index, region] of regions.entries()) {
      signal?.throwIfAborted();
      const { left, top, width: w, height: h } = boxes[index];
      const mask = region.maskPngBase64
        ? await sharp(Buffer.from(region.maskPngBase64, 'base64')).resize(w, h, { fit: 'fill', kernel: 'nearest' }).removeAlpha().greyscale().raw().toBuffer()
        : Buffer.alloc(w * h, 255);
      await worker.union(union, { left, top, width: w, height: h, stride: width, mask });
    }
  } finally {
    await worker.close();
  }
  if (edgePixels > 0) {
    // libvips morphology treats black as foreground; erode expands a white censor mask.
    union = await sharp(union, { raw: { width, height, channels: 1 } }).greyscale().erode(edgePixels).raw().toBuffer();
  }
  return { x: 0, y: 0, width: 1, height: 1,
    maskPngBase64: (await sharp(union, { raw: { width, height, channels: 1 } }).png().toBuffer()).toString('base64') };
}
