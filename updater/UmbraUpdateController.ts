import {
  updateAdmission, updateProgressDue, persistedUpdateAction, checkWorkerCompletion,
  relaunchConfirmed, updateInterval, UpdateInterval,
} from '../launcher/UpdatePolicy';
import { claimToolMaintenance, readToolMaintenance, trackToolMaintenanceChild } from '../shared/toolMaintenanceLock';
import { writeUpdateJsonAtomic as writeJsonAtomic } from '../shared/updateStateFile';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
} from 'node:fs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { AppUpdateService, readUmbraAppVersion } from '../backend/AppUpdateService';
import { PanelRoute, updatePanelRoute } from '../backend/native/ReleasePolicy';
import { installedSnapshot, panelActivity, prepareControllerInstall } from './UpdatePreparation';
import {
  createIdleUmbraUpdateState,
  isUmbraUpdateStateActive,
  normalizeUmbraUpdateState,
  recoverInterruptedUmbraUpdateState,
  type UmbraReleaseBuild,
  type UmbraUpdateState,
  type UmbraUpdateWorkerRequest,
} from '../shared/appUpdate';
import {
  hasActiveUmbraUpdaterProcess,
  acquireUmbraUpdaterLease,
  isUmbraUpdaterWorkspace,
  markUmbraUpdaterProcessHeartbeat,
  requestUmbraUpdaterWorkspaceCleanup,
} from '../shared/umbraUpdaterWorkspace';

type UpdaterSession = {
  runtimeRoot: string;
  sourceRoot: string;
  workspaceRoot: string;
  token: string;
  port: number;
  serverPid: number;
  launcherPid: number;
  appPort: number;
  appHost: string;
  createdAt: string;
  updaterPid?: number;
  workerPid?: number;
  relaunchPid?: number;
};

