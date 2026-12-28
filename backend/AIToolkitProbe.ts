import { generationRules } from './native/GenerationRules';

type HttpFetch = (input: URL, init: RequestInit) => Promise<Response>;

// AI-Toolkit's UI exposes its authenticated state at /api/auth. A bare open
// port or a generic 200 page can belong to an unrelated local application.
export async function probeAIToolkit(url: string, request: HttpFetch = fetch, timeoutMs = 1200, authToken?: string, parent?: AbortSignal): Promise<boolean> {
  try {
    const target = new URL('/api/auth', url);
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return false;
    if (parent?.aborted) return false;
    const { toolProbe } = generationRules();
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = parent ? AbortSignal.any([parent, timeout]) : timeout;
    const response = await request(target, {
      method: 'GET', redirect: 'manual', signal,
      ...(authToken ? { headers: { Authorization: `Bearer ${authToken}` } } : {}),
    });
    const json = (response.headers.get('content-type') || '').toLowerCase().includes('application/json');
    const declared = Number(response.headers.get('content-length') || 0);
    if (!toolProbe(1, +signal.aborted | (+response.ok << 1) | (+json << 2), declared)) {
      await response.body?.cancel().catch(() => undefined);
      return false;
    }
    const reader = response.body?.getReader();
    if (!reader) return false;
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (!toolProbe(2, +signal.aborted, size)) return false;
        chunks.push(next.value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    const result = JSON.parse(Buffer.concat(chunks.map(chunk => Buffer.from(chunk)), size).toString('utf8'));
    const object = !!result && typeof result === 'object' && !Array.isArray(result);
    return !!toolProbe(3, +signal.aborted | (+object << 1) | (+(result?.isAuthenticated === true) << 2), size);
  } catch {
    return false;
  }
}
