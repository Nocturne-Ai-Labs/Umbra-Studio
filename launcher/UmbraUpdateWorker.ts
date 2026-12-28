import {
  checkedUpdateEntry, requiredUpdateFiles, requireUpdateVersion,
  updateNodeMaintenance, freshShutdownMarker,
  executeUpdateTransaction, setupArguments, matchesWorkerRequest, updateInterval, UpdateInterval,
  waitForVerifiedStop, shutdownEvidence, stopVerifiedProcesses, workerPoll, nodeRuntimePath,
  archiveDisposition, prepareWorkerUpdate,
} from './UpdatePolicy';
import { applyPayload, checkBackupRemoval, rollbackSwap } from './UpdateSwap';
export { applyPayload, rollbackSwap };
import { cleanupLegacyUmbraUpdater } from '../shared/legacyUmbraUpdater';
import { writeUpdateJsonAtomic as writeJsonAtomic } from '../shared/updateStateFile';
import {
  chmodSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  appendFileSync,
  lstatSync,
  type WriteStream,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import yauzl from 'yauzl';
import {
  normalizeUmbraUpdateState,
  type UmbraUpdateState,
  type UmbraUpdateWorkerRequest,
} from '../shared/appUpdate';
import { resolveUmbraWindowsLauncher } from '../shared/portableLauncher';
import { inspectUmbraRuntimeHealth } from '../shared/umbraRuntimeHealth';
import { isUmbraProcessAlive, readUmbraProcessIdentity, processIdentityMatches, processIdentityBelongsToRoot, type UmbraProcessIdentity } from '../shared/umbraProcessIdentity';
import { isUmbraInstallationListenerClosed } from '../shared/umbraInstallationShutdown';
import { verifyBundledMediaRuntime } from '../shared/bundledMediaRuntime';
import { verifyBloodRuntime } from '../shared/bloodRuntime.mjs';
import { verifyBundledPythonHelpers } from '../shared/bundledPythonHelpers';
import {
  isUmbraShutdownMarkerForProcess, UMBRA_SHUTDOWN_MARKER_MAX_AGE_MS,
  readUmbraShutdownMarker,
} from '../shared/umbraShutdownMarker';
import {
  markUmbraUpdaterProcessHeartbeat,
  requestUmbraUpdaterWorkspaceCleanup,
} from '../shared/umbraUpdaterWorkspace';

function log(request: UmbraUpdateWorkerRequest, message: string) {
  const line = `[${new Date().toISOString()}] ${message}`;
  console.log(`[UmbraUpdater] ${message}`);
  try {
    const logPath = join(request.workspaceRoot, 'update.log');
    appendFileSync(logPath, line + '\n', 'utf8');
  } catch {
    // The update remains functional if logging is unavailable.
  }
}


function readState(request: UmbraUpdateWorkerRequest): UmbraUpdateState {
  const workspaceStatePath = join(request.workspaceRoot, 'update-state.json');
  for (const candidate of [workspaceStatePath, request.statePath]) {
    try {
      if (existsSync(candidate)) {
        return normalizeUmbraUpdateState(JSON.parse(readFileSync(candidate, 'utf8')), request.currentVersion);
      }
    } catch {
      // Continue to the next state copy.
    }
  }
  return normalizeUmbraUpdateState({}, request.currentVersion);
}

async function writeState(
  request: UmbraUpdateWorkerRequest,
  patch: Partial<UmbraUpdateState>,
): Promise<UmbraUpdateState> {
  const next = normalizeUmbraUpdateState({
    ...readState(request),
    ...patch,
  }, request.currentVersion);
  await writeJsonAtomic(join(request.workspaceRoot, 'update-state.json'), next);
  try {
    await writeJsonAtomic(request.statePath, next);
  } catch {
    // User/ is temporarily outside the app root while files are swapped.
  }
  return next;
}

export async function requestUmbraShutdown(
  request: Pick<UmbraUpdateWorkerRequest, 'bindHost' | 'port'>,
  send: (url: string, options: RequestInit) => Promise<Response> = fetch,
) {
  let busy = false;
  const host = request.bindHost === '::1' ? '[::1]' : '127.0.0.1';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), updateInterval(UpdateInterval.ShutdownRequest));
  try {
    const response = await send(`http://${host}:${request.port}/api/app/updater/shutdown`, {
      method: 'POST', redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      signal: controller.signal,
    });
    busy = response.status === 409;
    void response.body?.cancel().catch(() => undefined);
  } catch {
    // A missing listener means Umbra is already stopped. A live owned process
    // is handled by the exact-PID shutdown path below.
  } finally {
    clearTimeout(timeout);
  }
  // A deliberate refusal must never fall through to the process-stop path.
  if (busy) throw new Error('Studio is preparing another operation. Wait for it to finish before updating.');
}

