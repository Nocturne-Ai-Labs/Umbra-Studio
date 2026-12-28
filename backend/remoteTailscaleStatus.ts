import { buildTailscaleServeOrigin, formatUrlHost } from './remoteNetworkAddress';
import { generationRules } from './native/GenerationRules';
import { serveTargetMatches } from './native/Listener';
import { isIP } from 'node:net';

export type TailscaleRuntimeStatus = {
  installed: boolean;
  backendState: string;
  online: boolean;
  connected: boolean;
  health: string[];
  activeIpv4s: string[];
  activeIpv6s: string[];
  activePeerIps: string[];
  activeDnsName: string;
  knownDnsName: string;
};

export type RemoteRuntimeOverrides = {
  bindHost: boolean;
  port: boolean;
};

export type TailscaleServeRuntimeStatus = {
  configured: boolean;
  proxyTargets: string[];
  expectedTarget: string;
  targetMatches: boolean;
};

function normalizeDnsName(value: unknown): string {
  return String(value || '').trim().replace(/\.$/, '');
}

type NodeRecord = Record<string, unknown>;
const record = (value: unknown): NodeRecord => value && typeof value === 'object' ? value as NodeRecord : {};

let scratch: number | undefined;
const batch = 1024;
const stride = 18;
function workspace() {
  const rules = generationRules();
  scratch ??= rules.blood_alloc(2 * batch * stride, 8);
  return new Uint16Array(rules.memory.buffer, scratch, batch * stride);
}

function access(backendState: string, online: boolean, dns: string, matches = false) {
  const data = workspace();
  const state = backendState.toLowerCase();
  const length = Math.min(8, state.length);
  for (let i = 0; i < length; i++) data[i] = state.charCodeAt(i);
  return generationRules().tailAccess(data.byteOffset, length, +online, +!!dns, +matches);
}

// Retain the reported representation of a local URL and the platform's
// canonical address for each peer. IP syntax belongs to the platform.
// Blood filters families and prefixes, preserving first appearance.
type AddressScope = 'all' | 'urls' | 'peers';
function projectAddresses(payload: NodeRecord, connected: boolean, scope: AddressScope) {
  const activeIpv4s: string[] = [];
  const activeIpv6s: string[] = [];
  const peers = new Set<string>();
  if (connected) {
    const entries: string[] = [];
    let data = workspace();
    function flush() {
      if (!entries.length) return;
      const count = generationRules().tailAddresses(data.byteOffset, entries.length * stride, 1);
      for (let i = 0; i < count; i++) {
        const item = data[i];
        const ip = entries[item >>> 2];
        if (item & 2) peers.add(ip);
        else (item & 1 ? activeIpv6s : activeIpv4s).push(ip);
      }
      entries.length = 0;
    }
    function append(values: unknown, peer: boolean) {
      if (!Array.isArray(values)) return;
      for (const value of values) {
        const ip = peer ? normalizeTailscalePeerIp(value) : String(value || '').trim();
        if (!ip) continue;
        const address = peer ? ip : ip.replace(/^\[(.*)\]$/, '$1').toLowerCase();
        const family = peer ? (address.includes(':') ? 6 : 4) : isIP(address);
        if (!family || (!peer && family === 4 && address !== ip)) continue;
        if (!data.byteLength) data = workspace();
        const start = entries.length * stride;
        data[start] = family;
        data[start + 1] = +peer;
        // The IPv4 classifier stops at the end of the second octet.
        const units = family === 4 ? 8 : 16;
        for (let i = 0; i < units; i++) data[start + 2 + i] = address.charCodeAt(i);
        entries.push(ip);
        if (entries.length === batch) flush();
      }
    }
    if (scope !== 'peers') append(payload.TailscaleIPs, false);
    if (scope !== 'urls') for (const entry of Object.values(record(payload.Peer))) {
      const peer = record(entry);
      if (peer.Online === true) append(peer.TailscaleIPs, true);
    }
    flush();
  }
  return { activeIpv4s, activeIpv6s, activePeerIps: peers };
}

export function normalizeTailscalePeerIp(value: unknown): string {
  if (typeof value === 'string' && isIP(value) === 4) return value;
  const raw = String(value || '').trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const family = isIP(raw);
  if (family === 4) return raw;
  if (family !== 6) return '';
  try {
    return new URL(`http://[${raw}]/`).hostname.replace(/^\[|\]$/g, '');
  } catch {
    return '';
  }
}

function collectProxyTargets(source: object): string[] {
  const targets = new Set<string>();
  const seen = new WeakSet<object>();
  const stack: [string, unknown][] = [['', source]];
  while (stack.length) {
    const [key, value] = stack.pop()!;
    if (typeof value === 'string') {
      if (key.length !== 5 || key.toLowerCase() !== 'proxy') continue;
      const raw = value.trim();
      if (raw) targets.add(raw.replace(/\/+$/, ''));
    } else if (value && typeof value === 'object' && !seen.has(value)) {
      seen.add(value);
      const items = Object.entries(value);
      for (let i = items.length - 1; i >= 0; --i) stack.push(items[i]);
    }
  }
  return Array.from(targets);
}

export function parseTailscaleServeStatus(payload: unknown, expectedTargetOrPort: string | number): TailscaleServeRuntimeStatus {
  const source = record(payload);
  const proxyTargets = collectProxyTargets(source);
  const expectedTarget = typeof expectedTargetOrPort === 'number'
    ? `http://127.0.0.1:${expectedTargetOrPort}`
    : String(expectedTargetOrPort || '').trim().replace(/\/+$/, '');
  return {
    configured: Object.keys(source).length > 0,
    proxyTargets,
    expectedTarget,
    targetMatches: serveTargetMatches(proxyTargets, expectedTarget),
  };
}

