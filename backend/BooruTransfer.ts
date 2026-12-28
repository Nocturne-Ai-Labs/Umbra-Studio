import { buildBooruMediaRequestHeaders } from './booruApi';
import { relayReader } from './LocalServerProxyTransfer';
import { withDownloadReader } from './native/DownloadLifecycle';
import {
  booruAdmission, booruExchange, BooruExchange, booruPreviewHeaders, booruReadStep, BooruStream,
  booruTransferSignal, type BooruTransferKind, normalizeBooruMediaUrl,
} from './native/BooruTransfer';

export class BooruSourceUnavailableError extends Error {}

class PreviewError extends Error {
  constructor(message: string, readonly status = 502) { super(message); }
}

function discard(body?: ReadableStream<Uint8Array> | null) {
  // Cancellation is best effort. A stalled or rejecting cancellation must
  // never hang the next hop or replace the provider's actual error.
  void body?.cancel().catch(() => undefined);
}

/** A transport can deliver headers after a disconnect, or ignore a timeout.
 * Stop waiting immediately and discard any response it eventually produces. */
function fetchHop(url: URL, headers: Record<string, string>, signal: AbortSignal): Promise<Response> {
  signal.throwIfAborted();
  const pending = Promise.resolve(fetch(url, { headers, redirect: 'manual', signal }));
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    pending.then(response => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) {
        discard(response.body);
        abort();
      } else resolve(response);
    }, error => {
      signal.removeEventListener('abort', abort);
      reject(signal.aborted ? signal.reason : error);
    });
  });
}

function failExchange(kind: BooruTransferKind, action: number, status: number): never {
  if (kind === 'preview') {
    if (action === BooruExchange.Outside) throw new PreviewError('Booru media redirected outside configured sources.');
    if (action === BooruExchange.Exhausted) throw new PreviewError('Too many booru media redirects.');
    throw new PreviewError(`Booru media request failed: ${status}`, -action);
  }
  if (action === BooruExchange.Outside) throw new Error('The media server redirected outside the supported booru sources.');
  if (action === BooruExchange.Exhausted) throw new Error('Too many image download redirects.');
  if (action === BooruExchange.Unavailable) {
    throw new BooruSourceUnavailableError(`The saved image URL is unavailable (HTTP ${status}).`);
  }
  throw new Error(`Image download failed (HTTP ${status}).`);
}

async function requestMedia(
  kind: BooruTransferKind, target: URL, signal: AbortSignal, accept?: string, range?: string,
) {
  let url = target;
  for (let hop = 0; ; hop++) {
    // Share the caller's deadline across all hops. Each transport can be
    // stopped independently without terminating a permitted redirect.
    const transport = new AbortController();
    const hopSignal = AbortSignal.any([signal, transport.signal]);
    const response = await fetchHop(url, buildBooruMediaRequestHeaders(url, accept, range), hopSignal);
    let handedOff = false;
    try {
      let action = booruExchange(kind, response.status, hop, signal);
      if (action === BooruExchange.InspectLocation) {
        const location = response.headers.get('location');
        const next = location ? normalizeBooruMediaUrl(new URL(location, url).href) : null;
        action = booruExchange(kind, response.status, hop, signal, next);
        if (action === BooruExchange.Follow && next) {
          url = next;
          continue;
        }
      }
      if (action === BooruExchange.Aborted) throw signal.reason;
      if (action !== BooruExchange.Accept) failExchange(kind, action, response.status);

      const plan = booruAdmission(kind, response, signal);
      if (plan.action === BooruStream.Aborted) throw signal.reason;
      if (kind === 'preview') {
        if (plan.action !== BooruStream.Relay && plan.action !== BooruStream.Empty) {
          throw new PreviewError('Booru source did not return supported media.');
        }
      } else if (plan.action !== BooruStream.Open) {
        throw new Error('The server returned an error page or an oversized file instead of an image.');
      }
      handedOff = true;
      return { response, plan, transport };
    } finally {
      if (!handedOff) {
        discard(response.body);
        transport.abort();
      }
    }
  }
}

export async function proxyBooruImage(
  req: Request, url: URL, json: (data: { error: string }, status: number) => Response,
): Promise<Response> {
  const target = normalizeBooruMediaUrl(url.searchParams.get('url'));
  if (!target) return json({ error: 'Only configured Data Forge source media can be proxied.' }, 400);
  const signal = booruTransferSignal('preview', req.signal);
  let controller: AbortController | undefined;
  let body: ReadableStream<Uint8Array> | null = null;
  try {
    const { response, plan, transport } = await requestMedia('preview', target, signal,
      req.headers.get('accept') || undefined, req.headers.get('range') || '');
    controller = transport;
    const upstream = response.body;
    body = upstream;
    signal.throwIfAborted();
    const headers = booruPreviewHeaders(response.headers);
    if (plan.action === BooruStream.Relay) {
      body = relayReader(upstream!.getReader(), signal, [], { controller, detachOnCancel: true });
    }
    return new Response(body, { status: response.status, headers });
  } catch (error: any) {
    discard(body);
    controller?.abort();
    if (req.signal.aborted) return json({ error: 'Proxy request canceled.' }, 499);
    return json({ error: error?.message || 'Failed to fetch booru media.' }, error instanceof PreviewError ? error.status : 502);
  }
}

type OriginalOutput = {
  write(chunk: Uint8Array): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
};

/** Take reader ownership before opening a temporary file. Only admitted
 * bytes reach the checksum and output, even if cancellation races EOF. */
export async function streamBooruOriginal(target: URL, signal: AbortSignal, open: () => Promise<OriginalOutput>) {
  const url = normalizeBooruMediaUrl(target.href);
  if (!url) throw new Error('The image URL is not from a supported Data Forge source.');
  const { response, plan, transport } = await requestMedia('original', url, signal, 'application/octet-stream,image/*;q=0.9,*/*;q=0.8');
  try {
    await withDownloadReader(response.body!, signal, async reader => {
      const output = await open();
      try {
        let bytes = 0;
        for (;;) {
          signal.throwIfAborted();
          const chunk = await reader.read();
          if (!chunk.done) bytes += chunk.value.byteLength;
          const step = booruReadStep(bytes, chunk.done, plan.declared, plan.encoded, signal.aborted);
          if (step === BooruStream.Aborted) throw signal.reason;
          if (step === BooruStream.TooLarge) throw new Error('The image exceeds the 256 MB download limit.');
          if (step === BooruStream.Complete) break;
          if (step !== BooruStream.Write) throw new Error('The image download was incomplete. The existing file was kept.');
          await output.write(chunk.value);
        }
        await output.sync();
      } finally { await output.close(); }
    });
    signal.throwIfAborted();
  } catch (error) {
    transport.abort();
    throw error;
  }
}
