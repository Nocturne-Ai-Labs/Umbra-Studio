import { readBoundedStream, RequestBodyTooLargeError } from './BoundedRequestBody';

export async function fetchComfyOutput(
  url: string,
  options: { maxBytes: number; timeoutMs?: number },
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const response = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
  });
  const declaredSize = Number(response.headers.get('content-length') || 0);
  if (!response.ok || declaredSize > options.maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    if (!response.ok) throw new Error(`Unable to load the ComfyUI output (${response.status}).`);
    throw new Error('ComfyUI output exceeds the image size limit.');
  }
  if (!response.body) throw new Error('ComfyUI returned an empty image output.');
  const { chunks, bytes } = await readBoundedStream(response.body, options.maxBytes).catch(error => {
    if (error instanceof RequestBodyTooLargeError) throw new Error('ComfyUI output exceeds the image size limit.');
    throw error;
  });
  if (!bytes) throw new Error('ComfyUI returned an empty image output.');
  const encoding = response.headers.get('content-encoding')?.trim().toLowerCase();
  if ((!encoding || encoding === 'identity') && declaredSize > 0 && bytes !== declaredSize) {
    throw new Error('ComfyUI returned an incomplete image output.');
  }
  return {
    bytes: Buffer.concat(chunks, bytes),
    contentType: String(response.headers.get('content-type') || 'image/png').split(';')[0].trim() || 'image/png',
  };
}
