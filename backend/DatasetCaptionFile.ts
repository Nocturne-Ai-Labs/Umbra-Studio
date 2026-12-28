// Matches the largest caption the concept image listing will display.
export const MAX_DATASET_CAPTION_BYTES = 1024 * 1024;
// JSON.stringify can turn a one-byte control character into a six-byte \u escape.
export const MAX_DATASET_CAPTION_REQUEST_BYTES = MAX_DATASET_CAPTION_BYTES * 6 + 8 * 1024;

export class DatasetCaptionTooLargeError extends Error {
  constructor() {
    super('Dataset caption exceeds the 1 MiB limit.');
    this.name = 'DatasetCaptionTooLargeError';
  }
}

export function checkDatasetCaptionSize(text: string): string {
  if (Buffer.byteLength(text, 'utf8') > MAX_DATASET_CAPTION_BYTES) {
    throw new DatasetCaptionTooLargeError();
  }
  return text;
}
