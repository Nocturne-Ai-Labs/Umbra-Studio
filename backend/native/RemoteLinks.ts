import type { remoteAccessPolicy } from '../remoteAccessPolicy';
import { generationRules } from './GenerationRules';

type PickConnection = ReturnType<typeof remoteAccessPolicy>['pickRemoteConnectionUrl'];
type Settings = Parameters<PickConnection>[0] & {
  enabled: boolean; publicBaseUrl?: string; tailscaleHttpsUrl?: string; hideHttpWhenHttpsAvailable: boolean;
};
type Discovery = {
  connected: boolean; serveEnabled: boolean; knownDnsName: string;
  httpUrls: string[]; httpsUrls: string[]; suggestedHttpsUrls: string[];
};

function secure(value?: string, dns?: string) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (dns === undefined || url.hostname.toLowerCase() === dns.toLowerCase());
  } catch { return false; }
}
const unique = (urls: (string | undefined)[]) => Array.from(new Set(urls.filter((url): url is string => !!url)));

// All strings remain in the host. The two plans govern discovery and
// publication separately. Selection only sees the published candidates.
export function remoteLinks(settings: Settings, discovery: Discovery, current: string,
  direct: boolean, privateOnly: boolean, published: boolean, local: () => string[], select: PickConnection) {
  const api = generationRules();
  const { knownDnsName, serveEnabled } = discovery;
  const knownBase = !!knownDnsName && secure(settings.publicBaseUrl, knownDnsName);
  const plan = api.remoteOffer(+settings.enabled, +privateOnly, +direct, +discovery.connected,
    +serveEnabled, +!!current, +knownBase, +published);
  const tailscaleConnected = !!(plan & 1);
  const https = secure(current);
  const tailscaleUrls = unique([
    ...(tailscaleConnected && (plan & 2) ? discovery.httpUrls : []),
    https ? '' : current,
  ]);
  const tailscaleHttpsUrls = unique([
    https ? current : '', plan & 128 ? settings.tailscaleHttpsUrl : '', ...discovery.httpsUrls,
  ]);
  const suggestedTailscaleHttpsUrls = tailscaleConnected
    ? unique([settings.tailscaleHttpsUrl, ...discovery.suggestedHttpsUrls]) : [];
  const lanUrls = plan & 8 ? local() : [];
  const manual = plan & 8 ? settings.manualLanUrl : '';
  const reverseProxyUrls = unique([
    plan & 32 ? settings.publicBaseUrl : '', plan & 16 ? settings.reverseProxyUrl : '',
  ]);
  const show = api.remoteShow(plan, +settings.preferHttps, +(settings.hideHttpWhenHttpsAvailable !== false),
    tailscaleHttpsUrls.length, reverseProxyUrls.length, +secure(manual), +!!manual, tailscaleUrls.length, lanUrls.length);
  const hideHttpUrls = !!(show & 1);
  const hiddenHttpUrls = hideHttpUrls
    ? unique([...tailscaleUrls, ...lanUrls, manual]).filter(url => !secure(url)) : [];
  const advertised = {
    tailscaleHttpsUrls: show & 8 ? tailscaleHttpsUrls : [],
    tailscaleUrls: show & 16 ? tailscaleUrls : [],
    lanUrls: unique([show & 64 ? manual : '', ...(show & 32 ? lanUrls : [])]),
    reverseProxyUrl: show & 128 ? reverseProxyUrls[0] : '',
  };
  const urls = unique([...advertised.tailscaleHttpsUrls, ...advertised.tailscaleUrls,
    ...(show & 32 ? lanUrls : []), show & 64 ? manual : '', ...(show & 128 ? reverseProxyUrls : [])]);
  const selectedUrl = urls.length ? select({
    preferredMode: privateOnly ? 'private-vpn' : settings.preferredMode,
    preferHttps: settings.preferHttps,
  }, advertised) : null;
  const allowTailscaleRemote = !!(plan & 4);
  return {
    tailscaleConnected, allowTailscaleRemote, remoteReady: allowTailscaleRemote && urls.length > 0,
    selectedUrl, urls, lanUrls, tailscaleUrls, tailscaleHttpsUrls, hideHttpUrls, hiddenHttpUrls,
    suggestedTailscaleHttpsUrls, reverseProxyUrls, privateAvailable: !!(show & 2), lanAvailable: !!(show & 4),
    activeTailscaleServe: !!(plan & 64), privateLan: !!(plan & 512),
  };
}
