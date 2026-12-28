import { getLocalServerProxyCookieHeader, rewriteLocalServerProxySetCookies } from '../LocalServerProxyCookies';
import { fetchLocalServerProxy, readLocalServerProxyText, readProxyBuffer } from '../LocalServerProxyTransfer';
import { proxyBodyMode, proxyCompress } from '../native/Proxy';
import { proxyCompression, proxyHeaders, proxyLost, proxyRequest, proxyTarget } from '../native/ProxyState';

type ProxyOptions = {
  json(data: unknown, status: number): Response;
  remote(): boolean;
  gzip(body: Buffer<ArrayBuffer>, options: { level: number }): Promise<Buffer<ArrayBuffer>>;
  html(body: string): string;
} & ({
  local: true;
  token: string;
  root: string;
  fetchUrl: URL;
  cors(): string;
  allowed(url: URL): boolean;
  path(url: URL): string;
  asset(body: string, css: boolean): string;
} | {
  local: false;
  targetPath: string;
  session?: (origin: string) => Promise<unknown>;
  currentOrigin(): string;
  stripCookies(headers: Headers): void;
});

function addResponseVary(headers: Headers, value: string): void {
  const values = String(headers.get('vary') || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (!values.some((item) => item.toLowerCase() === value.toLowerCase())) values.push(value);
  headers.set('vary', values.join(', '));
}

function responseHeaders(req: Request, source: URL, target: URL, upstream: Response, options: ProxyOptions) {
  const result = proxyHeaders(upstream.headers, true, options.local);
  if (options.local) {
    rewriteLocalServerProxySetCookies(result, options.token, options.root, source.pathname);
    result.set('access-control-allow-origin', options.cors());
    result.set('access-control-allow-credentials', 'true');
    addResponseVary(result, 'Origin');
  }
  const location = result.get('location');
  if (location) {
    try {
      const url = new URL(location, target);
      if (proxyTarget.redirect(options.local, options.local && options.allowed(url), url.origin === target.origin)) {
        result.set('location', options.local ? options.path(url) : `/comfy${url.pathname}${url.search}`);
      }
    } catch {
      // Leave opaque redirects alone.
    }
  }
  return result;
}

/** Shared HTTP effects for the selected ComfyUI origin or one token-scoped app. */
export async function proxyHttp(req: Request, source: URL, target: URL, options: ProxyOptions): Promise<Response> {
  const local = options.local;
  const name = local ? 'Local server' : 'ComfyUI';
  const plan = proxyRequest(req.method, local, options.local === false && !!options.session);
  function lost(body?: ReadableStream<Uint8Array> | null): Response | undefined {
    const status = proxyLost(local, req.signal.aborted, options.local === true || options.currentOrigin() === target.origin);
    if (!status) return;
    void body?.cancel().catch(() => {});
    return options.json({ error: status === 499 ? 'Proxy request canceled.' : 'ComfyUI proxy target changed.' }, status);
  }

  const headers = proxyHeaders(req.headers, false, local);
  if (options.local === true) {
    const cookie = getLocalServerProxyCookieHeader(req.headers.get('cookie'), options.token);
    if (cookie) headers.set('cookie', cookie);
  } else {
    options.stripCookies(headers);
  }
  headers.set('x-forwarded-for', '0.0.0.0');
  headers.set('accept-encoding', 'identity');

  let upstream: Response;
  try {
    const disconnected = lost();
    if (disconnected) return disconnected;
    if (plan.session && options.local === false) {
      await options.session!(target.origin);
      const expired = lost();
      if (expired) return expired;
    }
    const init: RequestInit = {
      method: req.method, headers, body: plan.body ? req.body : undefined,
      redirect: plan.session ? 'error' : 'manual', signal: req.signal,
    };
    upstream = plan.scoped && options.local
      ? await fetchLocalServerProxy(options.fetchUrl.toString(), init)
      : await fetch(target.toString(), init);
  } catch (error: any) {
    return lost() ?? options.json({
      error: `${name} proxy is unavailable`,
      message: error?.message || String(error),
      target: `${target.protocol}//${target.host}`,
    }, 502);
  }
  const expired = lost(upstream.body);
  if (expired) return expired;
  const result = responseHeaders(req, source, target, upstream, options);
  const meta = { headers: result, status: upstream.status };
  const mode = proxyBodyMode(upstream, req.method, options.local === true ? undefined : options.targetPath);
  if (mode === 'empty') {
    void upstream.body?.cancel().catch(() => {});
    return new Response(null, meta);
  }
  if (mode === 'html' || mode === 'longshot' || mode === 'asset' || mode === 'css') {
    let body: string;
    try { body = await readLocalServerProxyText(upstream, { signal: req.signal }); }
    catch (error) {
      return lost() ?? options.json({ error: error instanceof Error ? error.message : `${name} response failed` }, 502);
    }
    const stale = lost();
    if (stale) return stale;
    if (mode === 'html' || mode === 'longshot') {
      result.set('content-type', 'text/html; charset=utf-8');
      if (mode === 'html') body = options.html(body);
    } else if (options.local) {
      body = options.asset(body, mode === 'css');
    }
    result.delete('content-length');
    result.delete('content-encoding');
    addResponseVary(result, 'Accept-Encoding');
    const bytes = Buffer.from(body);
    const eligible = proxyCompress(req.headers.get('accept-encoding'), bytes.byteLength);
    const level = proxyCompression(eligible, req.signal.aborted, eligible && options.remote());
    if (level) {
      try {
        const compressed = await options.gzip(bytes, { level });
        result.set('content-encoding', 'gzip');
        return lost() ?? new Response(compressed, meta);
      } catch {
        result.delete('content-encoding');
      }
    }
    return lost() ?? new Response(bytes, meta);
  }
  if (mode === 'immutable' || mode === 'immutable-stream') {
    result.set('cache-control', 'public, max-age=31536000, immutable');
  }
  if (mode === 'buffer' || mode === 'immutable') {
    try {
      const body = await readProxyBuffer(upstream, req.signal);
      result.delete('content-encoding');
      if (Buffer.isBuffer(body)) result.set('content-length', String(body.byteLength));
      else result.delete('content-length');
      return lost(Buffer.isBuffer(body) ? null : body) ?? new Response(body, meta);
    } catch (error) {
      return lost() ?? options.json({ error: error instanceof Error ? error.message : 'ComfyUI response failed' }, 502);
    }
  }
  return new Response(upstream.body, meta);
}

/** Resolve the path inside its cookie scope, including paths starting in "//". */
export function scopedProxyTarget(origin: URL, path: string, search: string, parse: (value: string) => URL | null) {
  try {
    const url = new URL(path, origin.origin);
    url.search = search;
    return proxyTarget.scoped(origin, url, !!parse(url.toString())) ? url : null;
  } catch { return null; }
}

export async function localProxyAccess(target: URL, host: {
  listener(url: URL): Promise<boolean>;
  remote(): boolean;
  toolkit(): string;
  parse(value: unknown): URL | null;
  saved(): Promise<unknown>;
}) {
  const listener = await host.listener(target);
  const access = proxyTarget.access(listener, !listener && host.remote());
  if (access !== 2) return access === 1;
  // Keep callback order and stop at the first configured origin. An app
  // matches only after the host parser has checked the whole authority.
  const configured = (value: unknown) => host.parse(value)?.origin === target.origin;
  const toolkit = host.toolkit();
  const name = toolkit.includes('://') ? toolkit : `http://${toolkit}`;
  if (proxyTarget.toolkit(configured(name)) === 1) return true;
  const saved = await host.saved().catch(() => null);
  const apps = Array.isArray(saved) ? saved : (saved as { apps?: unknown } | null)?.apps;
  if (!Array.isArray(apps)) return false;
  const count = proxyTarget.savedLimit(apps.length);
  for (let i = 0; i < count; i++) {
    const app: unknown = apps[i];
    const value = app && typeof app === 'object' ? (app as Record<string, unknown>).url : null;
    if (configured(value)) return true;
  }
  return false;
}
