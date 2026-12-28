import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { basename, join } from 'node:path';
import { receiveReleasePackage, releaseStorage, type ReleaseStorage } from './AppUpdateService';
import {
  assertManifestFields, assertReleaseName, gitFacts, gitStep, manifestField, manifestNotes,
  manifestSource, publishReleaseStage, safeStagingVersion,
} from './native/ReleasePolicy';

export type ReleaseChannel = 'stable' | 'beta';

export type ReleaseManifest = {
  version: string;
  packageUrl: string;
  channel: ReleaseChannel;
  notes?: string;
  publishedAt?: string;
  releaseNotesUrl?: string;
  sha256?: string;
  packageName?: string;
  feedUrl: string;
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeReleaseManifest(raw: unknown, feedUrl: string, channel: ReleaseChannel): ReleaseManifest {
  const root = record(raw) ? raw : undefined;
  const nested = record(root?.channels) ? root.channels[channel] : undefined;
  const slot = manifestSource(!!root, !!nested, !!root?.[channel]);
  const overlay = slot === 1 ? nested : slot === 2 ? root![channel] : undefined;
  const source = record(overlay) ? { ...root, ...overlay } : root!;
  const field = (a: unknown, b: unknown, c?: unknown) => String(manifestField(a, b, c) ?? '').trim();
  const version = field(source.version, root!.version);
  const rawUrl = field(source.packageUrl, source.downloadUrl, source.url);
  assertManifestFields(version, rawUrl);
  const url = new URL(rawUrl, feedUrl);
  const notesUrl = field(source.releaseNotesUrl, source.notesUrl);
  return {
    version, packageUrl: url.toString(), channel,
    notes: manifestNotes(manifestField(source.notes, source.changelog, source.description, true)),
    publishedAt: field(source.publishedAt, source.releaseDate, source.date) || undefined,
    releaseNotesUrl: notesUrl ? new URL(notesUrl, feedUrl).toString() : undefined,
    sha256: field(source.sha256, source.hash) || undefined,
    packageName: field(source.packageName, basename(url.pathname)) || undefined,
    feedUrl,
  };
}

type GitResult = { ok: boolean; stdout: string };
type GitProbe = { installed(): Promise<boolean>; run(args: string[]): Promise<GitResult> };

// Only the host owns the executable and its fixed argv. The state machine
// selects which observation is needed next, including optional refresh.
export async function probeReleaseGit(refresh: boolean, probe: GitProbe) {
  let step = 0, ok = false;
  let status: GitResult = { ok: false, stdout: '' };
  let remote: string | null = null;
  let trackingBranch: string | null = null;
  for (;;) {
    step = gitStep(step, ok, refresh);
    switch (step) {
      case 1: ok = await probe.installed(); break;
      case 2: {
        const result = await probe.run(['rev-parse', '--is-inside-work-tree']);
        ok = result.ok && result.stdout === 'true';
        break;
      }
      case 3: await probe.run(['fetch', '--all', '--prune']); break;
      case 4: status = await probe.run(['status', '--porcelain=2', '--branch']); break;
      case 5: {
        const result = await probe.run(['remote', 'get-url', 'origin']);
        remote = result.ok ? result.stdout : null;
        break;
      }
      case 6: {
        const result = await probe.run(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
        trackingBranch = result.ok ? result.stdout : null;
        break;
      }
      case -1:
      case -2:
        return {
          gitInstalled: step !== -1, repoDetected: false, updateSourceReady: false,
          branch: null as string | null, remote: null as string | null,
          clean: false, ahead: 0, behind: 0, needsUpdate: false,
          message: step === -1 ? 'Git is required to update Umbra Studio.'
            : 'Update source is not configured for this Umbra Studio installation.',
        };
      case 0: {
        const facts = gitFacts(status.stdout, status.ok, remote, trackingBranch);
        return {
          gitInstalled: true, repoDetected: true, ...facts,
          message: !status.ok ? 'Git working tree status could not be verified.'
            : facts.updateSourceReady ? undefined
            : 'Update source is not fully configured. Reinstall or relink your Umbra Studio update source.',
        };
      }
      default: throw new Error('Invalid release status action.');
    }
  }
}

type StageOwner = { dev: bigint; ino: bigint; birthtimeNs: bigint };
export type StageStorage = {
  create(root: string, path: string): Promise<StageOwner>;
  write(path: string, value: string): Promise<void>;
  publish(path: string, target: string, owner: StageOwner): Promise<void>;
  discard(path: string, owner: StageOwner, names: string[]): Promise<void>;
  package: ReleaseStorage;
};

async function ownsStage(path: string, owner: StageOwner) {
  const current = await fs.lstat(path, { bigint: true });
  // Some Linux filesystems report change time in place of birth time.
  return current.isDirectory() && current.dev === owner.dev && current.ino === owner.ino &&
    (process.platform !== 'win32' || current.birthtimeNs === owner.birthtimeNs);
}

const stageStorage: StageStorage = {
  package: releaseStorage,
  async create(root, path) {
    await fs.mkdir(root, { recursive: true });
    if (!(await fs.lstat(root)).isDirectory()) throw new Error('Invalid release staging directory.');
    await fs.mkdir(path, { recursive: false, mode: 0o700 });
    return fs.lstat(path, { bigint: true });
  },
  async write(path, value) {
    const handle = await fs.open(path, 'wx');
    try {
      await handle.writeFile(value, 'utf8');
    } catch (error) {
      const owner = await handle.stat({ bigint: true }).catch(() => null);
      await handle.close().catch(() => undefined);
      const current = await fs.lstat(path, { bigint: true }).catch(() => null);
      if (owner && current && owner.dev === current.dev && owner.ino === current.ino &&
          owner.birthtimeNs === current.birthtimeNs) await fs.unlink(path).catch(() => undefined);
      throw error;
    }
    await handle.close();
  },
  async publish(path, target, owner) {
    if (!await ownsStage(path, owner)) throw new Error('Release staging directory changed during download.');
    await fs.rename(path, target);
  },
  async discard(path, owner, names) {
    if (!await ownsStage(path, owner)) return;
    // Never recursively remove unknown files added to the private directory.
    for (const name of names) await fs.unlink(join(path, name)).catch(() => undefined);
    await fs.rmdir(path);
  },
};

export const partialStagePrefix = '.partial-release-';

export async function stageReleasePackage(stageRoot: string, manifest: ReleaseManifest,
  protection: { protectedPaths: string[] }, status?: Record<string, unknown>, io: StageStorage = stageStorage) {
  const safeVersion = safeStagingVersion(manifest.version);
  const packageName = manifest.packageName || basename(new URL(manifest.packageUrl).pathname) || 'umbra-' + safeVersion + '.zip';
  assertReleaseName(packageName, true);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const stagingDir = join(stageRoot, safeVersion + '-' + stamp);
  const work = join(stageRoot, partialStagePrefix + randomUUID());
  const packagePath = join(stagingDir, packageName);
  const metadataName = 'release-manifest.json';
  const instructionsName = 'HOW_TO_APPLY.txt';
  let packageSha256 = '';
  let owner: StageOwner;
  const created: string[] = [];
  await publishReleaseStage({
    create: async () => { owner = await io.create(stageRoot, work); },
    download: async () => {
      const result = await receiveReleasePackage({
        packageName, packageUrl: manifest.packageUrl, packageBytes: 0, sha256: manifest.sha256 || '',
      }, work, null, undefined, io.package);
      created.push(packageName);
      packageSha256 = result.sha256;
    },
    instructions: async () => {
      await io.write(join(work, instructionsName), [
        'Umbra Studio portable release update staged successfully.',
        '',
        'Version: ' + manifest.version,
        'Package: ' + packagePath,
        '',
        'Protected paths that must not be replaced:',
        ...protection.protectedPaths.map(entry => '- ' + entry),
        '',
        'Recommended next step:',
        '1. Close Umbra Studio.',
        '2. Apply the staged release package over the app install, skipping protected paths.',
        '3. Reopen Umbra Studio.',
      ].join('\n'));
      created.push(instructionsName);
    },
    metadata: async () => {
      await io.write(join(work, metadataName), JSON.stringify({
        stagedAt: new Date().toISOString(), manifest, packagePath, packageSha256,
        protection, statusSnapshot: status || null,
      }, null, 2));
      created.push(metadataName);
    },
    publish: () => io.publish(work, stagingDir, owner),
    discard: () => io.discard(work, owner, created),
  });
  return {
    stagingDir, packagePath, metadataPath: join(stagingDir, metadataName),
    instructionsPath: join(stagingDir, instructionsName), packageSha256,
  };
}