async function waitForUmbraListenerToStop(
  request: UmbraUpdateWorkerRequest,
  timeoutMs = updateInterval(UpdateInterval.Listener),
): Promise<boolean> {
  const host = request.bindHost === '::1' ? '[::1]' : '127.0.0.1';
  const healthUrl = `http://${host}:${request.port}/api/healthz/ready`;
  const started = performance.now();
  for (;;) {
    const timeout = workerPoll('probe', performance.now() - started, timeoutMs);
    if (!timeout) return false;
    let stopped = false;
    try {
      const response = await fetch(healthUrl, {
        cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(timeout),
      });
      void response.body?.cancel().catch(() => undefined);
      stopped = !response.ok;
    } catch {
      stopped = true;
    }
    const delay = workerPoll('listener', performance.now() - started, timeoutMs, stopped);
    if (delay <= 0) return delay < 0;
    await Bun.sleep(delay);
  }
}

export type UmbraUpdateShutdownWaitOptions = {
  gracefulTimeoutMs?: number;
  forcedTimeoutMs?: number;
  pollIntervalMs?: number;
  shutdownStartedAtMs?: number;
};

const shutdownIdentities = new WeakMap<UmbraUpdateWorkerRequest, UmbraProcessIdentity[]>();

function bindShutdown(request: UmbraUpdateWorkerRequest, startedAtMs: number, required: boolean,
  marker: ReturnType<typeof readUmbraShutdownMarker>) {
  shutdownIdentities.delete(request);
  const identities = shutdownEvidence(marker, startedAtMs, required, [request.serverPid ?? 0, request.launcherPid ?? 0], {
    self: process.pid,
    fresh: () => !!marker && isUmbraShutdownMarkerForProcess(marker, marker.serverPid),
    read: readUmbraProcessIdentity, alive: isUmbraProcessAlive, matches: processIdentityMatches,
    owned: identity => processIdentityBelongsToRoot(identity, request.runtimeRoot),
  });
  if (identities) shutdownIdentities.set(request, identities);
  return identities;
}

export function adoptShutdownProcesses(request: UmbraUpdateWorkerRequest, startedAtMs: number): UmbraProcessIdentity[] {
  const identities = bindShutdown(request, startedAtMs, true, readUmbraShutdownMarker(request.runtimeRoot))!;
  // The public result must not expose the worker's future signal targets.
  return identities.map(identity => ({ ...identity }));
}

async function awaitShutdownMarker(request: UmbraUpdateWorkerRequest, earliest: number) {
  const started = performance.now();
  const limit = updateInterval(UpdateInterval.Listener);
  for (;;) {
    const marker = readUmbraShutdownMarker(request.runtimeRoot);
    const delay = workerPoll('marker', performance.now() - started, limit,
      freshShutdownMarker(marker?.requestedAtMs, earliest));
    if (delay <= 0) return bindShutdown(request, earliest, true, marker)!;
    await Bun.sleep(delay);
  }
}

export async function waitForProcesses(request: UmbraUpdateWorkerRequest, options: UmbraUpdateShutdownWaitOptions = {}) {
  const identities = shutdownIdentities.get(request) ?? bindShutdown(request,
    options.shutdownStartedAtMs ?? Date.parse(request.createdAt), false, readUmbraShutdownMarker(request.runtimeRoot));
  if (!identities) return;
  await waitForVerifiedStop(options, {
    running: () => identities.some(processIdentityMatches),
    clock: () => performance.now(),
    sleep: delay => Bun.sleep(delay),
    force: async () => {
      log(request, 'Umbra did not exit gracefully. Stopping verified owned processes.');
      await writeState(request, { phase: 'stopping', currentItem: 'Stopping a hung Umbra process' });
      stopVerifiedProcesses(identities, process.pid, process.platform === 'win32', processIdentityMatches, (pid, windows) => {
        if (windows) spawnSync('taskkill.exe', ['/PID', String(pid), '/F'], { stdio: 'ignore', windowsHide: true, timeout: 10_000 });
        else process.kill(pid, 'SIGKILL');
      });
    },
  });
}

