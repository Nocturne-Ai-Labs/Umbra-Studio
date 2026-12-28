import type { CensorReviewItem as Item } from '../../shared/umbra-ui/censorReview';
import { runBlood } from './BloodSession';
import { CoreError } from './CoreError';
import { CensorReviewError } from './ReviewProject';

export type ReviewChange =
  | { event: 'edited' | 'approve' | 'reject' | 'original' | 'registered' }
  | { event: 'detected'; floor: number }
  | { event: 'rendered'; previewFile: string; maskFile: string; censored: boolean }
  | { event: 'failure'; message: string }
  | { event: 'receipt'; path: string; directory: string; unchanged: boolean };

async function flow<T>(action: string, fields: object): Promise<T> {
  try {
    return await runBlood<T>('review-flow', { action, ...fields });
  } catch (error) {
    if (error instanceof CoreError) throw new CensorReviewError(error.message, error.status);
    throw error;
  }
}

export function reviewExtension(name: string) {
  return flow<boolean>('extension', { name });
}

export function reviewSize(size: number, preview = false) {
  return flow<boolean>('size', { size, preview });
}

export function reviewExport(item: Item, directory: string, stem: string, sourceMatches: boolean) {
  const { previewFile, sourceFile, censored, lastExport, editRevision } = item;
  return flow<{ stem: string; previous: boolean; register: boolean }>('export', {
    previewFile, sourceFile, censored, lastExport, editRevision, directory, stem, sourceMatches,
  });
}
