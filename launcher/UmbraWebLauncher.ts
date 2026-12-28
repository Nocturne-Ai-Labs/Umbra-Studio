import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { platform } from 'node:os';
import { superviseUmbraLaunch } from '../shared/umbraLaunchWatch';
import { inspectLauncherStatus } from '../shared/umbraRuntimeHealth';
import {
  alreadyRunningExitCode, buildListenerOrigin, childExit, clampPort, Exit, findBunBinary, findRuntimeLayout,
  readListenerSettings, launchMode, Listener, markerAction, migrationResult, Mode, normalizeBindHost, parseArgs, waitForListener,
} from './WebLaunchPolicy';
import {
  clearUmbraShutdownMarker,
  isUmbraShutdownMarkerForProcess,
  readUmbraShutdownMarker,
  type UmbraShutdownMarker,
} from '../shared/umbraShutdownMarker';
import { cleanupInactiveUmbraUpdaterWorkspaces } from '../shared/umbraUpdaterWorkspace';

const SHUTDOWN_MARKER_POLL_MS = 250;
const SHUTDOWN_GRACE_TIMEOUT_MS = 30_000;
const SHUTDOWN_FORCE_EXIT_TIMEOUT_MS = 6_000;
const TERMINAL_MODE_ENV = 'visible';
const TERMINAL_CHILD_ENV = 'UMBRA_TERMINAL_CHILD';
const LAUNCHER_IN_TERMINAL_ENV = 'UMBRA_LAUNCHER_IN_TERMINAL';
const PAUSE_ON_EXIT_ENV = 'UMBRA_PAUSE_ON_EXIT';
const ALREADY_RUNNING_EXIT_CODE_ENV = 'UMBRA_ALREADY_RUNNING_EXIT_CODE';

function locateSystemBun(): string | null {
  const finder = process.platform === 'win32' ? 'where' : 'which';
  const result = spawnSync(finder, ['bun'], { encoding: 'utf-8', shell: process.platform === 'win32' });
  const first = result.stdout?.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
  return result.status === 0 && first ? first : null;
}

