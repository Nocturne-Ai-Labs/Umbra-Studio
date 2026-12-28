export type OriginPolicyRules = {
  originRoute(pointer: number, length: number, kind: number): number;
  originQueue(stage: number, scheme: number, valid: number, local: number, port: number,
    listener: number, same: number, configured: number): number;
  originCors(same: number, visible: number, probe: number, development: number,
    lan: number, address: number, secureVpnName: number): number;
  originSettings(saved: number, custom: number, base: number, proxy: number,
    prefer: number, hide: number, authenticate: number): number;
  originPeer(stage: number, known: number, vpn: number, loopback: number, local: number,
    authority: number, trust: number, forwarded: number): number;
};
