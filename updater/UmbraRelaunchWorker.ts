import { matchesWorkerRequest, launchAttempts, relaunchDecision, setupArguments } from '../launcher/UpdatePolicy';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { spawn, type ChildProcess } from 'node:child_process';
import { join, resolve } from 'node:path';
import { resolveUmbraWindowsLauncher } from '../shared/portableLauncher';
import { launchVisibleWindowsUmbra } from '../shared/visibleUmbraLaunch';
import { ensureUmbraRuntimeReady } from '../shared/umbraRuntimeLaunch';
import { superviseUmbraLaunch } from '../shared/umbraLaunchWatch';
import { inspectUmbraRuntimeHealth, inspectUmbraRuntimeStatus } from '../shared/umbraRuntimeHealth';
import { writeUpdateJsonAtomic } from '../shared/updateStateFile';
import {
  markUmbraUpdaterProcessHeartbeat,
} from '../shared/umbraUpdaterWorkspace';

type UmbraRelaunchRequest = {
  schemaVersion: 1;
  runtimeRoot: string;
  workspaceRoot: string;
  requestPath: string;
  appPort: number;
  appHost: string;
  updaterPid: number;
  createdAt: string;
};

type UmbraLaunchHandle = {
  pid: number;
  child?: ChildProcess;
};

function launcherState(handle: UmbraLaunchHandle): 'running' | 'exited' | 'unknown' {
  if (handle.child && (handle.child.exitCode !== null || handle.child.signalCode !== null)) return 'exited';
  if (!Number.isSafeInteger(handle.pid) || handle.pid <= 0 || handle.pid === process.pid) return 'unknown';
  try {
    process.kill(handle.pid, 0);
    return 'running';
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH' ? 'exited' : 'unknown';
  }
}

function log(request: UmbraRelaunchRequest, message: string) {
  const line = `[${new Date().toISOString()}] ${message}`;
  console.log(`[UmbraRelaunchWorker] ${message}`);
  try {
    appendFileSync(join(request.workspaceRoot, 'relaunch.log'), `${line}\n`, 'utf8');
  } catch {
    // The launcher cleanup pass may remove the completed workspace during exit.
  }
  try {
    const logRoot = join(request.runtimeRoot, 'User', 'Logs');
    mkdirSync(logRoot, { recursive: true });
    appendFileSync(join(logRoot, 'updater-relaunch.log'), `${line}\n`, 'utf8');
  } catch {
    // Relaunch should not fail only because durable logging is unavailable.
  }
}

export function launchUmbraStudio(request: UmbraRelaunchRequest, attempt = crypto.randomUUID()): UmbraLaunchHandle {
  const runtimeRoot = resolve(request.runtimeRoot);
  if (process.platform === 'win32') {
    const launcher = resolveUmbraWindowsLauncher(runtimeRoot);
    if (!launcher) throw new Error('Umbra Studio launcher is missing from the updated installation.');
    return launchVisibleWindowsUmbra({ runtimeRoot: request.runtimeRoot, command: launcher.command, args: launcher.args,
      port: request.appPort, host: request.appHost, relaunch: true, attempt });
  }
  const launcherPath = join(runtimeRoot, 'start-umbra.sh');
  if (!existsSync(launcherPath)) throw new Error('Umbra Studio launcher is missing from the updated installation.');
  const child = spawn('/bin/bash', [launcherPath], {
    cwd: runtimeRoot,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    env: {
      ...process.env,
      UMBRA_ROOT: runtimeRoot,
      UMBRA_PORT: String(request.appPort),
      UMBRA_HOST: request.appHost || '127.0.0.1',
      UMBRA_UPDATER_RELAUNCH: '1',
      UMBRA_RELAUNCH_ATTEMPT: attempt,
      UMBRA_TERMINAL_MODE: 'visible',
      UMBRA_PAUSE_ON_EXIT: '0',
    },
  });
  if (!child.pid) throw new Error('Umbra Studio launcher did not start.');
  return { pid: child.pid, child };
}

async function launchWithRetry(request: UmbraRelaunchRequest): Promise<number> {
  let lastFailure = '';
  for (let attempt = 1; attempt <= launchAttempts; attempt += 1) {
    const health = await inspectUmbraRuntimeHealth(request.runtimeRoot, request.appPort, request.appHost);
    const plan = relaunchDecision(attempt, health);
    if (plan === 1) {
      await ensureUmbraRuntimeReady({
        runtimeRoot: request.runtimeRoot, port: request.appPort, host: request.appHost,
        launch: () => { throw new Error('The existing Umbra Studio instance stopped before becoming ready.'); },
      });
      return 0;
    }
    if (plan !== 2) throw new Error(`Port ${request.appPort} is occupied by another or unverified installation. Close it or select the intended app port before launching.`);
    const id = crypto.randomUUID();
    const handle = launchUmbraStudio(request, id);
    let launchError = '';
    handle.child?.once('error', error => { launchError = error.message; });
    const outcome = await superviseUmbraLaunch({
      sourceRoot: join(request.runtimeRoot, 'resources', 'app'), attempt: id,
      inspect: () => inspectUmbraRuntimeStatus(request.runtimeRoot, request.appPort, request.appHost),
      processState: () => launchError ? 'unknown' : launcherState(handle),
      warning: () => log(request, 'The launcher is still active. Continuing to wait for the same startup.'),
    }).finally(() => handle.child?.unref());
    const next = relaunchDecision(attempt, health, outcome);
    if (next === 0) return handle.pid;
    // Only a confirmed exit AND an absent listener allow another launch.
    // Never terminate a process tree or a reused PID on a readiness timeout.
    if (next === -2) throw new Error(launchError || 'The launcher or listener identity changed. Check the startup log before launching again.');
    lastFailure = 'Launcher exited before Studio reported ready.';
    log(request, 'Launch attempt ' + attempt + '/' + launchAttempts + ' failed. ' + lastFailure);
    if (next === -3) break;
    await Bun.sleep(next);
  }
  throw new Error(`Umbra Studio did not remain running after ${launchAttempts} attempts (${lastFailure}).`);
}

async function main() {
  const raw = setupArguments(Bun.argv.slice(2)).request;
  if (!raw || !existsSync(raw)) throw new Error('A valid relaunch request is required.');
  const requestPath = resolve(raw);
  const request = JSON.parse(readFileSync(requestPath, 'utf8')) as UmbraRelaunchRequest;
  if (!matchesWorkerRequest(requestPath, request)) throw new Error('The relaunch request failed its path safety validation.');

  markUmbraUpdaterProcessHeartbeat(request.workspaceRoot, 'relaunch');
  const heartbeat = setInterval(() => {
    try {
      markUmbraUpdaterProcessHeartbeat(request.workspaceRoot, 'relaunch');
    } catch {
      // The launcher may complete workspace cleanup as this worker exits.
    }
  }, 1_000);
  heartbeat.unref();
  const statePath = join(request.workspaceRoot, 'relaunch-state.json');
  try {
    await writeUpdateJsonAtomic(statePath, { phase: 'starting', error: '' });
    const launcherPid = await launchWithRetry(request);
    log(request, `Started stable Umbra Studio launcher PID ${launcherPid}.`);
    await writeUpdateJsonAtomic(statePath, { phase: 'ready', error: '', launcherPid });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(request, `Launch failed: ${message}`);
    await writeUpdateJsonAtomic(statePath, { phase: 'failed', error: message });
    throw error;
  } finally {
    clearInterval(heartbeat);
  }
}

if (import.meta.main) {
  void main().catch((error) => {
    console.error('[UmbraRelaunchWorker] Fatal:', error);
    process.exit(1);
  });
}
