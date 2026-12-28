export interface RemoteAccessRules {
  tailAuthority(ptr: number, length: number, purpose: number): number;
  launcherHost(ptr: number, length: number): number;
  launcherNumber(exit: number, value: number, fallback: number): number;
  remoteEnabled(value: number, saved: number): number;
  remoteListenerPlan(active: number, supplied: number, port: number): number;
  remoteDays(days: number): number;
  remoteFields(mode: number, restricted: number, proxy: number): number;
  remotePrivate(published: number, mode: number): number;
  remoteAdmission(local: number, enabled: number, vpn: number, restricted: number): number;
  remoteAddress(mode: number, prefer: number, lan: number, proxy: number, https: number, vpn: number): number;
}
export const remoteAccessRuleNames = [
  'tailAuthority', 'launcherHost', 'launcherNumber', 'remoteEnabled', 'remoteDays', 'remoteFields',
  'remotePrivate', 'remoteAdmission', 'remoteAddress', 'remoteListenerPlan',
] as const satisfies readonly (keyof RemoteAccessRules)[];

// Formatting is also used by Setup before a source build has produced a
// server rules module. It needs no loader and cannot select an authority.
export function formatUrlHost(host: string): string {
  const name = String(host || '').trim().replace(/^\[|\]$/g, '');
  return name.includes(':') ? '[' + name + ']' : name;
}

// Use the caller's rules instance. A detached launcher must never resolve
// the server runtime from a workspace, current directory or install tree.
export function listenerAddresses(source: () => Pick<RemoteAccessRules, 'tailAuthority'> & {
  memory: WebAssembly.Memory; blood_alloc(size: number, align: number): number;
}) {
  let pointer: number | undefined;
  const names = ['', '127.0.0.1', '::1', 'localhost'];
  function select(raw: string, purpose: number) {
    const host = String(raw || '').trim().toLowerCase();
    const rules = source();
    pointer ??= rules.blood_alloc(32, 8);
    const units = new Uint16Array(rules.memory.buffer, pointer, Math.min(host.length, 16));
    for (let i = 0; i < units.length; i++) units[i] = host.charCodeAt(i);
    const slot = rules.tailAuthority(pointer, units.length, purpose);
    return names[slot] || (purpose === 3 ? raw : host.replace(/^\[|\]$/g, ''));
  }
  function origin(bind: string, port: number, purpose: number) {
    return 'http://' + formatUrlHost(select(bind, purpose)) + ':' + port;
  }
  return {
    getListenerClientHost: (bind: string) => select(bind, 1),
    buildListenerOrigin: (bind: string, port: number) => origin(bind, port, 1),
    buildTailscaleServeOrigin: (bind: string, port: number) => origin(bind, port, 2),
    localFetchHost: (host: string) => select(host, 3),
  };
}
