import { randomUUID } from 'node:crypto';
import { migrationRules } from '../launcher/MigrationPolicy';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { isUmbraReleaseVersion } from '../shared/releaseVersion.mjs';
import { resolveMigrationPath, isSameMigrationPath, isMigrationPathInside } from '../shared/migrationPaths';
import {
  createPendingFirstRunState,
  normalizeFirstRunState,
  normalizeUmbraAppLanguage,
  type UmbraFirstRunState,
  type UmbraMigrationRequest,
  type UmbraMigrationSummary,
} from '../shared/onboarding/firstRun';

function readPackageVersion(rootPath: string): string {
  const candidates = [
    join(rootPath, 'resources', 'app', 'package.json'),
    join(rootPath, 'package.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (!existsSync(candidate)) continue;
      const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as Record<string, unknown>;
      const version = String(parsed.version || '').trim();
      if (version) return version;
    } catch {
      // Keep inspecting the remaining portable layouts.
    }
  }
  return 'Unknown';
}

function hasUmbraLauncher(rootPath: string): boolean {
  const markers = [
    join(rootPath, 'UmbraStudio.bat'),
    // Older portable releases used this launcher; retain detection so their
    // User and Tools folders can still be migrated into the batch-only layout.
    join(rootPath, 'UmbraStudio.exe'),
    join(rootPath, 'start-umbra.sh'),
    join(rootPath, 'resources', 'app', 'UmbraServer.js'),
    join(rootPath, 'resources', 'app', 'UmbraServer.ts'),
    join(rootPath, 'UmbraServer.ts'),
  ];
  return markers.some((marker) => existsSync(marker));
}

const enum Admission { Acquire, Complete, Release, Restore }
type Claim = { launched: boolean };
type MigrationStart = {
  source: unknown;
  language: unknown;
  serverPid: number;
  restartOwner: 'launcher' | 'worker';
  blocked: () => boolean;
  launch: (requestPath: string) => {
    once(event: 'spawn', listener: () => void): unknown;
    once(event: 'error', listener: (error: Error) => void): unknown;
    unref(): void;
  };
};

export class OnboardingConflict extends Error {
  constructor(stopping: boolean) {
    super(stopping ? 'First-time setup is no longer available.' : 'First-time setup or migration is already in progress.');
  }
}

function sourceCheck(stage: number, evidence: number) {
  const result = migrationRules().migrationSource(stage, evidence);
  if (result === 0) return;
  throw new Error([
    '',
    'Choose an existing Umbra Studio folder.',
    'Choose a previous Umbra Studio build, not the build currently running.',
    'The current Umbra Studio folder cannot be inside the previous build.',
    'Only a previous version folder may be migrated from inside the current Umbra Studio root.',
    'The selected folder does not look like an Umbra Studio portable build.',
  ][result]);
}

export class FirstRunService {
  readonly runtimeRoot: string;
  readonly sourceRoot: string;
  readonly statePath: string;
  readonly migrationRoot: string;

  constructor(runtimeRoot: string, sourceRoot: string) {
    this.runtimeRoot = resolve(runtimeRoot);
    this.sourceRoot = resolve(sourceRoot);
    this.statePath = join(this.runtimeRoot, 'User', 'Config', 'onboarding.json');
    this.migrationRoot = join(this.runtimeRoot, 'Runtime', 'Migration');
  }

  readState(): UmbraFirstRunState {
    try {
      if (!existsSync(this.statePath)) {
        const legacyState = this.readLegacyCompletedState();
        return legacyState ? this.writeState(legacyState) : createPendingFirstRunState();
      }
      return normalizeFirstRunState(JSON.parse(readFileSync(this.statePath, 'utf8')));
    } catch {
      return createPendingFirstRunState();
    }
  }

