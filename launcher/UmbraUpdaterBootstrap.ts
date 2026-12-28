import { canProbeSetup, readinessDelay, setupArguments, setupSessionAction, UpdateInterval, updateInterval } from './UpdatePolicy';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fingerprintAssets, sessionAssets } from './SetupAssets';
export { setupSourceFingerprint } from './SetupAssets';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import {
  cleanupInactiveUmbraUpdaterWorkspaces,
  resolveUmbraUpdaterCacheRoot,
  isUmbraUpdaterWorkspace,
  requestUmbraUpdaterWorkspaceCleanup,
} from '../shared/umbraUpdaterWorkspace';

const ABANDONED_WORKSPACE_AGE_MS = 60_000;

function copyRequired(source: string, destination: string) {
  if (!existsSync(source)) throw new Error(`Updater component is missing: ${source}`);
  copyFileSync(source, destination);
}

export async function waitUntilReady(origin: string, token: string, child?: ChildProcess, timeoutMs = updateInterval(UpdateInterval.Startup)): Promise<void> {
  const startedAt = Date.now();
  let launchError: Error | null = null;
  const onError = (error: Error) => { launchError = error; };
  child?.on('error', onError);
  try {
    let polled = false, ready = false;
    for (;;) {
      const delay = readinessDelay(Date.now() - startedAt, timeoutMs, !!launchError,
        !!child && (child.exitCode !== null || child.signalCode !== null), ready, polled);
      if (delay === -1) throw launchError;
      if (delay === -2) throw new Error('The standalone updater exited before it became ready. Another Updater may already be open; review its startup log.');
      if (delay < 0) throw new Error('The standalone updater did not start on ' + origin + '.');
      if (!delay) return;
      if (polled) {
        await Bun.sleep(delay);
        polled = false;
        continue;
      }
      try {
        const response = await fetch(origin + '/api/health?token=' + encodeURIComponent(token), {
          cache: 'no-store', signal: AbortSignal.timeout(delay),
        });
        const status = await response.json().catch(() => null) as { success?: boolean } | null;
        ready = response.ok && status?.success === true;
      } catch {
        // The standalone updater is still starting.
      }
      polled = true;
    }
  } finally { child?.off('error', onError); }
}

export async function existingUpdaterUrl(runtimeRoot: string, sourceRoot = join(runtimeRoot, 'resources', 'app')): Promise<string> {
  const cacheRoot = resolveUmbraUpdaterCacheRoot(runtimeRoot);
  if (!existsSync(cacheRoot) || !isUmbraUpdaterWorkspace(runtimeRoot, join(cacheRoot, 'session-check'))) return '';
  const fingerprint = await fingerprintAssets(sourceRoot);
  for (const entry of readdirSync(cacheRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^session-[a-z0-9._-]+$/i.test(entry.name)) continue;
    const workspaceRoot = join(cacheRoot, entry.name);
    if (!isUmbraUpdaterWorkspace(runtimeRoot, workspaceRoot)) continue;
    let session: any;
    let status: { success?: boolean; runtimeRoot?: string; sourceFingerprint?: string; needsReopen?: boolean };
    let origin: string;
    try {
      session = JSON.parse(readFileSync(join(workspaceRoot, 'session.json'), 'utf8'));
      if (!canProbeSetup(resolve(session.runtimeRoot) === runtimeRoot, session.token, session.updaterPid, session.port)) continue;
      process.kill(session.updaterPid, 0);
      origin = `http://127.0.0.1:${session.port}`;
      const response = await fetch(`${origin}/api/health?token=${encodeURIComponent(session.token)}`, { cache: 'no-store', signal: AbortSignal.timeout(750) });
      status = await response.json();
      const action = setupSessionAction(response.ok, status.success === true, status.runtimeRoot === runtimeRoot,
        session.sourceFingerprint === fingerprint, typeof session.sourceRoot === 'string' && resolve(session.sourceRoot) === resolve(sourceRoot),
        status.sourceFingerprint === fingerprint, !!status.needsReopen);
      if (action === 'skip') continue;
      if (action === 'reuse') return `${origin}/?token=${encodeURIComponent(session.token)}`;
    } catch { continue; }
    // Ask the owned session to close. Its admission guard preserves active jobs;
    // never kill an updater or overwrite its live cache snapshot.
    const closing = await fetch(`${origin}/api/close?token=${encodeURIComponent(session.token)}`, { method: 'POST', signal: AbortSignal.timeout(2000) });
    const result = await closing.json() as { success?: boolean; error?: string };
    if (!closing.ok || !result.success) throw new Error(result.error || 'Finish the current Setup operation before reopening the updated Setup.');
    let exited = false;
    for (let attempt = 0; attempt < 30; attempt++) {
      await Bun.sleep(100);
      try { process.kill(session.updaterPid, 0); } catch { exited = true; break; }
    }
    if (!exited) throw new Error('The old Setup is still closing. Retry opening Setup.');
  }
  return '';
}

