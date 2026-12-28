import { generationRules } from './GenerationRules';

// Reuse a single small scratch area for synchronous calls. Only a bounded
// path prefix and ASCII header values cross into WASM, never a request body.
let pointer: number | undefined;
let view: Uint8Array | undefined;
function field(value: string, max: number) {
  const rules = generationRules();
  pointer ||= rules.blood_alloc(8192, 16);
  if (!pointer) throw new Error('Unable to allocate proxy field.');
  if (!view || view.buffer !== rules.memory.buffer) view = new Uint8Array(rules.memory.buffer, pointer, 8192);
  const length = Math.min(value.length, max);
  for (let i = 0; i < length; ++i) {
    const c = value.charCodeAt(i);
    view[i] = c <= 127 ? c : 0;
  }
  return [pointer, length] as const;
}

function classify(path: string) {
  return generationRules().proxyPath(...field(path, 16));
}

export function isComfyRootProxyPath(path: string) {
  const code = classify(path);
  return code >= 1 && code <= 3;
}

const staticCache = [null, 'public, max-age=3600', 'public, max-age=31536000, immutable'] as const;
export function comfyStaticCache(path: string) {
  return staticCache[generationRules().proxyStatic(...field(path, 16), +path.endsWith('/'))];
}

const modes = ['stream', 'empty', 'html', 'asset', 'css', 'buffer', 'immutable', 'longshot', 'immutable-stream'] as const;
export function proxyBodyMode(response: Response, method: string, comfyPath?: string) {
  const content = response.headers.get('content-type') || '';
  const mime = content.split(';', 1)[0].trim().toLowerCase();
  const local = comfyPath === undefined;
  const path = local ? 0 : classify(comfyPath);
  const bytes = Number(response.headers.get('content-length'));
  return modes[generationRules().proxyBody(...field(mime, 256), +local, path, +(method === 'HEAD'), response.status, bytes)];
}

export function proxyCompress(encoding: string | null, bytes: number) {
  if (!encoding || encoding.length > 8192) return false;
  return !!generationRules().proxyGzip(...field(encoding.toLowerCase(), 8192), bytes);
}

// Share scratch storage across non-reentrant, synchronous calls. For inbound
// cookies one unit after the scope suffices to prove a non-empty name.
let cookieCapacity = 0;
let cookiePointer = 0;

export function proxyCookieRule(mode: 'request' | 'response' | 'attribute' | 'path', value: string, prefix = '') {
  const api = generationRules();
  const count = prefix.length ? Math.min(value.length, prefix.length + 1) : value.length;
  const size = prefix.length + count;
  if (!cookieCapacity || size > cookieCapacity) {
    const capacity = Math.max(256, cookieCapacity * 2, size);
    const address = api.blood_alloc(capacity * 2, 8);
    if (!address) throw new Error('Unable to allocate proxy cookie field.');
    cookiePointer = address;
    cookieCapacity = capacity;
  }
  const units = new Uint16Array(api.memory.buffer, cookiePointer, size);
  for (let i = 0; i < prefix.length; i++) units[i] = prefix.charCodeAt(i);
  for (let i = 0; i < count; i++) units[prefix.length + i] = value.charCodeAt(i);
  const kind = mode === 'request' ? 0 : mode === 'response' ? 1 : mode === 'attribute' ? 2 : 3;
  return api.proxyCookie(cookiePointer, size, kind, prefix.length);
}

export function proxyRoute(path: string, local: boolean, method: string, upgrade: boolean) {
  // Leave at least one unit after the longest exact match. Only ASCII
  // literals participate in route selection.
  const bits = generationRules().proxyRoute(...field(path, 32), +local, +(method === 'GET'), +upgrade);
  return { readRemoteState: !!(bits & 1), requireSession: !!(bits & 2) };
}