function todayStamp(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}${mm}${dd}`;
}

function ensureLogStream(runtimeRoot: string) {
  const logDir = join(runtimeRoot, 'User', 'Logs');
  mkdirSync(logDir, { recursive: true });
  return createWriteStream(join(logDir, `web-launcher-${todayStamp()}.log`), { flags: 'a' });
}

function writeLine(message: string) {
  process.stdout.write(`${message}\n`);
}

function writeBanner() {
  writeLine('');
  writeLine('============================================================');
  writeLine(' Umbra Studio Webapp Terminal');
  writeLine(' Backend, Gallery Bridge, and ComfyUI logs appear here.');
  writeLine(' Close this window or press Ctrl+C to stop Umbra.');
  writeLine('============================================================');
  writeLine('');
}

function relaunchInVisibleTerminal() {
  const args = Bun.argv.slice(2);
  const executableRoot = dirname(process.execPath);
  const executableName = process.execPath.slice(executableRoot.length + 1);
  spawn('cmd.exe', ['/d', '/c', executableName, ...args], {
    cwd: executableRoot,
    detached: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      [TERMINAL_CHILD_ENV]: '1',
      [LAUNCHER_IN_TERMINAL_ENV]: '1',
      [PAUSE_ON_EXIT_ENV]: '1',
      UMBRA_TERMINAL_MODE: TERMINAL_MODE_ENV,
    },
  }).unref();
}

async function pauseBeforeExitIfRequested() {
  if (!(launchMode(platform(), process.execPath, process.env) & Mode.Pause)) return;
  writeLine('');
  writeLine('[UmbraWebLauncher] Press Enter to close this terminal.');
  await new Promise<void>((resolvePause) => {
    try {
      process.stdin.resume();
      process.stdin.once('data', () => resolvePause());
    } catch {
      resolvePause();
    }
  });
}

async function exitLauncher(code: number, pauseBeforeExit = true): Promise<void> {
  if (pauseBeforeExit) await pauseBeforeExitIfRequested();
  process.exit(code);
}

function openBrowser(url: string) {
  if (platform() === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    return;
  }
  if (platform() === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    return;
  }
  spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
}

async function waitForExitWithin(exitPromise: Promise<number>, timeoutMs: number): Promise<number | null> {
  return await Promise.race([
    exitPromise,
    Bun.sleep(timeoutMs).then(() => null),
  ]);
}

type SupervisedChildExit = {
  code: number;
  forced: boolean;
  shutdownMarker: UmbraShutdownMarker | null;
};

async function waitForChildExitWithShutdownSupervision(
  child: ChildProcessWithoutNullStreams,
  exitPromise: Promise<number>,
  runtimeRoot: string,
): Promise<SupervisedChildExit> {
  let marker: UmbraShutdownMarker | null = null;
  // Attach one exit handler for the entire process lifetime. Racing the same
  // promise every 250 ms retains every losing handler until the server exits.
  const timedOut = new Promise<void>(resolveTimeout => {
    const timer = setInterval(() => {
      const current = readUmbraShutdownMarker(runtimeRoot);
      if (!current) return;
      const nowMs = Date.now();
      const action = markerAction(isUmbraShutdownMarkerForProcess(current, child.pid || 0, { nowMs }),
        current.launcherPid || 0, process.pid, nowMs - current.requestedAtMs, SHUTDOWN_GRACE_TIMEOUT_MS);
      if (!action) return;
      if (!marker) {
        marker = current;
        writeLine(`[UmbraWebLauncher] Umbra requested ${current.reason} shutdown; waiting for Bun PID ${current.serverPid}.`);
      }
      if (action === 2) {
        clearInterval(timer);
        resolveTimeout();
      }
    }, SHUTDOWN_MARKER_POLL_MS);
    void exitPromise.then(() => clearInterval(timer));
  });
  const code = await Promise.race([exitPromise, timedOut]);
  if (typeof code === 'number') return { code, forced: false, shutdownMarker: marker };
  writeLine(`[UmbraWebLauncher] Bun PID ${child.pid} did not exit gracefully. Terminating the owned server process.`);
  if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
  const forcedCode = await waitForExitWithin(exitPromise, SHUTDOWN_FORCE_EXIT_TIMEOUT_MS);
  if (forcedCode !== null) return { code: forcedCode, forced: true, shutdownMarker: marker };
  throw new Error(`Umbra Bun process ${child.pid} remained alive after the forced shutdown attempt.`);
}

function wireShutdown(child: ChildProcessWithoutNullStreams, readiness: AbortController) {
  child.stdin.on('error', () => { /* Already exiting. */ });
  let shuttingDown = false;
  let forceTimer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    readiness.abort();
    // A private pipe reaches this child even before its HTTP listener exists.
    // Sending SIGTERM through ChildProcess.kill() forcibly exits Bun on Windows.
    child.stdin.end('Q');
    forceTimer = setTimeout(() => {
      if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
    }, SHUTDOWN_GRACE_TIMEOUT_MS + SHUTDOWN_FORCE_EXIT_TIMEOUT_MS);
    forceTimer.unref?.();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  return () => {
    if (forceTimer) clearTimeout(forceTimer);
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  };
}

async function waitForExternalMigration(runtimeRoot: string): Promise<'complete' | 'failed'> {
  const path = join(runtimeRoot, 'User', 'Config', 'onboarding.json');
  for (;;) {
    try {
      const result = migrationResult(JSON.parse(readFileSync(path, 'utf8')).phase);
      if (result) return result;
    } catch { /* The external worker may still be publishing state. */ }
    await Bun.sleep(500);
  }
}

async function main() {
  if (launchMode(platform(), process.execPath, process.env) & Mode.Relaunch) {
    relaunchInVisibleTerminal();
    return;
  }

  const launchStartedAt = Date.now();
  const options = parseArgs(Bun.argv.slice(2));
  const files = { platform: platform(), execPath: process.execPath, cwd: process.cwd(),
    launcherRoot: resolve(import.meta.dir, '..'), env: process.env, exists: existsSync };
  const { runtimeRoot, sourceRoot, serverEntrypoint } = findRuntimeLayout(options, files);
  const cleanUpdaterWorkspaces = () => {
    try {
      const removed = cleanupInactiveUmbraUpdaterWorkspaces(runtimeRoot);
      if (removed.length > 0) {
        writeLine(`[UmbraWebLauncher] Cleaned ${removed.length} finished updater workspace${removed.length === 1 ? '' : 's'}.`);
      }
    } catch (error) {
      console.warn('[UmbraWebLauncher] Could not clean a finished updater workspace:', error);
    }
  };
  cleanUpdaterWorkspaces();
  const updaterCleanupTimer = setInterval(cleanUpdaterWorkspaces, 5_000);
  updaterCleanupTimer.unref?.();
  const bunPath = findBunBinary(runtimeRoot, files, locateSystemBun);
  const resourcePath = relative(runtimeRoot, sourceRoot).replaceAll('\\', '/');
  const mode = launchMode(files.platform, files.execPath, files.env, existsSync(join(runtimeRoot, 'portable-mode')),
    resourcePath === 'resources/app' || resourcePath.startsWith('resources/app/'));
  const launcherDevMode = !!(mode & Mode.Development);
  const remoteSettings = readListenerSettings(join(runtimeRoot, 'User', 'Config', 'UmbraRemote', 'settings.json'));
  const effectivePort = options.portExplicit
    ? options.port
    : clampPort(process.env.UMBRA_PORT || remoteSettings.port || options.port, options.port);
  const bindHost = normalizeBindHost(
    process.env.UMBRA_HOST || process.env.HOST || remoteSettings.bindHost || '127.0.0.1',
  );
  const localOrigin = buildListenerOrigin(bindHost, effectivePort);
  const appUrl = `${localOrigin}/`;

  if (!serverEntrypoint) {
    console.error(`[UmbraWebLauncher] UmbraServer.js or UmbraServer.ts not found under ${sourceRoot}`);
    await exitLauncher(1);
    return;
  }
  if (!bunPath) {
    console.error('[UmbraWebLauncher] Bundled Bun runtime not found. Run webapp:prepare-runtime before packaging.');
    await exitLauncher(1);
    return;
  }

  const listener = await waitForListener(
    () => inspectLauncherStatus(runtimeRoot, localOrigin),
    () => console.warn('[UmbraWebLauncher] This installation is still starting. Waiting for its existing server to become ready.'),
  );
  if (listener !== Listener.Start && listener !== Listener.Reuse) {
    writeBanner();
    if (listener === Listener.Foreign) {
      writeLine(`[UmbraWebLauncher] Port ${effectivePort} is serving another installation or an unrecognized service.`);
      writeLine(`[UmbraWebLauncher] Expected root: ${runtimeRoot}`);
      writeLine('[UmbraWebLauncher] Check the configured port or stop the other service before launching again.');
    } else if (listener === Listener.Lost) {
      writeLine('[UmbraWebLauncher] The existing Umbra server stopped responding during startup. Check its log before retrying.');
    } else {
      writeLine(`[UmbraWebLauncher] Could not verify that ${localOrigin} is available. Check the listener settings before retrying.`);
    }
    await exitLauncher(1);
    return;
  }
  if (listener === Listener.Reuse) {
    writeBanner();
    writeLine(`[UmbraWebLauncher] Umbra is already running at ${appUrl} (checked in ${Date.now() - launchStartedAt}ms)`);
    if (!options.noOpen) openBrowser(appUrl);
    process.exit(alreadyRunningExitCode(process.env[ALREADY_RUNNING_EXIT_CODE_ENV]));
  }

  const cacheRoot = join(runtimeRoot, 'Runtime', 'Cache');
  const thumbnailCacheDir = join(cacheRoot, 'thumbnails');
  mkdirSync(thumbnailCacheDir, { recursive: true });

  writeBanner();
  writeLine(`[UmbraWebLauncher] Starting Umbra Studio webapp at ${appUrl}`);
  writeLine(`[UmbraWebLauncher] Runtime root: ${runtimeRoot}`);
  writeLine(`[UmbraWebLauncher] Source root: ${sourceRoot}`);
  writeLine(`[UmbraWebLauncher] Server entry: ${serverEntrypoint.label}`);
  writeLine(`[UmbraWebLauncher] Bind host: ${bindHost}`);
  writeLine(`[UmbraWebLauncher] Port: ${effectivePort}`);

  let browserOpened = options.noOpen;
  let serverLaunchNumber = 0;
  while (true) {
    const serverLaunchStartedAt = Date.now();
    const logStream = ensureLogStream(runtimeRoot);
    if (serverLaunchNumber > 0) {
      writeLine('');
      writeLine('[UmbraWebLauncher] Restarting Umbra after migration...');
    }
    clearUmbraShutdownMarker(runtimeRoot);
    const child = spawn(bunPath, [serverEntrypoint.path], {
      cwd: sourceRoot,
      env: {
        ...process.env,
        UMBRA_ROOT: runtimeRoot,
        UMBRA_PORT: String(effectivePort),
        UMBRA_HOST: bindHost,
        UMBRA_CACHE_DIR: cacheRoot,
        UMBRA_THUMBNAIL_CACHE_DIR: thumbnailCacheDir,
        UMBRA_WEB_LAUNCHER: '1',
        UMBRA_LAUNCHER_PIPE: '1',
        UMBRA_TERMINAL_MODE: TERMINAL_MODE_ENV,
        UMBRA_DEV_MODE: launcherDevMode ? '1' : '0',
        NODE_ENV: launcherDevMode ? (process.env.NODE_ENV || 'development') : 'production',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const readiness = new AbortController();
    const unwireShutdown = wireShutdown(child, readiness);
    child.stdout.on('data', (chunk) => {
      logStream.write(chunk);
      process.stdout.write(chunk);
    });
    child.stderr.on('data', (chunk) => {
      logStream.write(chunk);
      process.stderr.write(chunk);
    });
    const exitPromise = new Promise<number>((resolveExit) => {
      child.once('error', error => {
        console.error('[UmbraWebLauncher] Could not start server:', error);
        readiness.abort();
        unwireShutdown();
        logStream.end();
        resolveExit(1);
      });
      child.once('exit', (code) => {
        readiness.abort();
        unwireShutdown();
        logStream.end();
        resolveExit(code ?? 0);
      });
    });
    if (child.pid) {
      void superviseUmbraLaunch({
        sourceRoot, serverPid: child.pid, launcherPid: process.pid, signal: readiness.signal,
        inspect: () => inspectLauncherStatus(runtimeRoot, localOrigin),
        processState: () => readiness.signal.aborted ? 'canceled' : 'running',
        warning: () => console.warn('[UmbraWebLauncher] Server is still starting. Continuing to check for readiness.'),
      }).then(outcome => {
        if (outcome !== 'ready' || readiness.signal.aborted) return;
        writeLine(`[UmbraWebLauncher] Ready in ${Date.now() - serverLaunchStartedAt}ms: ${appUrl}`);
        if (!browserOpened) {
          openBrowser(appUrl);
          browserOpened = true;
        }
      }).catch(error => console.warn('[UmbraWebLauncher] Readiness check failed.', error));
    }
    const supervisedExit = await waitForChildExitWithShutdownSupervision(child, exitPromise, runtimeRoot);
    const { code, action } = childExit(supervisedExit.code, supervisedExit.forced, supervisedExit.shutdownMarker?.reason);
    writeLine('');
    writeLine(`[UmbraWebLauncher] Umbra server exited with code ${code}.`);
    if (action === Exit.Update) {
      writeLine('[UmbraWebLauncher] External updater has control. Closing this launcher so application files can be replaced.');
      await exitLauncher(0, false);
      return;
    }
    if (action !== Exit.Migration) {
      await exitLauncher(code);
      return;
    }

    writeLine('[UmbraWebLauncher] External migration service is moving data.');
    writeLine('[UmbraWebLauncher] Waiting for migration state; no port checks will run.');
    const migrationPhase = await waitForExternalMigration(runtimeRoot);
    writeLine(`[UmbraWebLauncher] Migration reported ${migrationPhase}.`);
    serverLaunchNumber += 1;
  }
}

if (import.meta.main) void main().catch(async (error) => {
  console.error('[UmbraWebLauncher] Fatal launcher error:', error);
  await exitLauncher(1);
});
