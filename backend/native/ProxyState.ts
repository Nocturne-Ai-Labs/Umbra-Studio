import { localAuthority } from './Listener';
import { generationRules } from './GenerationRules';

const target = (event: number, value = 0, a = false, b = false, c = false, d = false) =>
  generationRules().proxyTargetStep(event, value, +a, +b, +c, +d);

export const proxyTarget = {
  length: (length: number) => !!target(0, length),
  local: (url: URL, allowedHost: boolean | ((host: string) => boolean), port: number,
    listener: (host: string) => boolean, expected?: string) => {
    const plan = localAuthority(url, port, expected);
    if (!plan) return false;
    const allowed = typeof allowedHost === 'function' ? allowedHost(url.hostname) : allowedHost;
    return !!target(1, 0, true, allowed, plan === 2, allowed && plan === 2 && listener(url.hostname));
  },
  scoped: (origin: URL, result: URL, valid: boolean) =>
    !!target(2, 0, valid, result.origin === origin.origin, !!(result.username || result.password)),
  access: (listener: boolean, remote: boolean) => target(3, 0, listener, remote),
  toolkit: (matched: boolean) => target(4, 0, matched),
  savedLimit: (count: number) => target(5, count),
  directWs: (secure: boolean, loopback: boolean) => !!target(6, 0, secure, loopback),
  redirect: (local: boolean, allowed: boolean, same: boolean) => !!target(7, 0, local, allowed, same),
};

// Only lower-case ASCII header names, bounded past the longest literal.
// The buffer is never held across awaits. Values stay in host memory.
let pointer: number | undefined;
export function proxyHeaders(source: Headers, response: boolean, local: boolean) {
  const api = generationRules();
  pointer ??= api.blood_alloc(64, 16);
  const bytes = new Uint8Array(api.memory.buffer, pointer, 64);
  const result = new Headers(source);
  for (const key of source.keys()) {
    const n = Math.min(bytes.length, key.length);
    for (let i = 0; i < n; ++i) bytes[i] = key.charCodeAt(i);
    if (api.proxyHttpHeader(pointer, n, +response, +local)) result.delete(key);
  }
  return result;
}

export function proxyRequest(method: string, local: boolean, official: boolean) {
  const flags = generationRules().proxyHttpStep(0, +local, +official, +(method === 'GET' || method === 'HEAD'), 0, 1);
  return { body: !!(flags & 1), session: !!(flags & 2), scoped: !!(flags & 4) };
}

export function proxyLost(local: boolean, aborted: boolean, same: boolean) {
  return generationRules().proxyHttpStep(1, +local, 0, 0, +aborted, +same);
}

export function proxyCompression(eligible: boolean, aborted: boolean, remote: boolean) {
  return generationRules().proxyHttpStep(2, 0, 0, +eligible, +aborted, +remote);
}

export const proxyTransfer = {
  textLimit: () => generationRules().proxyTransferStep(0, 0, 0, 0, 0, 0),
  bufferLimit: () => generationRules().proxyTransferStep(1, 0, 0, 0, 0, 0),
  buffered: (bytes: number, limit: number, expired = false, done = false) =>
    generationRules().proxyTransferStep(2, bytes, limit, 1, +expired, +done),
  stream: (owned: boolean, aborted: boolean, done: boolean) =>
    generationRules().proxyTransferStep(3, 0, 0, +owned, +aborted, +done),
};
