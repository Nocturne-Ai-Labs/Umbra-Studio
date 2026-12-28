import { isIP } from 'node:net';
import { generationRules } from './GenerationRules';

let pointer: number | undefined;
let prefix: Uint16Array | undefined;

// Only the address prefix crosses into Blood. Parse IP syntax with the
// platform library before recognizing the 127/8 loopback block.
export function listenerClass(normalized: string) {
  const rules = generationRules();
  pointer ??= rules.blood_alloc(32, 8);
  if (prefix?.buffer !== rules.memory.buffer) prefix = new Uint16Array(rules.memory.buffer, pointer, 16);
  const length = Math.min(16, normalized.length);
  for (let i = 0; i < length; i++) prefix[i] = normalized.charCodeAt(i);
  const ipv4 = normalized.startsWith('127.') && isIP(normalized) === 4;
  return rules.listenerClass(pointer, length, +ipv4);
}

function protocol(url: URL) {
  switch (url.protocol) {
    case 'http:': return 1;
    case 'https:': return 2;
    case 'wss:': return 3;
    default: return 0;
  }
}
const explicitPort = (url: URL) => Number(url.port || -1);
const bareHost = (url: URL) => url.hostname.toLowerCase().replace(/^\[|\]$/g, '');

// Parse the expected address once for the entire Serve document. Treat
// each malformed proxy entry independently, as in older Serve versions.
export function serveTargetMatches(targets: string[], expected: string): boolean {
  if (!targets.length || !expected) return false;
  let wanted: URL;
  try { wanted = new URL(expected); } catch { return false; }
  const host = bareHost(wanted), port = explicitPort(wanted), scheme = protocol(wanted);
  const rules = generationRules();
  for (const value of targets) {
    let candidate: URL;
    try { candidate = value === expected ? wanted : new URL(value); } catch { continue; }
    if (rules.tailTarget(1, scheme, explicitPort(candidate), port, +(candidate.protocol === wanted.protocol),
      +(bareHost(candidate) === host)) === 1) return true;
  }
  return false;
}

export async function listenerTarget(url: URL, port: number, known: (host: string) => boolean,
  lookup: (host: string) => Promise<ReadonlyArray<{ address: string }>>): Promise<boolean> {
  const scheme = protocol(url), input = explicitPort(url), rules = generationRules();
  const step = (direct: number, resolved = -1) => rules.tailTarget(2, scheme, input, port, direct, resolved);
  // Only same-port authorities require checking the host, and only
  // unresolved local aliases require consulting the resolver.
  if (step(-1) === 0) return false;
  if (step(+known(url.hostname)) !== 3) return true;
  let result: number;
  try {
    const addresses = await lookup(url.hostname.replace(/^\[|\]$/g, ''));
    result = +addresses.some(entry => known(entry.address));
  } catch {
    result = -2;
  }
  return step(0, result) === 1;
}

export function localAuthority(url: URL, port: number, expected?: string) {
  return generationRules().tailTarget(3, protocol(url), explicitPort(url), port,
    +(expected === undefined || expected === url.origin), 0);
}

export function localListenerRequest(
  request: Request,
  address: string,
  hosts: string[],
  interfaces: () => Set<string>,
  known: (hostname: string, local: () => Set<string>) => boolean,
  vpn: (hostname: string) => boolean,
  loopback: (address: string) => boolean,
): boolean {
  // A local peer can carry a forwarded remote request. Check both the
  // socket and all supplied authorities. Do not reuse a network snapshot
  // between requests, even if several arrive in the same event-loop turn.
  let local: Set<string> | undefined;
  const current = () => local ??= interfaces();
  const peer = !!address && (loopback(address) || current().has(address));
  const recognized = peer && hosts.every(name => known(name, current));
  const headers = request.headers;
  const forwarded = headers.has('forwarded') || headers.has('x-forwarded-for')
    || headers.has('x-real-ip') || headers.has('cf-connecting-ip');
  return generationRules().listenerAdmission(+peer, +recognized, +(recognized && hosts.some(vpn)), +forwarded) === 1;
}