export function safeArchiveEntryName(value: string): string {
  return checkedUpdateEntry(value, process.platform === 'win32', 0, 0, 0);
}

async function extractZip(
  archivePath: string,
  destinationRoot: string,
  request: UmbraUpdateWorkerRequest,
) {
  mkdirSync(destinationRoot, { recursive: true });
  let lastStateWriteAt = 0;
  let extractedBytes = 0;
  let entries = 0;
  await new Promise<void>((resolveExtract, rejectExtract) => {
    yauzl.open(archivePath, { lazyEntries: true, autoClose: true }, (openError, archive) => {
      if (openError || !archive) {
        rejectExtract(openError || new Error('Release archive could not be opened.'));
        return;
      }
      let settled = false;
      let activeInput: Readable | undefined;
      let activeOutput: WriteStream | undefined;
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        activeInput?.destroy();
        activeOutput?.destroy();
        try {
          archive.close();
        } catch {
          // Preserve the original extraction failure.
        }
        rejectExtract(error instanceof Error ? error : new Error(String(error)));
      };
      archive.on('error', fail);
      archive.on('end', () => {
        if (settled) return;
        settled = true;
        resolveExtract();
      });
      const extractEntry = async (entry: yauzl.Entry) => {
        if (settled) return;
        entries += 1;
        extractedBytes += entry.uncompressedSize;
        const fileType = (entry.externalFileAttributes >>> 16) & 0o170000;
        const relativePath = checkedUpdateEntry(entry.fileName, process.platform === 'win32', entries, extractedBytes, fileType);
        const destinationPath = resolve(destinationRoot, ...relativePath.split('/'));
        const rel = relative(resolve(destinationRoot), destinationPath);
        const now = Date.now();
        const action = archiveDisposition(!!rel && !rel.startsWith('..') && !isAbsolute(rel),
          relativePath.endsWith('/'), now - lastStateWriteAt, process.platform === 'win32', entry.externalFileAttributes >>> 16);
        if (!action) {
          fail(new Error(`Release archive escaped its extraction root: ${entry.fileName}`));
          return;
        }
        if (action.notify) {
          lastStateWriteAt = now;
          await writeState(request, { phase: 'extracting', currentItem: relativePath });
          if (settled) return;
        }
        if (action.directory) {
          mkdirSync(destinationPath, { recursive: true });
          archive.readEntry();
          return;
        }
        mkdirSync(dirname(destinationPath), { recursive: true });
        const input = await new Promise<Readable | undefined>((resolveInput, rejectInput) => {
          archive.openReadStream(entry, (streamError, stream) => {
            if (settled) {
              stream?.destroy();
              resolveInput(undefined);
            } else if (streamError || !stream) {
              rejectInput(streamError || new Error(`Could not extract ${relativePath}.`));
            } else {
              activeInput = stream;
              resolveInput(stream);
            }
          });
        });
        if (settled || !input) return;
        activeOutput = createWriteStream(destinationPath, { flags: 'wx' });
        let checksum = 0;
        const verifier = new Transform({ transform(chunk, _encoding, callback) {
          checksum = crc32(chunk, checksum);
          callback(null, chunk);
        } });
        await pipeline(input, verifier, activeOutput);
        if (checksum !== entry.crc32) throw new Error(`Release archive failed CRC verification: ${relativePath}`);
        activeInput = undefined;
        activeOutput = undefined;
        if (settled) return;
        if (action.permissions !== null) {
          try {
            chmodSync(destinationPath, action.permissions);
          } catch {
            // Known launchers are repaired after extraction.
          }
        }
        archive.readEntry();
      };
      archive.on('entry', (entry) => {
        // Archive callbacks must reject extraction, including synchronous filesystem failures.
        void extractEntry(entry).catch(fail);
      });
      try {
        archive.readEntry();
      } catch (error) {
        fail(error);
      }
    });
  });
}

export function findPayloadRoot(extractionRoot: string): string {
  if (existsSync(join(extractionRoot, 'resources', 'app', 'package.json'))) return extractionRoot;
  const directories = readdirSync(extractionRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(extractionRoot, entry.name));
  const nested = directories.find((candidate) => existsSync(join(candidate, 'resources', 'app', 'package.json')));
  if (nested) return nested;
  throw new Error('The release package is not a complete Umbra Studio portable build.');
}