function json(value: unknown, status = 200): Response {
  return Response.json(value, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function localUmbraOrigin(session: UpdaterSession): string {
  const host = session.appHost === '::1' ? '[::1]' : '127.0.0.1';
  return `http://${host}:${session.appPort}`;
}

async function startExternalRelaunch(session: UpdaterSession, sessionPath: string) {
  const bunPath = join(session.workspaceRoot, process.platform === 'win32' ? 'bun.exe' : 'bun');
  const workerPath = join(session.workspaceRoot, 'UmbraRelaunchWorker.js');
  if (!existsSync(bunPath) || !existsSync(workerPath)) {
    throw new Error('The external Umbra Studio relaunch worker is missing.');
  }
  const requestPath = join(session.workspaceRoot, 'relaunch-request.json');
  await writeJsonAtomic(requestPath, {
    schemaVersion: 1,
    runtimeRoot: session.runtimeRoot,
    workspaceRoot: session.workspaceRoot,
    requestPath,
    appPort: session.appPort,
    appHost: session.appHost || '127.0.0.1',
    updaterPid: process.pid,
    createdAt: new Date().toISOString(),
  });
  const child = spawn(bunPath, [workerPath, '--request', requestPath], {
    cwd: session.workspaceRoot,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...process.env,
      UMBRA_ROOT: resolve(session.runtimeRoot),
    },
  });
  const completion = new Promise<number>((resolveExit) => {
    child.once('exit', (code) => resolveExit(code ?? 1));
    child.once('error', () => resolveExit(1));
  });
  if (!child.pid) throw new Error('The external Umbra Studio relaunch worker did not start.');
  session.relaunchPid = child.pid;
  try { await writeJsonAtomic(sessionPath, session); }
  catch { console.warn('[UmbraSetupUpdates] Relaunch started, but its session record could not be refreshed.'); }
  child.unref();
  return { child, completion };
}

function readRelaunchState(session: UpdaterSession): { phase: 'starting' | 'ready' | 'failed'; error: string } {
  try {
    const state = JSON.parse(readFileSync(join(session.workspaceRoot, 'relaunch-state.json'), 'utf8'));
    if (['starting', 'ready', 'failed'].includes(state.phase)) return { phase: state.phase, error: String(state.error || '') };
  } catch { /* The worker has not published its startup status yet. */ }
  return { phase: 'starting', error: '' };
}

function isAuthorized(request: Request, url: URL, session: UpdaterSession): boolean {
  const supplied = url.searchParams.get('token')
    || request.headers.get('x-umbra-updater-token')
    || request.headers.get('x-umbra-setup-token')
    || '';
  return !!supplied && supplied === session.token;
}

function updaterStatePath(session: UpdaterSession): string {
  return join(session.workspaceRoot, 'update-state.json');
}

function readState(service: AppUpdateService, session: UpdaterSession): UmbraUpdateState {
  const workspaceState = updaterStatePath(session);
  try {
    if (existsSync(workspaceState)) {
      return normalizeUmbraUpdateState(JSON.parse(readFileSync(workspaceState, 'utf8')), service.currentVersion);
    }
  } catch {
    // Fall back to the durable copy under User/Config.
  }
  return service.readState();
}

async function writeState(service: AppUpdateService, session: UpdaterSession, patch: Partial<UmbraUpdateState>) {
  const next = normalizeUmbraUpdateState({
    ...readState(service, session),
    ...patch,
  }, service.currentVersion);
  await writeJsonAtomic(updaterStatePath(session), next);
  try {
    await service.writeState(next);
  } catch {
    // User/ can be momentarily unavailable during the atomic root swap.
  }
  return next;
}

async function runWorker(
  service: AppUpdateService,
  session: UpdaterSession,
  release: UmbraReleaseBuild,
  archivePath: string,
  verify: () => void,
) {
  const requestPath = join(session.workspaceRoot, 'update-request.json');
  const request: UmbraUpdateWorkerRequest = {
    schemaVersion: 1,
    runtimeRoot: resolve(session.runtimeRoot),
    archivePath: resolve(archivePath),
    workspaceRoot: resolve(session.workspaceRoot),
    requestPath: resolve(requestPath),
    statePath: service.statePath,
    // The worker must retain the live Bun server PID. The listener can stop
    // before Bun exits, and replacing application files while that process is
    // hung is what leaves the updater stranded.
    serverPid: session.serverPid,
    launcherPid: session.launcherPid,
    port: session.appPort,
    bindHost: session.appHost,
    currentVersion: service.currentVersion,
    targetVersion: release.version,
    targetTag: release.tag,
    packageName: release.packageName,
    createdAt: new Date().toISOString(),
    keepWorkspaceAlive: true,
  };
  await writeJsonAtomic(requestPath, request);
  const workerProcessLogPath = join(session.workspaceRoot, 'worker-process.log');
  const appendWorkerOutput = (value: unknown) => {
    try {
      appendFileSync(workerProcessLogPath, String(value), 'utf8');
    } catch {
      // The update transaction can briefly move application paths on Windows.
    }
  };
  const bunName = process.platform === 'win32' ? 'bun.exe' : 'bun';
  // The request write yielded. Recheck the exact installation and both
  // maintenance leases before the worker can receive any authority.
  verify();
  const worker = spawn(join(session.workspaceRoot, bunName), [
    join(session.workspaceRoot, 'UmbraUpdateWorker.js'),
    '--request',
    requestPath,
  ], {
    cwd: session.workspaceRoot,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  worker.stdout?.on('data', appendWorkerOutput);
  worker.stderr?.on('data', appendWorkerOutput);
  const completion = new Promise<number>((resolveExit) => {
    worker.once('exit', (value) => resolveExit(value ?? 1));
    worker.once('error', () => resolveExit(1));
  });
  session.workerPid = Number(worker.pid || 0);
  if (worker.pid) {
    try { for (const tool of ['comfyui', 'aitoolkit']) trackToolMaintenanceChild(session.runtimeRoot, tool, worker.pid); }
    catch (error) { worker.kill(); await completion; throw error; }
  }
  try { await writeJsonAtomic(join(session.workspaceRoot, 'session.json'), session); }
  catch { appendWorkerOutput('Update worker started, but its session record could not be refreshed.\n'); }
  const code = await completion;
  const state = readState(service, session);
  checkWorkerCompletion(code, state.phase, state.error);
}

async function initializeUpdate(service: AppUpdateService, session: UpdaterSession, release: UmbraReleaseBuild) {
  return writeState(service, session, {
    phase: 'downloading',
    currentVersion: service.currentVersion,
    targetVersion: release.version,
    targetTag: release.tag,
    packageName: release.packageName,
    totalBytes: release.packageBytes,
    processedBytes: 0,
    currentItem: release.packageName,
    startedAt: new Date().toISOString(),
    completedAt: null,
    nodeUpdate: 'pending',
    warning: '',
    error: '',
  });
}

async function runUpdate(service: AppUpdateService, session: UpdaterSession, release: UmbraReleaseBuild,
  initialState: UmbraUpdateState, verify: () => void) {
  let state = initialState;
  try {
    // Retries retain earlier logs/recovery copies and never reuse a completed ZIP.
    const downloadRoot = join(session.workspaceRoot, `download-${randomUUID()}`);
    mkdirSync(downloadRoot, { recursive: false });
    let lastProgressAt = 0;
    const downloaded = await service.downloadRelease(
      release,
      downloadRoot,
      async (processedBytes, totalBytes) => {
        const now = Date.now();
        if (!updateProgressDue(now - lastProgressAt, processedBytes, totalBytes)) return;
        lastProgressAt = now;
        state = await writeState(service, session, {
          ...state,
          phase: 'downloading',
          processedBytes,
          totalBytes: totalBytes || release.packageBytes,
        });
      },
    );
    verify();
    await writeState(service, session, {
      ...state,
      phase: 'stopping',
      processedBytes: downloaded.totalBytes,
      totalBytes: downloaded.totalBytes,
      currentItem: 'Closing Umbra Studio and managed tools',
    });
    await runWorker(service, session, release, downloaded.archivePath, verify);
  } catch (error) {
    await writeState(service, session, {
      phase: 'failed',
      completedAt: new Date().toISOString(),
      currentItem: '',
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

export type UmbraUpdateControllerOptions = {
  isSetupBusy?: () => boolean;
  needsReopen?: () => boolean;
  pollReopen?: (full: boolean) => Promise<boolean>;
  onClose: () => void | Promise<void>;
};

/** Mounted by the unified Setup server, which owns authentication and its listener. */
export async function createUmbraUpdateController(sessionFile: string, options: UmbraUpdateControllerOptions) {
  const sessionPath = resolve(sessionFile);
  if (!sessionPath || !existsSync(sessionPath)) throw new Error('A valid updater session is required.');
  const session = JSON.parse(readFileSync(sessionPath, 'utf8')) as UpdaterSession;
  if (
    resolve(session.workspaceRoot) !== resolve(join(sessionPath, '..'))
    || resolve(session.runtimeRoot) === resolve(session.workspaceRoot)
    || !isUmbraUpdaterWorkspace(session.runtimeRoot, session.workspaceRoot)
  ) {
    throw new Error('The updater session failed path safety validation.');
  }
  if (hasActiveUmbraUpdaterProcess(session.runtimeRoot)) {
    throw new Error('Another Updater operation is active for this installation.');
  }
  const releaseLease = acquireUmbraUpdaterLease(session.runtimeRoot, session.workspaceRoot);
  try {
    return await startUpdateController(session, sessionPath, options, releaseLease);
  } catch (error) {
    // A failed initialization can leave this still-live Setup PID recorded
    // as an active session even after releasing the installation lease.
    if (session.updaterPid === process.pid) {
      session.updaterPid = 0;
      await writeJsonAtomic(sessionPath, session).catch(() => undefined);
    }
    releaseLease();
    throw error;
  }
}

async function startUpdateController(session: UpdaterSession, sessionPath: string, options: UmbraUpdateControllerOptions,
  releaseLease: () => void) {
  session.updaterPid = process.pid;
  await writeJsonAtomic(sessionPath, session);
  markUmbraUpdaterProcessHeartbeat(session.workspaceRoot, 'updater');
  let currentVersion = readUmbraAppVersion(session.runtimeRoot, session.sourceRoot);
  const startupVersion = currentVersion;
  let installed = installedSnapshot(currentVersion, currentVersion, startupVersion);
  let service = new AppUpdateService(session.runtimeRoot, currentVersion);
  const observeVersion = () => readUmbraAppVersion(session.runtimeRoot, session.sourceRoot);
  const refreshInstalledVersion = () => {
    const now = observeVersion();
    installed = installedSnapshot(now, currentVersion, startupVersion);
    if (installed.replace) {
      currentVersion = now;
      service = new AppUpdateService(session.runtimeRoot, currentVersion);
    }
  };
  const persistedState = service.readState();
  const active = isUmbraUpdateStateActive(persistedState);
  const initial = persistedUpdateAction(persistedState.phase === 'complete', active,
    active && hasActiveUmbraUpdaterProcess(session.runtimeRoot, session.workspaceRoot),
    Date.parse(persistedState.completedAt || ''), Date.parse(session.createdAt || ''));
  if (initial === 'clear') {
    await writeState(service, session, createIdleUmbraUpdateState(currentVersion));
    console.log('[UmbraSetupUpdates] Cleared the completed state from an earlier updater session.');
  } else if (initial === 'recover') {
    await writeState(service, session, recoverInterruptedUmbraUpdateState(persistedState, currentVersion));
    console.warn('[UmbraSetupUpdates] Recovered abandoned ' + persistedState.phase + ' state from a previous updater session.');
  }
  // Do not strand an interval or lease when initial state recovery fails.
  const heartbeat = setInterval(() => {
    try {
      markUmbraUpdaterProcessHeartbeat(session.workspaceRoot, 'updater');
    } catch {
      // The worker may be completing cleanup as this updater exits.
    }
  }, 2_500);
  heartbeat.unref();
  let activeUpdate: Promise<void> | null = null;
  let activeRelaunch: Promise<void> | null = null;
  let admittingOperation = false;
  let closed = false;
  let relaunchState: { phase: 'idle' | 'starting' | 'ready' | 'failed'; error: string } = {
    phase: 'idle',
    error: '',
  };

  const activity = () => panelActivity(!!activeUpdate, !!activeRelaunch, admittingOperation);
  const isBusy = () => activity().busy;
  const setupBusy = () => options.isSetupBusy?.() === true;
  const changed = () => options.needsReopen?.() === true;
  const reopen = () => installed.reopen || changed();
  const needsReopen = () => {
    if (closed) return true;
    if (activity().refresh) refreshInstalledVersion();
    return reopen();
  };
  const pollChanged = (full = false) => options.pollReopen?.(full) ?? Promise.resolve(changed());
  const pollReopen = async (full = false) => {
    const sourceChanged = await pollChanged(full);
    if (closed) return true;
    if (activity().refresh) refreshInstalledVersion();
    return installed.reopen || sourceChanged;
  };
  return {
    isBusy,
    needsReopen,
    pollReopen,
    async fetch(request: Request): Promise<Response | null> {
      const url = new URL(request.url);
      const { route, refresh, includePrerelease } = updatePanelRoute(url, request.method, isAuthorized(request, url, session));
      if (route === PanelRoute.Other) return null;
      if (route === PanelRoute.Denied) return json({ success: false, error: 'Unauthorized updater session.' }, 403);
      // Never hold admission or a service reference across a source scan.
      let panelChanged = route === PanelRoute.State && await pollChanged();
      // A delayed state poll must never recover progress after lease release.
      if (closed) return json({ success: false, error: 'Updater session closed.' }, 409);
      if (activity().refresh) refreshInstalledVersion();
      const installedVersionVerified = installed.verified;
      if (route === PanelRoute.Health) {
        return json({ success: true, port: session.port, currentVersion, installedVersionVerified });
      }
      if (route === PanelRoute.Releases) {
        try {
          const summary = await service.listReleases({ refresh, includePrerelease });
          return json({ success: true, ...summary, installedVersionVerified });
        } catch (error) {
          return json({ success: false, error: error instanceof Error ? error.message : String(error) }, 502);
        }
      }
      if (route === PanelRoute.State) {
        const persisted = readState(service, session);
        const active = isUmbraUpdateStateActive(persisted);
        let state = persisted;
        if (persistedUpdateAction(false, active, !!activeUpdate || admittingOperation ||
          (active && hasActiveUmbraUpdaterProcess(session.runtimeRoot, session.workspaceRoot)), 0, 0) === 'recover') {
          // Serialize recovery writes with start and close admissions. Otherwise
          // a poll could overwrite the next attempt's initial progress record.
          admittingOperation = true;
          try { state = await writeState(service, session, recoverInterruptedUmbraUpdateState(persisted, currentVersion)); }
          finally { admittingOperation = false; }
          panelChanged = changed();
        }
        return json({ success: true, currentVersion, installedVersionVerified, state: { ...state, currentVersion }, busy: isBusy(), needsReopen: installed.reopen || panelChanged });
      }
      if (route === PanelRoute.Update) {
        const blocked = updateAdmission('update', { reopen: reopen(), busy: isBusy(), setup: setupBusy() });
        if (blocked) return json({ success: false, error: blocked.error }, blocked.status);
        admittingOperation = true;
        const owner = service;
        const tools = ['comfyui', 'aitoolkit'] as const;
        try {
          return await prepareControllerInstall(request, currentVersion, {
            json, installed: observeVersion, changed,
            releases: async include => (await owner.listReleases({ refresh: true, includePrerelease: include })).releases,
            occupied: () => setupBusy() || tools.some(tool => !!readToolMaintenance(session.runtimeRoot, tool)),
            claim: tool => claimToolMaintenance(session.runtimeRoot, tool),
            publish: release => initializeUpdate(owner, session, release),
            fail: error => writeState(owner, session, {
              phase: 'failed', completedAt: new Date().toISOString(), currentItem: '', error,
            }),
            start: (release, state, verify) => runUpdate(owner, session, release, state, verify),
            active: task => { activeUpdate = task; },
            report: error => console.error('[UmbraSetupUpdates] Update failed:', error),
          });
        } catch (error) {
          return json({ success: false, error: error instanceof Error ? error.message : String(error) }, 500);
        } finally { admittingOperation = false; }
      }
      if (route === PanelRoute.Relaunch) {
        const blocked = updateAdmission('relaunch', {
          busy: !!activeUpdate || admittingOperation, launch: !!activeRelaunch, setup: setupBusy(),
          valid: !isBusy() && readState(service, session).phase === 'complete',
        });
        if (blocked) return json({ success: false, error: blocked.error }, blocked.status);
        relaunchState = { phase: 'starting', error: '' };
        admittingOperation = true;
        try {
          await writeJsonAtomic(join(session.workspaceRoot, 'relaunch-state.json'), relaunchState);
          const launched = await startExternalRelaunch(session, sessionPath);
          activeRelaunch = (async () => {
            const timeout = setTimeout(() => {
              if (launched.child.exitCode === null && launched.child.signalCode === null) launched.child.kill();
            }, updateInterval(UpdateInterval.Relaunch));
            try {
              const code = await launched.completion;
              relaunchState = readRelaunchState(session);
              if (!relaunchConfirmed(code, relaunchState.phase)) {
                relaunchState = { phase: 'failed', error: relaunchState.error || 'Umbra Studio did not report ready. Review User/Logs/updater-relaunch.log and retry launching.' };
              }
            } finally { clearTimeout(timeout); }
          })().finally(() => { activeRelaunch = null; });
        } catch (error) {
          relaunchState = {
            phase: 'failed',
            error: error instanceof Error ? error.message : String(error),
          };
          return json({ success: false, error: relaunchState.error }, 500);
        } finally { admittingOperation = false; }
        return json({ success: true, accepted: true, origin: localUmbraOrigin(session) }, 202);
      }
      if (route === PanelRoute.RelaunchState) {
        return json({ success: true, ...relaunchState, origin: localUmbraOrigin(session) });
      }
      if (route === PanelRoute.Close) {
        const blocked = updateAdmission('close', { busy: isBusy(), setup: setupBusy() });
        if (blocked) return json({ success: false, error: blocked.error }, blocked.status);
        admittingOperation = true;
        setTimeout(() => { admittingOperation = false; void options.onClose(); }, 250);
        return json({ success: true });
      }
      return new Response('Not found', { status: 404 });
    },
    close() {
      if (closed) return;
      if (updateAdmission('close', { busy: isBusy(), setup: setupBusy() })) {
        throw new Error('Wait for Setup and updates to finish before closing.');
      }
      closed = true;
      clearInterval(heartbeat);
      releaseLease();
      requestUmbraUpdaterWorkspaceCleanup(session.workspaceRoot);
    },
  };
}