function openBrowser(url: string) {
  if (process.platform === 'win32') {
    spawn('cmd.exe', ['/d', '/c', 'start', '', url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref();
    return;
  }
  spawn('xdg-open', [url], {
    detached: true,
    stdio: 'ignore',
  }).unref();
}

async function availablePort(preferred = 0): Promise<number> {
  return new Promise((ok, fail) => {
    const probe = createServer(); probe.once('error', error => {
      probe.close();
      if (preferred && (error as NodeJS.ErrnoException).code === 'EADDRINUSE') void availablePort().then(ok, fail);
      else fail(error);
    });
    probe.listen(preferred, '127.0.0.1', () => {
      const address = probe.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      probe.close(error => error ? fail(error) : port ? ok(port) : fail(new Error('Could not allocate a Setup port.')));
    });
  });
}

async function main() {
  const args = setupArguments(Bun.argv.slice(2));
  const runtimeRoot = resolve(args.root || process.env.UMBRA_ROOT || process.cwd());
  const sourceRoot = resolve(args.source || join(runtimeRoot, 'resources', 'app'));
  const { preferredPort, serverPid, launcherPid, appHost, tab } = args;
  const token = args.token || randomUUID();
  let configuredAppPort = Number(process.env.UMBRA_PORT || 8212);
  try {
    const settings = JSON.parse(readFileSync(join(runtimeRoot, 'User', 'Config', 'settings.json'), 'utf8'));
    if (!process.env.UMBRA_PORT) configuredAppPort = Number(settings.servers?.umbra?.port || 8212);
  } catch { /* Fresh installations use the standard main-app port. */ }
  const appPort = args.appPort(configuredAppPort);
  const existing = args.noReuse ? '' : await existingUpdaterUrl(runtimeRoot, sourceRoot);
  if (existing) {
    const url = `${existing}&tab=${tab}`;
    console.log(`UMBRA_UPDATER_URL=${url}`);
    console.log(`[UmbraSetup] Ready: ${url}`);
    if (!args.noOpen) openBrowser(url);
    return;
  }
  const port = await availablePort(preferredPort);
  cleanupInactiveUmbraUpdaterWorkspaces(runtimeRoot, {
    staleAfterMs: ABANDONED_WORKSPACE_AGE_MS,
  });
  const cacheRoot = resolveUmbraUpdaterCacheRoot(runtimeRoot);
  const workspaceRoot = join(cacheRoot, `session-${Date.now()}-${randomUUID()}`);
  if (!isUmbraUpdaterWorkspace(runtimeRoot, workspaceRoot)) throw new Error('The Updater cache path contains a redirected directory.');
  mkdirSync(cacheRoot, { recursive: true });
  mkdirSync(workspaceRoot, { recursive: false });

  const bunName = process.platform === 'win32' ? 'bun.exe' : 'bun';
  const bunPath = join(workspaceRoot, bunName);
  const updaterPath = join(workspaceRoot, 'UmbraSetupApp.js');
  mkdirSync(join(workspaceRoot, 'setup'));
  mkdirSync(join(workspaceRoot, 'updater'));
  copyRequired(process.execPath, bunPath);
  for (const [file, target] of sessionAssets) {
    copyRequired(join(sourceRoot, file), join(workspaceRoot, target || file));
  }
  if (process.platform !== 'win32') {
    chmodSync(bunPath, 0o755);
  }

  const sessionPath = join(workspaceRoot, 'session.json');
  const session = {
    runtimeRoot,
    sourceRoot,
    // Record the detached bytes. Installed assets can change during copy.
    sourceFingerprint: await fingerprintAssets(workspaceRoot, true),
    workspaceRoot,
    token,
    port,
    serverPid,
    launcherPid,
    appPort,
    appHost,
    createdAt: new Date().toISOString(),
    updaterPid: 0,
    workerPid: 0,
    relaunchPid: 0,
  };
  writeFileSync(sessionPath, `${JSON.stringify(session, null, 2)}\n`, 'utf8');

  const child = spawn(bunPath, [updaterPath, '--session', sessionPath, '--root', runtimeRoot, '--source', sourceRoot,
    '--ui-source', workspaceRoot, '--port', String(port), '--token', token, '--tab', tab, '--no-open'], {
    cwd: workspaceRoot,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      UMBRA_ROOT: runtimeRoot,
    },
  });
  const origin = `http://127.0.0.1:${port}`;
  try {
    if (!child.pid) {
      child.once('error', () => {}); // spawn may also report asynchronously
      throw new Error('The standalone updater process did not start.');
    }
    await waitUntilReady(origin, token, child);
  }
  catch (error) {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      try { child.kill(); } catch { /* Preserve the startup failure. */ }
    }
    try { requestUmbraUpdaterWorkspaceCleanup(workspaceRoot); } catch { /* Clean up on next start. */ }
    throw error;
  }
  child.unref();
  const updaterUrl = `${origin}/?token=${encodeURIComponent(token)}&tab=${tab}`;
  console.log(`UMBRA_UPDATER_URL=${updaterUrl}`);
  console.log(`[UmbraSetup] Ready: ${updaterUrl}`);
  if (!args.noOpen) openBrowser(updaterUrl);
}

if (import.meta.main) {
  void main().catch((error) => {
    console.error('[UmbraUpdaterBootstrap] Failed:', error);
    process.exit(1);
  });
}
