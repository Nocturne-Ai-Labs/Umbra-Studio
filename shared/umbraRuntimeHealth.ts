import { isAbsolute, resolve } from 'node:path';

export type UmbraRuntimeHealth = 'absent' | 'owned' | 'foreign';
export type UmbraRuntimeStatus = {
  health: UmbraRuntimeHealth; ready: boolean; retryable?: boolean;
  serverPid?: number; launcherPid?: number; launchAttempt?: string;
};

export async function inspectUmbraRuntimeHealth(
  runtimeRoot: string,
  port: number,
  bindHost = '127.0.0.1',
): Promise<UmbraRuntimeHealth> {
  // Ownership must remain available while tool discovery is still warming up.
  return (await inspectUmbraRuntimeEndpoint(runtimeRoot, port, bindHost, '/api/healthz')).health;
}

export async function inspectUmbraRuntimeStatus(
  runtimeRoot: string,
  port: number,
  bindHost = '127.0.0.1',
): Promise<UmbraRuntimeStatus> {
  return inspectUmbraRuntimeEndpoint(runtimeRoot, port, bindHost, '/api/healthz/ready');
}

// Only the launcher supplies the precise local origin from its bind settings.
// Setup and the detached updater keep their loopback-only probes.
export async function inspectLauncherStatus(runtimeRoot: string, localOrigin: string) {
  return inspectUmbraRuntimeEndpoint(runtimeRoot, 0, '', '/api/healthz/ready', localOrigin);
}

async function inspectUmbraRuntimeEndpoint(
  runtimeRoot: string,
  port: number,
  bindHost: string,
  endpoint: '/api/healthz' | '/api/healthz/ready',
  origin?: string,
): Promise<UmbraRuntimeStatus> {
  const host = bindHost === '::1' ? '[::1]' : '127.0.0.1';
  try {
    const response = await fetch((origin || `http://${host}:${port}`) + endpoint, {
      cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(1_500),
    });
    const payload = await response.json().catch(() => null) as Record<string, unknown> | null;
    if (response.status >= 300 && response.status < 400 || !payload
        || typeof payload.runtimeRoot !== 'string' || !isAbsolute(payload.runtimeRoot)) return { health: 'foreign', ready: false };
    const normalize = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
    const health = normalize(payload.runtimeRoot) === normalize(runtimeRoot) ? 'owned' : 'foreign';
    if (endpoint === '/api/healthz') return { health, ready: health === 'owned' && response.ok };
    const pid = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 0;
    return {
      health, ready: health === 'owned' && response.ok && payload.ok === true && payload.live === true && payload.ready === true,
      serverPid: pid(payload.serverPid), launcherPid: pid(payload.launcherPid),
      launchAttempt: typeof payload.launchAttempt === 'string' ? payload.launchAttempt : '',
    };
  } catch (error) {
    // A hung listener is not evidence that the endpoint is safe to shut down.
    const failure = error as { code?: string; cause?: { code?: string } };
    if (['ECONNREFUSED', 'ConnectionRefused'].includes(failure.code || failure.cause?.code || '')) {
      return { health: 'absent', ready: false };
    }
    return { health: 'foreign', ready: false, retryable: true };
  }
}
