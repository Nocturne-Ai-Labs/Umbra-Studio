import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { spawn, spawnSync, type SpawnOptions } from 'node:child_process';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { runBlood } from '../backend/native/BloodSession';
import { FirstRunService } from '../backend/FirstRunService';
import {
  normalizeUmbraAppLanguage,
  type UmbraMigrationRequest,
} from '../shared/onboarding/firstRun';
import { resolveUmbraWindowsLauncher } from '../shared/portableLauncher';
import { assertSeparateMigrationPaths, resolveMigrationPath } from '../shared/migrationPaths';
import { MigrationTransferJournal } from './MigrationTransferJournal';
import {
  migrationRules, nextMigrationStep, MigrationStep,
  migrationDelay, migrationNodeSync, NodeSync, migrationRelaunch, Relaunch, admitMigrationRequest,
} from './MigrationPolicy';

function relocation(source: string, destination: string) {
  // Preserve context-sensitive Greek final sigma in Windows path comparisons.
  const sigma = source.replace(/[σς]/g, 'Σ').toLowerCase().replace(/[^σς]/g, '').replaceAll('σ', '0').replaceAll('ς', '1');
  return { source, destination, sigma };
}

export { isExcludedMigrationPath } from './MigrationTransferJournal';

export function rewritePortableJsonFiles(destinationRoot: string, sourceRoot: string) {
  return portableTransaction({ action: 'documents', ...relocation(sourceRoot, destinationRoot) });
}

// All active paths live in the prepared Studio database. User-selected
// roots are data only. The native executable comes from the launcher tree.
function portableTransaction<T = number>(request: object): Promise<T> {
  // An offline relocation may rewrite an entire library in one transaction.
  // Allow the maximum timer interval instead of the interactive RPC deadline.
  return runBlood<T>('portable', request, { sourceRoot: resolve(import.meta.dir, '..'), timeoutMs: 0x7fffffff });
}

export async function rewritePortableDatabasePaths(destinationRoot: string, sourceRoot: string): Promise<number> {
  return portableTransaction({ action: 'rewrite', ...relocation(sourceRoot, destinationRoot) });
}

// A first launch prepares the empty destination before the user chooses
// to import. Very old installs can supply standalone indexes without a
// GalleryDb. Reopen only those imports once per completed file transfer.
async function prepareTransferredImports(journal: MigrationTransferJournal) {
  const { run, gallery, editor, corpus, downloads } = await journal.imports();
  const imports = migrationRules().migrationImports(gallery, editor, corpus, downloads);
  if (!imports) return;
  await portableTransaction({
    action: 'imports',
    destination: journal.destinationRoot,
    marker: `move-import:${basename(journal.root)}:${run}`,
    editor: !!(imports & 1),
    downloads: !!(imports & 4),
    corpus: !!(imports & 2),
  });
}

export async function updateMigratedLanguage(destinationRoot: string, language: string, sourceRoot = destinationRoot) {
  await portableTransaction<{ saved: boolean }>({
    action: 'preferences', ...relocation(sourceRoot, destinationRoot), language: normalizeUmbraAppLanguage(language),
  });
}

function probeServer(pid: number) {
  try {
    process.kill(pid, 0);
    return 'alive' as const;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ESRCH' || code === 'EPERM' ? code : 'unknown';
  }
}

async function waitForServerExit(pid: number) {
  const startedAt = Date.now();
  for (;;) {
    const probe = probeServer(pid);
    await Bun.sleep(migrationDelay(probe, Date.now() - startedAt));
    if (probe === 'ESRCH') return;
  }
}

function syncLatestUmbraNodes(request: UmbraMigrationRequest): { synced: boolean; warning: string } {
  const comfyRoot = join(request.destinationRoot, 'Tools', 'ComfyUI');
  const setupScript = join(request.destinationSourceRoot, 'setup-tools.ts');
  const installed = existsSync(comfyRoot);
  const step = migrationNodeSync(installed, installed && existsSync(setupScript));
  if (step === NodeSync.Skip) return { synced: false, warning: '' };
  if (step === NodeSync.Missing) {
    return { synced: false, warning: 'Umbra-Nodes setup script was not found.' };
  }
  const result = spawnSync(process.execPath, [setupScript, 'umbra-nodes'], {
    cwd: request.destinationSourceRoot,
    env: {
      ...process.env,
      UMBRA_ROOT: request.destinationRoot,
    },
    encoding: 'utf8',
    windowsHide: true,
  });
  const output = `${result.stdout || ''}\n${result.stderr || ''}`.trim();
  if (migrationNodeSync(true, true, result.status, output) === NodeSync.Verified) {
    return { synced: true, warning: '' };
  }
  return {
    synced: false,
    warning: output || 'Umbra-Nodes could not be downloaded. Run ComfyUI custom-node setup after reconnecting.',
  };
}

