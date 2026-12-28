import { proxyCookieRule } from './native/Proxy';
import { createHash } from 'node:crypto';

// Browser cookies belong to Umbra's origin, so each proxied app needs its own
// name and path scope before any cookie can cross the proxy boundary.
export function getLocalServerProxyCookiePrefix(token: string): string {
  const scope = createHash('sha256').update(token).digest('hex').slice(0, 32);
  return `umbra_local_${scope}_`;
}

export function getLocalServerProxyCookieHeader(cookieHeader: string | null, token: string): string {
  if (!cookieHeader) return '';
  const prefix = getLocalServerProxyCookiePrefix(token);
  const pairs: string[] = [];
  for (const part of cookieHeader.split(';')) {
    const pair = part.trim();
    const separator = pair.indexOf('=');
    if (separator <= prefix.length || !proxyCookieRule('request', pair.slice(0, separator), prefix)) continue;
    pairs.push(pair.slice(prefix.length));
  }
  return pairs.join('; ');
}

export function rewriteLocalServerProxySetCookies(headers: Headers, token: string, proxyRoot: string, requestPath: string): void {
  const upstreamCookies = headers.getSetCookie();
  headers.delete('set-cookie');
  const prefix = getLocalServerProxyCookiePrefix(token);
  for (const cookie of upstreamCookies) {
    const parts = cookie.split(';');
    const pair = parts.shift()?.trim() || '';
    const separator = pair.indexOf('=');
    if (separator <= 0) continue;
    if (!proxyCookieRule('response', pair.slice(0, separator))) continue;
    let hasPath = false;
    const attributes: string[] = [];
    for (const part of parts) {
      const attribute = part.trim();
      if (!attribute) continue;
      const eq = attribute.indexOf('=');
      const action = eq < 0 ? 1 : proxyCookieRule('attribute', attribute.slice(0, eq));
      if (action === 2) {
        hasPath = true;
        const path = attribute.slice(eq + 1).trim();
        const suffix = proxyCookieRule('path', path) ? path : '';
        attributes.push('Path=' + proxyRoot + suffix);
      } else if (action === 1) {
        attributes.push(attribute);
      }
    }
    // Without a slash after the token, the browser's default path would span
    // every proxied app rather than this one.
    if (!hasPath && requestPath === proxyRoot) attributes.push(`Path=${proxyRoot}`);
    headers.append('set-cookie', `${prefix}${pair}${attributes.length ? `; ${attributes.join('; ')}` : ''}`);
  }
}