export function verifyPayload(payloadRoot: string, request: UmbraUpdateWorkerRequest) {
  const currentWindowsLauncher = process.platform === 'win32'
    ? resolveUmbraWindowsLauncher(request.runtimeRoot)
    : null;
  const required = requiredUpdateFiles(process.platform === 'win32', currentWindowsLauncher?.flavor)
    .map(name => join(payloadRoot, name));
  const missing = required.filter((candidate) => {
    try { const entry = lstatSync(candidate); return !entry.isFile() || entry.isSymbolicLink(); }
    catch { return true; }
  });
  if (missing.length > 0) {
    throw new Error(`Release package is incomplete: ${missing.map((candidate) => basename(candidate)).join(', ')}`);
  }
  const packageJson = JSON.parse(readFileSync(required[0], 'utf8')) as Record<string, unknown>;
  requireUpdateVersion(packageJson.version, request.targetVersion);
  verifyBloodRuntime(payloadRoot, process.platform);
  const mediaPolicy = join(payloadRoot, 'resources', 'app', 'defaults', 'MediaTools', 'source-build-manifest.json');
  if (!existsSync(mediaPolicy)) throw new Error('Release package is missing its source-built media policy.');
  verifyBundledMediaRuntime(payloadRoot, process.platform, JSON.parse(readFileSync(mediaPolicy, 'utf8')));
  const helperPolicy = join(payloadRoot, 'resources', 'app', 'defaults', 'PythonHelpers', 'manifest.json');
  if (existsSync(helperPolicy)) verifyBundledPythonHelpers(payloadRoot, process.platform, JSON.parse(readFileSync(helperPolicy, 'utf8')));
}

