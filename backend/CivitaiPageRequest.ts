import { catalogPrefix, catalogRetryDelay, catalogTimeout, catalogRetry } from './native/ModelIntake';

type PageResult<T> = { ok: boolean; status: number; data: T; details: string; fallback?: boolean };

// Failed pages can be arbitrarily large HTML documents. Only a bounded
// prefix is returned to Studio. Release the unread stream promptly.
async function errorPrefix(response: Response, signal: AbortSignal) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  const limit = catalogPrefix('search');
  let remaining = limit * 4 + 4;
  const stop = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', stop, { once: true });
  let complete = false;
  try {
    while (text.length < limit && remaining > 0) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) { complete = true; break; }
      if (!value.byteLength) {
        await new Promise<void>(resolve => setImmediate(resolve));
        continue;
      }
      const chunk = value.subarray(0, remaining);
      remaining -= chunk.length;
      text += decoder.decode(chunk, { stream: true });
    }
    return (text + decoder.decode()).slice(0, limit);
  } finally {
    signal.removeEventListener('abort', stop);
    if (!complete && !signal.aborted) stop();
    reader.releaseLock();
  }
}

export async function requestCivitaiPage<T>(
  url: URL,
  headers: Headers,
  options: {
    signal?: AbortSignal;
    timeoutMs?: number;
    attemptTimeoutMs?: number;
    retryDelayMs?: number;
    fetcher?: typeof fetch;
  } = {},
): Promise<PageResult<T>> {
  const budget = AbortSignal.timeout(options.timeoutMs ?? catalogTimeout('search'));
  const overall = options.signal ? AbortSignal.any([budget, options.signal]) : budget;
  const fetcher = options.fetcher ?? fetch;
  for (let attempt = 0; ; attempt += 1) {
    overall.throwIfAborted();
    const signal = AbortSignal.any([overall, AbortSignal.timeout(options.attemptTimeoutMs ?? catalogTimeout('attempt'))]);
    let failed: PageResult<T> | undefined;
    let networkError: unknown;
    let after = 0;
    try {
      const response = await fetcher(url, { headers, signal });
      if (signal.aborted) {
        void response.body?.cancel().catch(() => {});
        throw signal.reason;
      }
      if (response.ok) {
        const data = await response.json() as T;
        // A provider may finish decoding after this attempt has expired.
        signal.throwIfAborted();
        return { ok: true, status: response.status, data, details: '' };
      }
      const details = await errorPrefix(response, signal);
      failed = { ok: false, status: response.status, data: {} as T, details };
      const hint = response.headers.get('Retry-After');
      if (hint) {
        const seconds = Number(hint);
        after = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(hint) - Date.now();
      }
    } catch (error) {
      if (overall.aborted) throw overall.reason;
      if (error instanceof SyntaxError) throw error;
      networkError = error;
    }
    const rule = await catalogRetry(attempt, failed?.status ?? null, options.retryDelayMs ?? catalogRetryDelay(), after);
    overall.throwIfAborted();
    if (!rule.retry) {
      if (!failed) throw networkError;
      if (rule.fallback) failed.fallback = true;
      return failed;
    }
    await new Promise<void>((resolve, reject) => {
      const finish = () => { overall.removeEventListener('abort', abort); resolve(); };
      const timer = setTimeout(finish, rule.delay);
      const abort = () => { clearTimeout(timer); overall.removeEventListener('abort', abort); reject(overall.reason); };
      overall.addEventListener('abort', abort, { once: true });
      if (overall.aborted) abort();
    });
  }
}

export function civitaiPageError(error: unknown): string {
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return 'CivitAI is taking too long to respond. Please try again.';
  }
  return error instanceof Error ? error.message : 'CivitAI page request failed';
}
