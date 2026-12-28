import sharp from 'sharp';
import type { ReviewRenderPlan } from './native/ReviewProject';
import type { CensorReviewRect } from '../shared/umbra-ui/censorReview';
import type { UmbraUiCensorRegion } from './UmbraUiMediaToolsService';
import { unionCensorRegions } from './UmbraUiCensorMaskService';

export async function renderCensorReviewMask(
  width: number,
  height: number,
  auto: UmbraUiCensorRegion[],
  rectangles: CensorReviewRect[],
  paths: ReviewRenderPlan['paths'],
): Promise<{ bytes: Buffer; hasCoverage: boolean }> {
  const automatic = await unionCensorRegions(width, height, auto, 3);
  const combined = await unionCensorRegions(width, height, [
    ...(automatic ? [automatic] : []),
    ...rectangles.filter((rect) => rect.enabled),
  ]);
  const base = combined
    ? Buffer.from(combined.maskPngBase64!, 'base64')
    : await sharp({ create: { width, height, channels: 3, background: '#000000' } })
        .png()
        .toBuffer();
  // Blood builds the path fragment exclusively from validated numeric coordinates.
  const composite = paths
    ? sharp(base).composite([
        {
          input: Buffer.from(
            `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${paths}</svg>`,
          ),
        },
      ])
    : sharp(base);
  const raw = await composite.removeAlpha().greyscale().raw().toBuffer();
  return {
    bytes: await sharp(raw, { raw: { width, height, channels: 1 } })
      .png()
      .toBuffer(),
    hasCoverage: raw.some((value) => value > 0),
  };
}

export async function censorReviewOverlayRegions(
  mask: Buffer,
  width: number,
  height: number,
  boxes: ReviewRenderPlan['boxes'],
): Promise<UmbraUiCensorRegion[]> {
  const result: UmbraUiCensorRegion[] = [];
  for (const b of boxes) {
    const w = b.right - b.left,
      h = b.bottom - b.top;
    if (w <= 0 || h <= 0) continue;
    const pixels = await sharp(mask)
      .extract({ left: b.left, top: b.top, width: w, height: h })
      .greyscale()
      .raw()
      .toBuffer();
    if (!pixels.some((value) => value > 0)) continue;
    const cropped = await sharp(pixels, { raw: { width: w, height: h, channels: 1 } })
      .png()
      .toBuffer();
    result.push({
      x: b.left / width,
      y: b.top / height,
      width: w / width,
      height: h / height,
      maskPngBase64: cropped.toString('base64'),
    });
  }
  return result;
}
