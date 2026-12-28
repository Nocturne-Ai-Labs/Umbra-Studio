export type RemoteLinksRules = {
  remoteOffer(enabled: number, privateOnly: number, direct: number, connected: number,
    served: number, origin: number, inactive: number, published: number): number;
  remoteShow(offer: number, prefer: number, hide: number, https: number, proxy: number,
    manualHttps: number, manual: number, vpn: number, local: number): number;
};