function updateUmbraNodes(request: UmbraUpdateWorkerRequest): { status: UmbraUpdateState['nodeUpdate']; warning: string } {
  const comfyRoot = join(request.runtimeRoot, 'Tools', 'ComfyUI');
  const installed = existsSync(comfyRoot);
  const setupScript = join(request.runtimeRoot, 'resources', 'app', 'setup-tools.ts');
  const bunBinary = join(request.runtimeRoot, nodeRuntimePath(process.platform === 'win32'));
  const decision = updateNodeMaintenance(installed, installed && existsSync(setupScript) && existsSync(bunBinary));
  if (decision) return decision;
  const result = spawnSync(bunBinary, [setupScript, 'umbra-nodes'], {
    cwd: join(request.runtimeRoot, 'resources', 'app'),
    env: {
      ...process.env,
      UMBRA_ROOT: request.runtimeRoot,
    },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 5 * 60 * 1000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const output = `${result.stdout || ''}\n${result.stderr || ''}`.trim();
  return updateNodeMaintenance(true, true, { status: result.status, output })!;
}

export async function runUpdateRequest(request: UmbraUpdateWorkerRequest) {
  let backupRoot = '', preservedRoot = '', payloadRoot = '';
  let warnings: string[] = [];
  let nodeResult: ReturnType<typeof updateUmbraNodes>;
  await executeUpdateTransaction(!!request.keepWorkspaceAlive, {
    verify: async () => {
      await writeState(request, { phase: 'extracting', currentItem: 'Verifying release package before closing Umbra Studio' });
      const extractionRoot = join(request.workspaceRoot, `payload-${randomUUID()}`);
      await extractZip(request.archivePath, extractionRoot, request);
      payloadRoot = findPayloadRoot(extractionRoot);
      verifyPayload(payloadRoot, request);
    },
    shutdown: async () => {
      shutdownIdentities.delete(request);
      const health = await inspectUmbraRuntimeHealth(request.runtimeRoot, request.port, request.bindHost);
      let shutdownStartedAtMs = 0;
      await prepareWorkerUpdate(request.port, health, {
        stopping: async () => {
          await writeState(request, { phase: 'stopping', currentItem: 'Closing Umbra Studio and managed tools' });
          shutdownStartedAtMs = Date.now();
        },
        request: async () => {
          log(request, `Requesting Umbra ${request.currentVersion} shutdown.`);
          await requestUmbraShutdown(request);
          // The server records the marker before closing its listener. Never use
          // stale session PID values when Setup was opened independently or reused.
          const identities = await awaitShutdownMarker(request, shutdownStartedAtMs);
          const graceful = await waitForUmbraListenerToStop(request);
          return { graceful, verified: identities.length > 0 };
        },
        alreadyClosed: () => {
          log(request, `Umbra ${request.currentVersion} already closed before the update worker started.`);
        },
        wait: async (first) => {
          // Check again after settling. A tool may have survived the server.
          if (first) log(request, `Waiting for Umbra ${request.currentVersion} to close.`);
          await waitForProcesses(request, {
            shutdownStartedAtMs: health === 'owned' ? shutdownStartedAtMs : Date.now() - UMBRA_SHUTDOWN_MARKER_MAX_AGE_MS,
          });
        },
        settle: async () => {
          await writeState(request, {
            phase: 'stopping',
            currentItem: 'Allowing the previous Umbra server to finish releasing resources',
          });
          await Bun.sleep(updateInterval(UpdateInterval.Settle));
        },
        // Another process could have reclaimed the port during shutdown.
        closed: () => isUmbraInstallationListenerClosed(request.bindHost === '::1' ? '::1' : '127.0.0.1', request.port),
      });
    },
    replace: async () => {
      await writeState(request, { phase: 'applying', currentItem: 'Replacing application files' });
      ({ backupRoot, preservedRoot } = applyPayload(request, payloadRoot));
    },
    maintain: async () => {
      const retiredUpdater = cleanupLegacyUmbraUpdater(request.runtimeRoot);
      warnings = retiredUpdater.warnings;
      for (const warning of warnings) log(request, warning);
      await writeState(request, { phase: 'updating_nodes', currentItem: 'Updating Umbra Nodes' });
      nodeResult = updateUmbraNodes(request);
    },
    publish: async () => {
      await writeState(request, {
        phase: 'complete',
        currentVersion: request.targetVersion,
        nodeUpdate: nodeResult.status,
        warning: [...warnings, nodeResult.warning].filter(Boolean).join('\n'),
        completedAt: new Date().toISOString(),
        currentItem: '',
        error: '',
      });
    },
    discardBackup: () => {
      if (backupRoot && existsSync(backupRoot)) {
        checkBackupRemoval(request, backupRoot);
        rmSync(backupRoot, { recursive: true, force: true });
      }
    },
    cleanup: () => requestUmbraUpdaterWorkspaceCleanup(request.workspaceRoot),
    rollback: () => {
      if (backupRoot && existsSync(backupRoot)) {
        const retained = rollbackSwap(request, backupRoot, preservedRoot);
        if (retained) log(request, 'Failed update files retained for recovery: ' + retained + '. Review them before reclaiming disk space.');
      }
    },
    fail: async error => {
      const message = error instanceof Error ? error.message : String(error);
      await writeState(request, {
        phase: 'failed',
        completedAt: new Date().toISOString(),
        currentItem: '',
        error: message,
      });
      log(request, `Update failed: ${message}`);
    },
    warn: (stage, error) => {
      const message = error instanceof Error ? error.message : String(error);
      if (stage === 'rollback') log(request, 'Rollback also failed: ' + message);
      else log(request, 'The update succeeded, but ' + stage + ' cleanup needs attention: ' + message);
    },
  });
  log(request, 'Umbra Studio ' + request.targetVersion + ' was installed and is ready to launch from the updater.');
}

async function main() {
  const raw = setupArguments(Bun.argv.slice(2)).request.trim();
  if (!raw || !existsSync(raw)) throw new Error('A valid update request is required.');
  const requestPath = resolve(raw);
  const request = JSON.parse(readFileSync(requestPath, 'utf8')) as UmbraUpdateWorkerRequest;
  if (!matchesWorkerRequest(requestPath, request)) throw new Error('The update request failed its path safety validation.');
  markUmbraUpdaterProcessHeartbeat(request.workspaceRoot, 'worker');
  const heartbeat = setInterval(() => {
    try {
      markUmbraUpdaterProcessHeartbeat(request.workspaceRoot, 'worker');
    } catch {
      // The updater cleanup pass may remove a completed workspace during exit.
    }
  }, 2_500);
  heartbeat.unref();
  try { await runUpdateRequest(request); }
  finally { clearInterval(heartbeat); }
}

if (import.meta.main) {
  void main().catch((error) => {
    console.error('[UmbraUpdater] Fatal update error:', error);
    process.exit(1);
  });
}