function projectStatus(payload: unknown, scope: AddressScope) {
  const source = record(payload);
  const self = record(source.Self);
  const backendState = String(source.BackendState || 'Unknown').trim() || 'Unknown';
  const online = self.Online === true;
  const knownDnsName = normalizeDnsName(self.DNSName);
  const connected = !!(access(backendState, online, knownDnsName) & 1);
  const health = Array.isArray(source.Health)
    ? source.Health.map(value => String(value || '').trim()).filter(Boolean)
    : [];
  return {
    installed: true, backendState, online, connected, health,
    ...projectAddresses(source, connected, scope),
    activeDnsName: connected ? knownDnsName : '', knownDnsName,
  };
}

// Keep membership as a Set throughout discovery. Only public status
// snapshots need an ordered array, never a second copy of the peer table.
export function parseTailscaleStatus(payload: unknown, scope: AddressScope = 'all'): TailscaleRuntimeStatus {
  const status = projectStatus(payload, scope);
  return { ...status, activePeerIps: Array.from(status.activePeerIps) };
}

export function createUnavailableTailscaleStatus(): TailscaleRuntimeStatus {
  return {
    installed: false,
    backendState: 'Unavailable',
    online: false,
    connected: false,
    health: [],
    activeIpv4s: [],
    activeIpv6s: [],
    activePeerIps: [],
    activeDnsName: '',
    knownDnsName: '',
  };
}

export function shouldRemoteSettingsRequireRestart({
  savedBindHost,
  savedPort,
  activeBindHost,
  activePort,
  runtimeOverrides,
  activeTailscaleServe = false,
}: {
  savedBindHost: string;
  savedPort: number;
  activeBindHost: string;
  activePort: number;
  runtimeOverrides: RemoteRuntimeOverrides;
  activeTailscaleServe?: boolean;
}): boolean {
  return generationRules().listenerRestart(+(savedBindHost !== activeBindHost), +(savedPort !== activePort),
    +runtimeOverrides.bindHost, +runtimeOverrides.port, +activeTailscaleServe) === 1;
}

type StatusCommand = (command: 'tailscale status --json' | 'tailscale serve status --json') => Promise<string>;

// Keep the short-lived address membership snapshot separate from the
// public URL discovery cache. Neither failure path reuses the old value.
function snapshot<T>(read: (key: string) => Promise<T>, peer: (value: T) => boolean, clock: () => number) {
  let stored: { key: string; expires: number; value: T } | undefined;
  let loading: { key: string; result: Promise<T> } | undefined;
  return {
    read(key: string) {
      const remaining = stored?.key === key ? stored.expires - clock() : 0;
      const action = generationRules().tailRefresh(0, remaining, +(loading?.key === key), 0);
      if (action === 1) return Promise.resolve(stored!.value);
      if (action === 2) return loading!.result;
      const result = read(key).then(value => {
        if (loading?.result === result) {
          const ttl = generationRules().tailRefresh(1, 0, 0, +peer(value));
          stored = { key, expires: clock() + ttl, value };
        }
        return value;
      }).finally(() => {
        if (loading?.result === result) loading = undefined;
      });
      loading = { key, result };
      return result;
    },
    invalidate() {
      stored = undefined;
      loading = undefined;
    },
  };
}

export function createTailscaleDiscovery(command: StatusCommand, clock = Date.now) {
  async function status(scope: AddressScope) {
    try {
      return projectStatus(JSON.parse(await command('tailscale status --json') || '{}'), scope);
    } catch {
      return { ...createUnavailableTailscaleStatus(), activePeerIps: new Set<string>() };
    }
  }

  const peers = snapshot(async () => {
    const current = await status('peers');
    return { connected: current.connected, addresses: current.activePeerIps };
  }, sample => sample.connected, clock);

  const endpoints = snapshot(async (key: string) => {
    const [bindHost, port] = JSON.parse(key) as [string, number];
    const current = await status('urls');
    const expected = buildTailscaleServeOrigin(bindHost, port);
    let raw: unknown;
    if (current.installed) {
      try { raw = JSON.parse(await command('tailscale serve status --json') || '{}'); }
      catch { /* Keep direct URLs when Serve is unavailable. */ }
    }
    const serve = parseTailscaleServeStatus(raw, expected);
    const dnsName = current.activeDnsName;
    const flags = access(current.backendState, current.online, dnsName, serve.targetMatches);
    const suggestedHttpsUrls = flags & 4 ? ['https://' + dnsName] : [];
    const httpUrls = [...current.activeIpv4s, ...current.activeIpv6s].map(ip => 'http://' + formatUrlHost(ip) + ':' + port);
    return {
      installed: current.installed, connected: current.connected, online: current.online,
      backendState: current.backendState, health: current.health, httpUrls,
      httpsUrls: flags & 8 ? suggestedHttpsUrls : [], suggestedHttpsUrls,
      dnsName, knownDnsName: current.knownDnsName,
      serveConfigured: serve.configured, serveTargets: serve.proxyTargets, serveExpectedTarget: expected,
      serveTargetMatches: serve.targetMatches, serveEnabled: !!(flags & 2),
      serveCommand: current.installed ? 'tailscale serve --bg ' + expected : '',
    };
  }, () => false, clock);

  return {
    info: (port: number, bindHost: string) => endpoints.read(JSON.stringify([bindHost, port])),
    async hasPeer(ip: string) { return (await peers.read('')).addresses.has(ip); },
    invalidate: endpoints.invalidate,
  };
}