function spawnLauncher(command: string, args: string[], options: SpawnOptions) {
  const child = spawn(command, args, options);
  child.once('error', error => console.warn('[UmbraMigration] Could not relaunch Studio. Open it manually.', error));
  child.unref();
}

function relaunchUmbra(request: UmbraMigrationRequest, enabled: boolean) {
  const windowsLauncher = process.platform === 'win32'
    ? resolveUmbraWindowsLauncher(request.destinationRoot)
    : null;
  const linuxLauncher = join(request.destinationRoot, 'start-umbra.sh');
  const windows = process.platform === 'win32';
  const plan = migrationRelaunch(enabled, request.restartOwner, windows, windows ? !!windowsLauncher : existsSync(linuxLauncher));
  if (plan === Relaunch.Skip) return;
  if (plan === Relaunch.Windows && windowsLauncher) {
    spawnLauncher(windowsLauncher.command, windowsLauncher.args, {
      cwd: request.destinationRoot,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    return;
  }
  if (plan === Relaunch.Shell) {
    spawnLauncher(linuxLauncher, [], {
      cwd: request.destinationRoot,
      detached: true,
      stdio: 'ignore',
    });
    return;
  }
  const sourceLauncher = join(request.destinationSourceRoot, 'launcher', 'UmbraWebLauncher.ts');
  spawnLauncher(process.execPath, [
    sourceLauncher,
    '--root',
    request.destinationRoot,
    '--source-root',
    request.destinationSourceRoot,
  ], {
    cwd: request.destinationSourceRoot,
    detached: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      UMBRA_ROOT: request.destinationRoot,
    },
  });
}

function appendMigrationLog(request: UmbraMigrationRequest, message: string) {
  const logPath = join(request.destinationRoot, 'Runtime', 'Migration', 'migration.log');
  mkdirSync(dirname(logPath), { recursive: true });
  appendFileSync(logPath, `[${new Date().toISOString()}] ${message}\n`, 'utf8');
}

function writeMigrationConsole(message: string) {
  console.log(`[UmbraMigration] ${message}`);
}

export async function runMigrationRequest(
  request: UmbraMigrationRequest,
  options: { waitForServer?: boolean; relaunch?: boolean } = {},
) {
  const rules = migrationRules();
  const service = new FirstRunService(request.destinationRoot, request.destinationSourceRoot);
  // Validate again in the worker before writing state or waiting on another process.
  service.inspectMigrationSource(request.sourceRoot);
  for (const treeName of ['User', 'Tools']) {
    assertSeparateMigrationPaths(join(request.sourceRoot, treeName), join(request.destinationRoot, treeName));
  }
  const shouldWaitForServer = options.waitForServer !== false;
  const shouldRelaunch = options.relaunch !== false;
  let journal: MigrationTransferJournal | null = null;
  try {
    const progress = { totalFiles: 0, processedFiles: 0, totalBytes: 0, processedBytes: 0, currentItem: '' };
    let conflicts = 0;
    let rewrittenJsonFiles = 0;
    let rewrittenDatabases = 0;
    let nodeSync = { synced: false, warning: '' };
    let movedUser = false;
    let movedTools = false;
    let lastProgressWriteAt = 0;
    let lastConsoleProgressAt = 0;
    const writeProgress = (force = false) => {
      const now = Date.now();
      const percent = rules.migrationProgress(+force, now - lastProgressWriteAt, now - lastConsoleProgressAt,
        progress.totalFiles, progress.processedFiles, progress.totalBytes, progress.processedBytes);
      if (percent === -2) return;
      lastProgressWriteAt = now;
      service.writeState({
        schemaVersion: 1,
        phase: 'migrating',
        language: normalizeUmbraAppLanguage(request.language),
        completedAt: null,
        migration: {
          mode: 'move',
          sourceRoot: request.sourceRoot,
          startedAt: request.createdAt,
          completedAt: null,
          movedUser,
          movedTools,
          umbraNodesSynced: false,
          ...progress,
          error: '',
        },
      });
      if (percent >= 0) {
        lastConsoleProgressAt = now;
        writeMigrationConsole(
          `${percent}% · ${progress.processedFiles}/${progress.totalFiles} files · ${progress.currentItem || 'Preparing'}`,
        );
      }
    };

    // All side effects stay here. Blood chooses each step only after the
    // previous one succeeds, including the journal commit before publication.
    let step = MigrationStep.Done;
    for (;;) {
      step = nextMigrationStep(step, shouldWaitForServer, progress);
      if (step === MigrationStep.Done) break;
      if (step === MigrationStep.Wait) {
        appendMigrationLog(request, `Waiting for Umbra server process ${request.serverPid} to exit.`);
        await waitForServerExit(request.serverPid);
        continue;
      }
      if (step === MigrationStep.Inspect) {
        service.inspectMigrationSource(request.sourceRoot);
        appendMigrationLog(request, `Migrating from ${request.sourceRoot}.`);
        writeMigrationConsole(`Moving data from ${request.sourceRoot}`);
        continue;
      }
      if (step === MigrationStep.Plan) {
        journal = await MigrationTransferJournal.open(request.sourceRoot, request.destinationRoot);
        await journal.plan();
        Object.assign(progress, await journal.progress());
        writeProgress(true);
        appendMigrationLog(
          request,
          `Move inventory ready: ${progress.totalFiles} files, ${progress.totalBytes} bytes.`,
        );
        continue;
      }
      if (!journal) throw new Error('Migration inventory is unavailable.');
      switch (step) {
        case MigrationStep.Transfer: {
          await journal.move((current) => { Object.assign(progress, current); writeProgress(); });
          const summary = await journal.summary();
          movedUser = !!summary.user;
          movedTools = !!summary.tools;
          conflicts = summary.conflicts;
          // Very large byte totals may have lost precision during JS addition.
          if (!Number.isSafeInteger(progress.totalBytes)) Object.assign(progress, await journal.progress());
          writeProgress(true);
          appendMigrationLog(request, 'User and Tools transfers committed; recovery receipts retained.');
          writeMigrationConsole('User and Tools transfers complete.');
          break;
        }
        case MigrationStep.Imports: await prepareTransferredImports(journal); break;
        case MigrationStep.Preferences:
          await updateMigratedLanguage(request.destinationRoot, request.language, request.sourceRoot);
          break;
        case MigrationStep.Documents:
          rewrittenJsonFiles = await rewritePortableJsonFiles(request.destinationRoot, request.sourceRoot);
          break;
        case MigrationStep.Database:
          rewrittenDatabases = await rewritePortableDatabasePaths(request.destinationRoot, request.sourceRoot);
          break;
        case MigrationStep.Nodes: nodeSync = syncLatestUmbraNodes(request); break;
        case MigrationStep.Commit: await journal.complete(); break;
        case MigrationStep.Publish: {
          const completedAt = new Date().toISOString();
          service.writeState({
            schemaVersion: 1,
            phase: 'complete',
            language: normalizeUmbraAppLanguage(request.language),
            completedAt,
            migration: {
              mode: 'move',
              sourceRoot: request.sourceRoot,
              startedAt: request.createdAt,
              completedAt,
              movedUser,
              movedTools,
              umbraNodesSynced: nodeSync.synced,
              ...progress,
              currentItem: '',
              error: nodeSync.warning,
              recoveryRoot: journal.root,
              conflictFiles: conflicts,
            },
          });
          break;
        }
        default: throw new Error('Unsupported migration step.');
      }
    }
    // A failed report or log cannot undo an already published migration.
    if (journal) {
      try { await journal.writeRecoveryReport(); }
      catch (error) { console.warn('[UmbraMigration] Migration completed; the readable report could not be refreshed. SQLite receipts are retained.', error); }
      try {
        appendMigrationLog(request, `Recovery receipts and ${conflicts} retained conflict(s): ${journal.root}`);
        appendMigrationLog(
          request,
          `Migration complete. JSON files updated: ${rewrittenJsonFiles}; databases updated: ${rewrittenDatabases}.`,
        );
        writeMigrationConsole('Migration complete. Returning control to Umbra.');
      } catch (error) { console.warn('[UmbraMigration] Migration completed. Log output was unavailable.', error); }
    }
  } catch (error) {
    try { await journal?.writeRecoveryReport(); } catch { /* Preserve the original migration failure; SQLite receipts remain authoritative. */ }
    const detail = error instanceof Error ? error.message : String(error);
    const message = journal ? `${detail} Recovery receipts: ${journal.root}` : detail;
    try {
      const previous = service.readState().migration;
      let durableProgress = {};
      let conflictFiles = previous?.conflictFiles || 0;
      try {
        if (journal) {
          durableProgress = await journal.progress();
          conflictFiles = (await journal.summary()).conflicts;
        }
      } catch { /* Keep the last published UI progress if the journal itself is unavailable. */ }
      service.writeState({
        schemaVersion: 1,
        phase: 'failed',
        language: normalizeUmbraAppLanguage(request.language),
        completedAt: null,
        migration: {
          mode: 'move',
          sourceRoot: request.sourceRoot,
          startedAt: request.createdAt,
          completedAt: null,
          movedUser: previous?.movedUser === true,
          movedTools: previous?.movedTools === true,
          umbraNodesSynced: false,
          totalFiles: previous?.totalFiles || 0,
          processedFiles: previous?.processedFiles || 0,
          totalBytes: previous?.totalBytes || 0,
          processedBytes: previous?.processedBytes || 0,
          currentItem: previous?.currentItem || '',
          ...durableProgress,
          error: message,
          recoveryRoot: journal?.root || previous?.recoveryRoot,
          conflictFiles,
        },
      });
      appendMigrationLog(request, `Migration failed: ${message}`);
      writeMigrationConsole(`Migration failed: ${message}`);
    } catch (reportError) {
      console.warn('[UmbraMigration] Could not publish the migration failure.', reportError);
    }
    throw error;
  } finally {
    await journal?.close();
    try { relaunchUmbra(request, shouldRelaunch); }
    catch (error) { console.warn('[UmbraMigration] Could not relaunch Studio. Open it manually.', error); }
  }
}

function readRequestPath(argv: string[]): string {
  const index = argv.findIndex((entry) => entry === '--request');
  if (index >= 0) return String(argv[index + 1] || '').trim();
  const inline = argv.find((entry) => entry.startsWith('--request='));
  return inline ? inline.slice('--request='.length).trim() : '';
}

async function main() {
  const supplied = readRequestPath(Bun.argv.slice(2));
  if (!supplied || supplied.includes('\0') || !existsSync(supplied) || !lstatSync(supplied).isFile()) {
    throw new Error('A valid migration request is required.');
  }
  const requestPath = resolve(supplied);
  const parsed = JSON.parse(readFileSync(requestPath, 'utf8')) as UmbraMigrationRequest;
  // The detached worker may start in a different working directory. Neither
  // setup scripts nor the source launcher may come from the import tree.
  const trusted = resolveMigrationPath(resolve(import.meta.dir, '..'));
  const runtime = process.env.UMBRA_ROOT;
  const validPath = (value: unknown): value is string => typeof value === 'string' && !!value && !value.includes('\0');
  const shape = parsed?.schemaVersion === 1 && validPath(parsed.requestPath) && validPath(parsed.sourceRoot)
    && validPath(parsed.destinationRoot) && validPath(parsed.destinationSourceRoot)
    && Number.isSafeInteger(parsed.serverPid) && parsed.serverPid >= 1;
  const matching = shape && resolve(parsed.requestPath) === requestPath;
  const trustedSource = matching && relative(trusted, resolveMigrationPath(parsed.destinationSourceRoot)) === '';
  admitMigrationRequest(shape, matching, trustedSource,
    trustedSource && (!runtime || relative(resolveMigrationPath(runtime), resolveMigrationPath(parsed.destinationRoot)) === ''));
  const request: UmbraMigrationRequest = {
    ...parsed,
    destinationSourceRoot: trusted,
    restartOwner: parsed.restartOwner === 'launcher' ? 'launcher' : 'worker',
  };
  await runMigrationRequest(request);
}

if (import.meta.main) {
  console.log('');
  console.log('============================================================');
  console.log(' Umbra Studio Migration Service');
  console.log(' Keep this window open until Umbra Studio reconnects.');
  console.log('============================================================');
  console.log('');
  void main().catch((error) => {
    console.error('[UmbraMigrationWorker] Fatal migration error:', error);
    process.exit(1);
  });
}
