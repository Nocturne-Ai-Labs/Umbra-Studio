export interface ListenerRules {
  tailTarget(mode: number, protocol: number, port: number, expected: number, first: number, second: number): number;
  tailAccess(ptr: number, length: number, online: number, dns: number, matches: number): number;
  tailAddresses(ptr: number, length: number, connected: number): number;
  tailRefresh(mode: number, remainingMs: number, pending: number, connected: number): number;
  listenerClass(ptr: number, len: number, validIpv4: number): number;
  listenerAdmission(peer: number, known: number, vpn: number, forwarded: number): number;
  listenerRestart(host: number, port: number, overrideHost: number, overridePort: number, serve: number): number;
}
