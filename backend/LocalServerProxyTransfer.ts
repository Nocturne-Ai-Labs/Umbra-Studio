import { generationRules } from './native/GenerationRules';
import { proxyBodyMode } from './native/Proxy';
import { proxyTransfer } from './native/ProxyState';

type Reader = Pick<ReadableStreamDefaultReader<Uint8Array>, 'read' | 'cancel' | 'releaseLock'>;

/** One owner releases the reader on EOF, idle expiry, peer loss or downstream cancellation. */
export function relayReader(
  reader: Reader,
  signal: AbortSignal,
  prefix: Uint8Array[] = [],
  transport?: { controller: AbortController; idleMs?: number; detachOnCancel?: boolean },
): ReadableStream<Uint8Array> {
  let owned = true;
  let output: ReadableStreamDefaultController<Uint8Array>;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let next = 0;
  function finish(reason?: unknown, cancel = false) {
    if (!owned) return;
    owned = false;
    signal.removeEventListener('abort', onAbort);
    clearTimeout(timer);
    prefix.length = 0;
    const pending = cancel ? reader.cancel(reason).catch(() => {}) : undefined;
    reader.releaseLock();
    return pending;
  }
  function onAbort() {
    if (!owned) return;
    output.error(signal.reason);
    void finish(signal.reason, true);
  }
  return new ReadableStream<Uint8Array>({
    start(controller) {
      output = controller;
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    },
    async pull() {
      if (!owned) return;
      if (next < prefix.length) {
        output.enqueue(prefix[next++]);
        if (next === prefix.length) prefix.length = 0;
        return;
      }
      if (transport?.idleMs !== undefined) {
        timer = setTimeout(() => transport.controller.abort(new Error('Local server stream stalled')), transport.idleMs);
      }
      try {
        const chunk = await reader.read();
        switch (proxyTransfer.stream(owned, signal.aborted, chunk.done)) {
          case 0: return;
          case 1: output.enqueue(chunk.value); return;
          case 2: output.close(); finish(); return;
          default: onAbort();
        }
      } catch (error) {
        if (!owned) return;
        output.error(error);
        void finish(error, true);
      } finally { clearTimeout(timer); }
    },
    cancel(reason) {
      const pending = finish(reason, true);
      transport?.controller.abort(reason);
      // A remote preview source can hang while acknowledging cancellation.
      if (!transport?.detachOnCancel) return pending;
    },
  }, { highWaterMark: 0 });
}

/** Bound stalls, not total stream duration: downloads and SSE may stay active indefinitely. */
export async function fetchLocalServerProxy(
  url: string,
  init: RequestInit,
  limits: { headersMs?: number; idleMs?: number } = {},
): Promise<Response> {
  const controller = new AbortController();
  const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
  const timeout = setTimeout(() => controller.abort(new Error('Local server response timed out')),
    limits.headersMs ?? generationRules().proxyDeadline(+(!init.method || init.method === 'GET' || init.method === 'HEAD'), 0));
  let upstream: Response;
  try { upstream = await fetch(url, { ...init, signal }); }
  finally { clearTimeout(timeout); }
  if (signal.aborted) {
    void upstream.body?.cancel(signal.reason).catch(() => {});
    throw signal.reason;
  }
  const meta = { status: upstream.status, statusText: upstream.statusText, headers: upstream.headers };
  if (proxyBodyMode(upstream, init.method || 'GET') === 'empty') {
    void upstream.body?.cancel().catch(() => {});
    return new Response(null, meta);
  }
  if (!upstream.body) return upstream;
  const body = relayReader(upstream.body.getReader(), signal, [], {
    controller, idleMs: limits.idleMs ?? generationRules().proxyDeadline(1, 1),
  });
  return new Response(body, meta);
}

/** A short advertised length can expand after decoding. Stop buffering at
 *  the native limit, handing the exact prefix and remaining reader to the client. */
export async function readProxyBuffer(response: Response, signal: AbortSignal, limit = proxyTransfer.bufferLimit()) {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const parts: Uint8Array[] = [];
  let size = 0;
  let transferred = false;
  const abort = () => { void reader.cancel(signal.reason).catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    for (;;) {
      const chunk = await reader.read();
      if (!chunk.done) {
        size += chunk.value.byteLength;
        parts.push(chunk.value);
      }
      switch (proxyTransfer.buffered(size, limit, signal.aborted, chunk.done)) {
        case 2: return Buffer.concat(parts, size);
        case 3: {
          const body = relayReader(reader, signal, parts);
          transferred = true;
          return body;
        }
        case 4: throw signal.reason;
      }
    }
  } catch (error) {
    void reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    if (!transferred) reader.releaseLock();
  }
}

export async function readLocalServerProxyText(
  response: Response,
  limits: { maxBytes?: number; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const maxBytes = limits.maxBytes ?? proxyTransfer.textLimit();
  const reader = response.body?.getReader();
  if (!reader) return '';
  const timeout = new Error('Local server text response timed out');
  let expired = false;
  const abort = () => { void reader.cancel(limits.signal?.reason ?? timeout).catch(() => {}); };
  const timer = setTimeout(() => { expired = true; abort(); }, limits.timeoutMs ?? generationRules().proxyDeadline(1, 2));
  limits.signal?.addEventListener('abort', abort, { once: true });
  try {
    limits.signal?.throwIfAborted();
    const length = Number(response.headers.get('content-length'));
    if (proxyTransfer.buffered(length, maxBytes) === 3) throw new Error('Local server text response is too large');
    const decoder = new TextDecoder();
    const text: string[] = [];
    let bytes = 0;
    for (;;) {
      const chunk = await reader.read();
      if (!chunk.done) bytes += chunk.value.byteLength;
      const action = proxyTransfer.buffered(bytes, maxBytes, expired || limits.signal?.aborted, chunk.done);
      if (action === 4) throw limits.signal?.reason ?? timeout;
      if (action === 3) throw new Error('Local server text response is too large');
      if (action === 2) break;
      text.push(decoder.decode(chunk.value, { stream: true }));
    }
    text.push(decoder.decode());
    return text.join('');
  } catch (error) {
    void reader.cancel(error).catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
    limits.signal?.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}
