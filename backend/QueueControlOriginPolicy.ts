import { browserRoute, queueOriginDecision } from './native/OriginPolicy';

/** Browser queue controls must come from an Umbra address, not another local site. */
export interface QueueControlOriginPolicyInput {
  origin: string | null;
  host: string | null;
  listenerPort: number;
  /** Caller-vetted local interface addresses that serve Umbra (for LAN mode). */
  localHosts?: Iterable<string>;
  /** Configured public origins, including any trusted Tailscale Serve origin. */
  remoteOrigins?: Iterable<string>;
}

export function requiresQueueControlBrowserOrigin(path: string): boolean {
  return browserRoute(path) === 1;
}

function parseOrigin(value: string): URL | null {
  try {
    const url = new URL(value);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:')
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

function parseHost(value: string): URL | null {
  if (!value || /[\\/?#@\s]/.test(value)) return null;
  try {
    const url = new URL(`http://${value}`);
    if (!url.hostname || url.username || url.password
      || url.pathname !== '/' || url.search || url.hash) return null;
    return url;
  } catch {
    return null;
  }
}

function hostname(value: string): string {
  return value.toLowerCase().replace(/^\[|\]$/g, '');
}

// Compare canonical URLs in a single pass. A saved origin matching the
// browser and sharing the target authority also proves the remote target.
// No per-address rule calls or second URL parse of the configured set.
function decide(input: QueueControlOriginPolicyInput): number {
  const absent = input.origin == null;
  const origin = absent ? null : parseOrigin(input.origin!.trim());
  const target = origin ? parseHost(String(input.host || '').trim()) : null;
  let local = false, configured = false;
  if (origin && target && Number.isSafeInteger(input.listenerPort)) {
    const name = hostname(target.hostname);
    for (const value of input.localHosts || []) {
      if (hostname(String(value).trim()) === name) local = true;
    }
    for (const value of input.remoteOrigins || []) {
      if (parseOrigin(String(value).trim())?.origin === origin.origin) configured = true;
    }
  }
  return queueOriginDecision(origin, absent, target, input.listenerPort, local, configured);
}

/**
 * An absent Origin is a native-client handshake. Existing peer and remote-session
 * authentication still apply. Browser handshakes require a vetted target Host.
 */
export function isAllowedQueueControlBrowserOrigin(input: QueueControlOriginPolicyInput): boolean {
  return decide(input) === 1;
}

/** Resolve locally verified runtime addresses only when saved addresses do not match.
 * Discovery must never derive trusted origins from request/forwarded headers.
 * Remote peer verification and session authentication still run after this check.
 */
export async function isAllowedQueueControlBrowserOriginWithDiscovery(
  input: QueueControlOriginPolicyInput,
  discoverOrigins: () => Promise<Iterable<string>>,
): Promise<boolean> {
  const decision = decide(input);
  if (decision !== 2) return decision === 1;
  try {
    const discovered = await discoverOrigins();
    return isAllowedQueueControlBrowserOrigin({
      ...input,
      remoteOrigins: [...(input.remoteOrigins || []), ...discovered],
    });
  } catch {
    // Unavailable discovery must not relax the existing origin policy.
    return false;
  }
}
