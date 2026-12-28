import type { CensorReviewItem as Item, CensorReviewSettings as Settings } from '../../shared/umbra-ui/censorReview';
import type { UmbraUiCensorDetection } from '../UmbraUiCensorDetectorService';
import { runBlood } from './BloodSession';
import { CoreError } from './CoreError';
import { CensorReviewError } from './ReviewProject';

async function stage<T>(action: string, fields: object): Promise<T> {
  try {
    return await runBlood<T>('review-stages', { action, ...fields });
  } catch (error) {
    if (error instanceof CoreError) throw new CensorReviewError(error.message, error.status);
    throw error;
  }
}

// Detector masks stay in the host. The response binds each temporary ID to
// a region and an optional output, in the exact order the detector returned.
export function reviewDetections(rows: UmbraUiCensorDetection[], uuid: () => string) {
  return stage<Item['regions']>('detections', {
    regions: rows.map(({ x, y, width, height, score, target, maskKind, maskPngBase64, reviewOnly }) => ({
      x, y, width, height, score, target, maskKind, reviewOnly, id: uuid(), hasMask: !!maskPngBase64,
    })),
  });
}

type Outputs = { previewFile: string; maskFile: string; coverage: 'empty' | 'overlay' | 'full' };
export function reviewOutputs(token: string, settings: Pick<Settings, 'format' | 'mode'>, covered: boolean) {
  return stage<Outputs>('render', { token, format: settings.format, mode: settings.mode, covered });
}