  private readLegacyCompletedState(): UmbraFirstRunState | null {
    const settingsPath = join(this.runtimeRoot, 'User', 'Config', 'settings.json');
    try {
      if (!existsSync(settingsPath)) return null;
      const settings = JSON.parse(readFileSync(settingsPath, 'utf8')) as {
        app?: Record<string, unknown>;
      };
      const appSettings = settings?.app;
      if (!appSettings || Array.isArray(appSettings) || Object.keys(appSettings).length === 0) {
        return null;
      }
      return {
        schemaVersion: 1,
        phase: 'complete',
        language: normalizeUmbraAppLanguage(appSettings['ui.language']),
        completedAt: new Date().toISOString(),
        migration: null,
      };
    } catch {
      return null;
    }
  }

  writeState(state: UmbraFirstRunState): UmbraFirstRunState {
    const normalized = normalizeFirstRunState(state);
    mkdirSync(dirname(this.statePath), { recursive: true });
    const temporaryPath = `${this.statePath}.tmp-${process.pid}-${Date.now()}`;
    writeFileSync(temporaryPath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8');
    renameSync(temporaryPath, this.statePath);
    return normalized;
  }

  completeFreshStart(languageValue: unknown): UmbraFirstRunState {
    const language = normalizeUmbraAppLanguage(languageValue);
    return this.writeState({
      schemaVersion: 1,
      phase: 'complete',
      language,
      completedAt: new Date().toISOString(),
      migration: null,
    });
  }

  // One service owns both mutating onboarding routes. A prior process's
  // persisted "migrating" phase is recovery evidence, never a live claim.
  private owner?: Claim;
  get onboardingBusy(): boolean { return this.owner !== undefined; }

  private admission(event: Admission, claim?: Claim, blocked = false, sameFile = false) {
    const flags = +this.onboardingBusy | (+blocked << 1) | (+(!!claim && claim === this.owner) << 2)
      | (+!!claim?.launched << 3) | (+sameFile << 4);
    return migrationRules().migrationAdmission(event, flags);
  }

  private acquire(blocked: () => boolean) {
    const decision = this.admission(Admission.Acquire, undefined, blocked());
    if (decision !== 1) throw new OnboardingConflict(decision === 3);
    const claim: Claim = { launched: false };
    this.owner = claim;
    return claim;
  }

  private release(claim: Claim) {
    if (this.admission(Admission.Release, claim) === 1) this.owner = undefined;
  }

  async finishOnboarding(language: unknown, save: () => Promise<unknown>, blocked: () => boolean) {
    const claim = this.acquire(blocked);
    try {
      await save();
      const decision = this.admission(Admission.Complete, claim, blocked());
      if (decision !== 1) throw new OnboardingConflict(decision === 3);
      return this.completeFreshStart(language);
    } finally {
      this.release(claim);
    }
  }

  // The worker validates and rechecks its own physical roots and receipts.
  // This stamp is solely for compensating an unsuccessful process launch.
  protected stagedRevision(request: UmbraMigrationRequest): string | undefined {
    try {
      const info = lstatSync(this.statePath, { bigint: true });
      if (!info.isFile() || !info.ino) return;
      const state = JSON.parse(readFileSync(this.statePath, 'utf8')) as UmbraFirstRunState;
      if (state.phase !== 'migrating' || state.migration?.startedAt !== request.createdAt
        || state.migration.sourceRoot !== request.sourceRoot) return;
      return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':');
    } catch { return; }
  }

  async startMigration(options: MigrationStart): Promise<void> {
    const claim = this.acquire(options.blocked);
    try {
      const request = this.prepareMigrationRequest(options.source, options.language, options.serverPid, options.restartOwner);
      const previous = this.readState();
      this.publishMigration(request);
      const revision = this.stagedRevision(request);
      try {
        const worker = options.launch(request.requestPath);
        await new Promise<void>((resolve, reject) => {
          // spawn() itself may succeed while the OS rejects the launch.
          // The first event settles this promise, including late errors.
          worker.once('error', reject);
          worker.once('spawn', resolve);
        });
        claim.launched = true;
        try { worker.unref(); }
        catch (error) { console.warn('[Migration] Worker started but could not detach:', error); }
      } catch (error) {
        const same = !!revision && revision === this.stagedRevision(request);
        if (this.admission(Admission.Restore, claim, false, same) === 1) this.writeState(previous);
        throw error;
      }
    } finally {
      // Once acknowledged, even a subsequent response failure cannot
      // reopen the delayed-shutdown window for a second worker.
      this.release(claim);
    }
  }

