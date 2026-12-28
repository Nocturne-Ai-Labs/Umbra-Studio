import { readFileSync } from 'node:fs';
import type { RemoteAccessRules } from './native/RemoteAccessRules';

const modes = ['auto', 'lan', 'private-vpn', 'reverse-proxy'] as const;
const reasons = ['allowed', 'remote-disabled', 'tailscale-required'] as const;
type Mode = typeof modes[number];

export function remoteAccessPolicy(rules: RemoteAccessRules & {
  memory: WebAssembly.Memory; blood_alloc(size: number, align: number): number;
}, defaultHost: string) {
  // The launcher uses its embedded rules instance. The server uses its
  // shared one. Do not retain a view across growth of WebAssembly memory.
  let pointer = 0, capacity = 0;
  function normalizeBindHost(value: unknown, fallback = defaultHost): string {
    const raw = String(value || '').trim();
    if (raw.length > capacity) {
      capacity = Math.max(128, capacity * 2, raw.length);
      pointer = rules.blood_alloc(capacity * 2, 8);
    }
    const data = new Uint16Array(rules.memory.buffer, pointer, raw.length);
    for (let i = 0; i < data.length; i++) data[i] = raw.charCodeAt(i);
    switch (rules.launcherHost(pointer, raw.length)) {
      case 1: return raw;
      case 2: return '127.0.0.1';
      default: return fallback;
    }
  }
  const clampPort = (value: unknown, fallback = 8212) => rules.launcherNumber(0, Number(value), fallback);
  const enabled = (value: unknown, saved: boolean) =>
    !!rules.remoteEnabled(typeof value === 'boolean' ? +value : -1, +saved);
  const listenerHost = (plan: number, configured: string) => plan & 1 ? configured : '127.0.0.1';
  const resolveRemoteListenerHost = (active: boolean, configured: string) =>
    listenerHost(rules.remoteListenerPlan(+active, 0, 0), configured);
  function bootstrap(path: string): { bindHost?: string; port?: number } {
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8'));
      const plan = rules.remoteListenerPlan(+enabled(parsed.enabled, true), +!!parsed.port, Number(parsed.port));
      return { bindHost: listenerHost(plan, normalizeBindHost(parsed.bindHost, '')), port: (plan >>> 1) || undefined };
    } catch { return {}; }
  }
  function resolveRemoteRequestAccess(input: {
    enabled: boolean; hostRequest: boolean; tailscaleRequest: boolean; tailscaleOnly: boolean;
  }) {
    const result = rules.remoteAdmission(+input.hostRequest, +input.enabled, +input.tailscaleRequest, +input.tailscaleOnly);
    return { allowed: result === 0, reason: reasons[result] };
  }
  function connectionFields(mode: unknown, active: unknown, proxy: unknown, saved: boolean, restricted: boolean) {
    const plan = rules.remoteFields(modes.indexOf(mode as Mode), +restricted, +!!proxy);
    return {
      enabled: enabled(active, saved), preferredMode: modes[plan & 3],
      custom: !!(plan & 4), trustProxyHeaders: !!(plan & 8),
    };
  }
  function pickRemoteConnectionUrl(settings: {
    manualLanUrl?: string; reverseProxyUrl?: string; preferredMode: Mode; preferHttps: boolean;
  }, urls: { lanUrls: string[]; reverseProxyUrl?: string; tailscaleHttpsUrls?: string[]; tailscaleUrls: string[] }) {
    const lan = settings.manualLanUrl || urls.lanUrls.find(Boolean);
    const proxy = urls.reverseProxyUrl || settings.reverseProxyUrl;
    const secure = urls.tailscaleHttpsUrls?.[0], vpn = urls.tailscaleUrls[0];
    const slot = rules.remoteAddress(modes.indexOf(settings.preferredMode), +settings.preferHttps, +!!lan,
      +!!proxy, +(urls.tailscaleHttpsUrls?.length || 0), urls.tailscaleUrls.length);
    return [null, lan, proxy, secure, vpn][slot] || null;
  }
  return {
    bootstrap, clampPort, normalizeBindHost, resolveRemoteListenerHost, connectionFields,
    resolveRemoteRequestAccess, pickRemoteConnectionUrl,
    normalizeSessionTtlDays: (value: unknown) => rules.remoteDays(Number(value)),
    isTailscaleOnlyRemoteAccess: (published: boolean, mode?: string) => !!rules.remotePrivate(+published, modes.indexOf(mode as Mode)),
  };
}
