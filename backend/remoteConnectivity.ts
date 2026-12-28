import { browserRoute, hostProbe } from './native/OriginPolicy';

export const REMOTE_CONNECTIVITY_PATH = '/api/remote/connectivity';

// The host browser can test this public probe without granting its origin
// access to remote settings, authenticated APIs, or the filesystem.
export function isHostConnectivityProbeOrigin(origin: string, path: string, method: string, port: number): boolean {
  if (browserRoute(path) !== 2 || (method !== 'GET' && method !== 'OPTIONS')) return false;
  try {
    return hostProbe(new URL(origin), port);
  } catch {
    return false;
  }
}

export function createRemoteConnectivityStatus(authRequired: boolean, authConfigured: boolean) {
  return { ok: true, service: 'umbra-remote', authRequired, authConfigured };
}