  inspectMigrationSource(sourceValue: unknown): UmbraMigrationSummary {
    const input = String(sourceValue || '').trim();
    const sourceRoot = resolve(input);
    const directory = !!input && existsSync(sourceRoot) && statSync(sourceRoot).isDirectory();
    sourceCheck(0, +!!input | (+directory << 1));

    const physicalSource = resolveMigrationPath(sourceRoot);
    const physicalRuntime = resolveMigrationPath(this.runtimeRoot);
    const same = isSameMigrationPath(physicalSource, physicalRuntime);
    const contains = isMigrationPathInside(physicalSource, physicalRuntime);
    const nested = isMigrationPathInside(physicalRuntime, physicalSource);
    const [top = ''] = nested ? relative(physicalRuntime, physicalSource).split(/[\\/]/).filter(Boolean) : [];
    const versioned = /^v/i.test(top) && isUmbraReleaseVersion(top.slice(1));
    sourceCheck(1, +same | (+contains << 1) | (+nested << 2) | (+versioned << 3));

    const marker = hasUmbraLauncher(sourceRoot);
    const hasUser = marker && existsSync(join(sourceRoot, 'User'));
    const hasTools = marker && existsSync(join(sourceRoot, 'Tools'));
    sourceCheck(2, +marker | (+hasUser << 1) | (+hasTools << 2));
    return {
      sourceRoot,
      version: readPackageVersion(sourceRoot),
      hasUser,
      hasTools,
      hasComfyUI: existsSync(join(sourceRoot, 'Tools', 'ComfyUI')),
      hasAIToolkit: existsSync(join(sourceRoot, 'Tools', 'AI-Toolkit')),
    };
  }

  createMigrationRequest(
    sourceValue: unknown,
    languageValue: unknown,
    serverPid: number,
    restartOwner: 'launcher' | 'worker' = 'worker',
  ): UmbraMigrationRequest {
    const request = this.prepareMigrationRequest(sourceValue, languageValue, serverPid, restartOwner);
    this.publishMigration(request);
    return request;
  }

  protected prepareMigrationRequest(
    sourceValue: unknown,
    languageValue: unknown,
    serverPid: number,
    restartOwner: 'launcher' | 'worker',
  ): UmbraMigrationRequest {
    const source = this.inspectMigrationSource(sourceValue);
    const language = normalizeUmbraAppLanguage(languageValue);
    mkdirSync(this.migrationRoot, { recursive: true });
    const requestPath = join(this.migrationRoot, `migration-${Date.now()}-${process.pid}-${randomUUID()}.json`);
    const request: UmbraMigrationRequest = {
      schemaVersion: 1,
      sourceRoot: source.sourceRoot,
      destinationRoot: this.runtimeRoot,
      destinationSourceRoot: this.sourceRoot,
      language,
      serverPid: Math.max(1, Math.floor(Number(serverPid) || process.pid)),
      restartOwner,
      createdAt: new Date().toISOString(),
      requestPath,
    };
    writeFileSync(requestPath, `${JSON.stringify(request, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    return request;
  }

  private publishMigration(request: UmbraMigrationRequest) {
    this.writeState({
      schemaVersion: 1,
      phase: 'migrating',
      language: request.language,
      completedAt: null,
      migration: {
        mode: 'move',
        sourceRoot: request.sourceRoot,
        startedAt: request.createdAt,
        completedAt: null,
        movedUser: false,
        movedTools: false,
        umbraNodesSynced: false,
        totalFiles: 0,
        processedFiles: 0,
        totalBytes: 0,
        processedBytes: 0,
        currentItem: '',
        error: '',
      },
    });
  }
}
