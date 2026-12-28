import { generationRules } from './native/GenerationRules';
import { modelMediaOrigin, modelMediaType } from './native/DownloadRules';

export class ModelMediaUrlError extends Error {}

function checkedMediaUrl(url: URL, redirect: boolean) {
  const origin = modelMediaOrigin(url, redirect);
  if (origin === 5) throw new ModelMediaUrlError('Unsupported media URL redirect');
  if (origin === 4) throw new ModelMediaUrlError('Unsupported media host');
  if (origin !== 1 && origin !== 2) throw new ModelMediaUrlError('Unsupported media URL');
  // Upgrade legacy HTTP only on the initial request.
  url.protocol = 'https:';
  if (url.protocol !== 'https:') throw new ModelMediaUrlError('Unsupported media URL');
  return { url, authorize: origin === 1 };
}

export function validateModelMediaUrl(value: string) {
  return checkedMediaUrl(new URL(value), false).url;
}

export function isSafeModelMediaType(value: string) {
  return !!modelMediaType(value.trim().toLowerCase());
}

const errors = ['', '', 'Too many media redirects', '', 'Unsupported media content type',
  'Media exceeds cache size limit', 'Empty media response', 'Incomplete media response'];

type MediaFetchOptions = { maxBytes?: number; timeoutMs?: number; signal?: AbortSignal };

// Repair and download-worker thumbnails need an in-memory image. The
// model manager uses the streaming adapter directly for larger videos.
export async function fetchModelMedia(value: string, token = '', options: MediaFetchOptions = {}) {
  const chunks: Uint8Array[] = [];
  const { mimeType, sizeBytes } = await streamModelMedia(value, token, options, chunk => { chunks.push(chunk); });
  return { bytes: Buffer.concat(chunks, sizeBytes), mimeType };
}

export async function streamModelMedia(
  value: string,
  token: string,
  options: MediaFetchOptions,
  receive: (chunk: Uint8Array, mimeType: string) => void | Promise<void>,
): Promise<{ sizeBytes: number; mimeType: string }> {
  const rules = generationRules();
  const maxBytes = options.maxBytes ?? rules.modelMediaControl(4, 0, 0, 0);
  const timeout = AbortSignal.timeout(options.timeoutMs ?? rules.modelMediaControl(4, 1, 0, 0));
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  let request = checkedMediaUrl(new URL(value), false);
  for (let redirects = 0; ; redirects++) {
    signal.throwIfAborted();
    const { url, authorize } = request;
    const headers = new Headers({ 'User-Agent': 'UmbraStudio', Accept: 'image/*,video/*;q=0.9', 'Accept-Encoding': 'identity' });
    if (authorize && token.trim()) headers.set('Authorization', `Bearer ${token.trim()}`);
    const response = await fetch(url, { headers, signal, redirect: 'manual' });
    const mimeType = (response.headers.get('content-type') || '').split(';', 1)[0].trim().toLowerCase();
    const size = Number(response.headers.get('content-length') || 0);
    const encoding = response.headers.get('content-encoding')?.trim().toLowerCase();
    const encoded = +!!(encoding && encoding !== 'identity');
    const kind = modelMediaType(mimeType);
    const check = (step: number, received: number) =>
      rules.modelMediaHttp(step, response.status, kind, redirects, size, maxBytes, received, encoded);
    const decision = check(0, 0);
    if (decision || signal.aborted) {
      await response.body?.cancel().catch(() => undefined);
      signal.throwIfAborted();
      if (decision === 1 || decision === 2) {
        const location = response.headers.get('location');
        if (!location) throw new Error('Media redirect is missing its destination');
        request = checkedMediaUrl(new URL(location, url), true);
        if (decision === 1) continue;
      }
      if (decision === 3) throw new Error('Media fetch failed (' + response.status + ')');
      throw new Error(errors[decision]);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Media stream unavailable');
    const cancel = () => { void reader.cancel().catch(() => undefined); };
    signal.addEventListener('abort', cancel, { once: true });
    let bytesRead = 0;
    try {
      while (true) {
        signal.throwIfAborted();
        const next = await reader.read();
        signal.throwIfAborted();
        if (!next.done) bytesRead += next.value.byteLength;
        const failure = check(next.done ? 2 : 1, bytesRead);
        if (failure) throw new Error(errors[failure]);
        if (next.done) break;
        if (next.value.byteLength) await receive(next.value, mimeType);
      }
      return { sizeBytes: bytesRead, mimeType };
    } finally {
      signal.removeEventListener('abort', cancel);
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
}
