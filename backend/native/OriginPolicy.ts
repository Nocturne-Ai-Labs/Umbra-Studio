import { generationRules } from './GenerationRules';

let pointer: number | undefined;
let view: Uint16Array | undefined;

// All exact literals are shorter than 64 code units. No allocator calls
// after startup and no retained view across growth of the rule memory.
function classify(text: string, kind: number): number {
  const rules = generationRules();
  pointer ??= rules.blood_alloc(128, 8);
  if (view?.buffer !== rules.memory.buffer) view = new Uint16Array(rules.memory.buffer, pointer, 64);
  const length = Math.min(64, text.length);
  for (let i = 0; i < length; i++) view[i] = text.charCodeAt(i);
  return rules.originRoute(pointer, length, kind);
}

export const browserRoute = (path: string) => classify(path, 1);

function scheme(url: URL): number {
  return url.protocol === 'https:' ? 2 : url.protocol === 'http:' ? 1 : 0;
}

export function queueOriginDecision(origin: URL | null, absent: boolean, host: URL | null, port: number,
  localInterface: boolean, configured: boolean): number {
  const valid = !!host && Number.isSafeInteger(port);
  return generationRules().originQueue(1, absent ? 3 : origin ? scheme(origin) : 0, +valid,
    +(localInterface || (!!host && classify(host.hostname, 2) === 1)), Number(host?.port || -1),
    valid ? port : NaN, +(!!host && origin?.host === host.host), +configured);
}

export function hostProbe(url: URL, port: number): boolean {
  return typeof port === 'number' && generationRules().originQueue(2, scheme(url),
    +(!url.username && !url.password), classify(url.hostname, 2), Number(url.port || -1), port, 0, 0) === 1;
}

// The URL parser has already validated this value. Extract only the
// authority spellings admitted for CORS. Development uses the raw input
// (no path, userinfo, query or loose numeric aliases). Published settings
// use the normalized origin, just as the saved address lookup does.
const addressOrigin = /^https?:\/\/(localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])(?::\d{1,5})?$/i;
const secureVpnName = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net(?::\d{1,5})?$/i;

export function corsOrigin(raw: string, normalized: string, development: boolean, lan: boolean,
  same: boolean, visible: boolean, probe: boolean, configured: () => boolean): string {
  const match = same || visible || probe ? null : addressOrigin.exec(development ? raw : normalized);
  const plan = generationRules().originCors(+same, +visible, +probe, +development, +lan,
    match ? classify(match[1].toLowerCase(), 3) : 0,
    +(!same && !visible && !probe && !development && secureVpnName.test(normalized)));
  return plan === 1 || (plan === 2 && configured()) ? normalized : '';
}

export function tailnetRequest(socket: string, vpn: boolean, loopback: boolean, local: () => boolean,
  authority: () => boolean, trust: () => boolean, forwarded: () => boolean): boolean {
  const rules = generationRules();
  let member = -1, host = -1, trusted = -1, address = -1;
  // Negative means unobserved. Each observation is requested at most
  // once. In particular, never read proxy settings for a remote socket.
  for (let step = 0; step < 5; step++) {
    switch (rules.originPeer(1, +!!socket, +vpn, +loopback, member, host, trusted, address)) {
      case 1: return true;
      case 2: member = +local(); break;
      case 3: host = +authority(); break;
      case 4: trusted = +!!trust(); break;
      case 5: address = +forwarded(); break;
      default: return false;
    }
  }
  return false;
}

export async function publishedTailnetPeer(socket: string, loopback: boolean, local: () => boolean,
  proxy: () => boolean, peer: () => string, verify: (address: string) => Promise<boolean>): Promise<boolean> {
  const rules = generationRules();
  const decide = (member: number) => rules.originPeer(2, +!!socket, 0, +loopback, member, -1, -1, -1);
  let request = decide(-1);
  if (request === 2) request = decide(+local());
  if (request === 6) return proxy();
  if (request === 7) {
    const address = peer();
    if (address) return verify(address);
  }
  return false;
}

interface SavedOriginFields {
  publicBaseUrl?: string;
  reverseProxyUrl?: string;
  tailscaleHttpsUrl?: string;
  preferHttps?: boolean;
  hideHttpWhenHttpsAvailable?: boolean;
  requireRemoteAuth?: boolean;
}

export function originSettings(raw: SavedOriginFields, saved: boolean, custom: boolean) {
  const flag = (value: unknown) => typeof value === 'boolean' ? +value : -1;
  const plan = generationRules().originSettings(+saved, +custom, +!!raw.publicBaseUrl, +!!raw.reverseProxyUrl,
    flag(raw.preferHttps), flag(raw.hideHttpWhenHttpsAvailable), flag(raw.requireRemoteAuth));
  return {
    publicUrl: ['', raw.publicBaseUrl, raw.reverseProxyUrl, raw.tailscaleHttpsUrl][plan & 3],
    custom: !!(plan & 4),
    preferHttps: !!(plan & 8),
    hideHttpWhenHttpsAvailable: !!(plan & 16),
    requireRemoteAuth: !!(plan & 32),
  };
}
