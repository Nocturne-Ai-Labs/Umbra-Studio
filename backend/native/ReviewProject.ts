import type { CensorReviewItem } from '../../shared/umbra-ui/censorReview';
import { runBlood } from './BloodSession';
import { CoreError } from './CoreError';

export class CensorReviewError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

async function plan<T>(request: object): Promise<T> {
  try {
    return await runBlood<T>('review-project', request);
  } catch (error) {
    if (error instanceof CoreError) throw new CensorReviewError(error.message, error.status);
    throw error;
  }
}

export interface ReviewRenderPlan {
  autoIndices: number[];
  paths: string;
  boxes: Array<{ left: number; top: number; right: number; bottom: number }>;
}

export function planReviewRender(
  item: Pick<CensorReviewItem, 'width' | 'height' | 'rectangles' | 'strokes' | 'regions' | 'settings'>,
) {
  const { autoDetect, cutoff, targets, mode } = item.settings;
  return plan<ReviewRenderPlan>({
    action: 'render', width: item.width, height: item.height,
    overlay: mode === 'overlay', autoDetect, cutoff, targets,
    rectangles: item.rectangles, strokes: item.strokes,
    regions: item.regions.map(({ enabled, reviewOnly, score, target, x, y, width, height }) =>
      ({ enabled, reviewOnly, score, target, x, y, width, height })),
  });
}
