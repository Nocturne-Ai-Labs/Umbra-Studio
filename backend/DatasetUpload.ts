import { generationRules } from './native/GenerationRules';
import { datasetText } from './native/DatasetImportRules';
export class DatasetUploadTooLargeError extends Error {}

/** Bound multipart bytes before parsing; Content-Length alone is not trustworthy for chunked requests. */
export async function parseDatasetUploadFormData(request: Request, maxBytes: number) {
  const contentType = request.headers.get('content-type') || '';
  const rules = generationRules();
  const field = datasetText(rules, contentType.slice(0, 20));
  if (rules.importHttp(field.byteOffset, field.length, 2, 0, 0)) {
    throw new Error('Expected a multipart image upload.');
  }
  const contentLength = request.headers.get('content-length');
  if (contentLength && rules.importBytes(4, Number(contentLength), 0, maxBytes)) throw new DatasetUploadTooLargeError('Upload is too large.');
  if (!request.body) throw new Error('Image upload is empty.');

  const chunks: Buffer[] = [];
  let total = 0;
  const reader = request.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (rules.importBytes(4, total, 0, maxBytes)) {
        await reader.cancel();
        throw new DatasetUploadTooLargeError('Upload is too large.');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return new Response(Buffer.concat(chunks, total), { headers: { 'Content-Type': contentType } }).formData();
}
