import { join } from 'node:path';
import { partialStagePrefix, type ReleaseManifest } from './ReleaseUpdate';
import { compareReleaseVersions, latestStageIndex, preparation } from './native/ReleasePolicy';

type Source = { updaterMode: string; releaseChannel: string; releaseFeedUrl: string };
type Status = Source & Record<string, unknown>;
type Snapshot = { status: Status; manifest?: ReleaseManifest };
type Staging = { stagingPath: string; stagedAt: string };
type StageResult = {
  stagingDir: string; packagePath: string; metadataPath: string; instructionsPath: string; packageSha256: string;
};
type PullResult = { ok: boolean; stdout: string; stderr: string };
type Feed = { ok: true; manifest: ReleaseManifest } | { ok: false; error: string; feedUrl: string };

// Keep probes bounded. Selection is stable across windows including ties,
// and private, incomplete staging directories cannot outrank a release.
export async function latestReleaseStage(
  root: string, entries: { name: string; isDirectory(): boolean }[], modified: (path: string) => Promise<number>,
): Promise<Staging | null> {
  let best = NaN, path = '';
  for (let offset = 0; offset < entries.length; offset += 16) {
    const paths = entries.slice(offset, offset + 16)
      .filter(entry => entry.isDirectory() && !entry.name.startsWith(partialStagePrefix))
      .map(entry => join(root, entry.name));
    if (!paths.length) continue;
    const times = await Promise.all(paths.map(p => modified(p)));
    const index = latestStageIndex(times, best);
    if (index >= 0) { path = paths[index]; best = times[index]; }
  }
  return path ? { stagingPath: path, stagedAt: new Date(best).toISOString() } : null;
}

// Keep the normalized manifest paired with its public projection. Rebuilding
// it from loosely typed status fields risks staging different metadata.
export function releaseSnapshot(
  protection: Status, currentVersion: string, result: Feed, latest: Staging | null, gitInstalled: boolean,
): Snapshot {
  const manifest = result.ok ? result.manifest : undefined;
  const flags = preparation.updateFeed(1, +!!manifest,
    manifest ? compareReleaseVersions(currentVersion, manifest.version, true) : 0);
  const needsUpdate = !!(flags & 2);
  const status = {
    ...protection, releaseUpdaterImplemented: true, gitInstalled, repoDetected: false,
    updateSourceReady: !!(flags & 1), branch: null, remote: null, trackingBranch: null,
    clean: true, ahead: 0, behind: +needsUpdate, needsUpdate, currentVersion,
  };
  if (result.ok === false) return { status: {
    ...status, latestVersion: currentVersion, releaseFeedResolvedUrl: result.feedUrl, message: result.error, ...latest,
  } };
  const release = result.manifest;
  return { manifest: release, status: {
    ...status, latestVersion: release.version, packageUrl: release.packageUrl, packageName: release.packageName,
    sha256: release.sha256, publishedAt: release.publishedAt, releaseNotesUrl: release.releaseNotesUrl,
    releaseNotes: release.notes, releaseFeedResolvedUrl: release.feedUrl,
    message: needsUpdate ? 'A new portable release is ready to download and stage.' : 'Umbra Studio is up to date on this release channel.',
    ...latest,
  } };
}

type RunHost = {
  json(data: unknown, status?: number): Response;
  source(): Source;
  snapshot(refresh: boolean): Promise<Snapshot>;
  backup(status: Status): Promise<string>;
  stage(manifest: ReleaseManifest, status: Status): Promise<StageResult>;
  pull(): Promise<PullResult>;
};

function sameSource(before: Source, now: Source) {
  const bits = +(before.updaterMode === 'release') | (+(now.updaterMode === 'release') << 1)
    | (+(before.releaseChannel === now.releaseChannel) << 2) | (+(before.releaseFeedUrl === now.releaseFeedUrl) << 3);
  return !!preparation.updateFeed(0, bits, 0);
}

const enum Run { Check = 1, Backup, Verify, Stage, Pull, RefreshRelease, RefreshSource, Staged, Pulled, Failed, Current }

export function createAppUpdateRunner(host: RunHost) {
  let busy = false;
  return async function run(remote: boolean) {
    const reject = (status: number, error: unknown, snapshot?: Status) =>
      host.json({ success: false, error, ...(snapshot ? { status: snapshot } : {}) }, status);
    let step = preparation.updateRunStep(0, +remote | (+busy << 1));
    if (step === -1) return reject(403, 'Umbra updates are only available from the host PC.');
    if (step === -2) return reject(409, 'Another Umbra Studio update is already running.');
    // Reserve synchronously before the first probe. Never queue a duplicate
    // run against observations from a previous request.
    busy = true;
    try {
      let status!: Status, manifest: ReleaseManifest | undefined, backupPath!: string;
      let staged!: StageResult, pull!: PullResult, next!: Status;
      for (;;) {
        let flags = 0;
        switch (step) {
          case Run.Check:
            ({ status, manifest } = await host.snapshot(true));
            flags = +(status.updaterMode === 'release') | (+!!status.updateSourceReady << 1)
              | (+!!status.packageUrl << 2) | (+!!status.latestVersion << 3) | (+!!status.needsUpdate << 4)
              | (+!!status.gitInstalled << 5) | (+!!status.repoDetected << 6)
              | (+!!status.trackingBranch << 7) | (+!!status.clean << 8);
            if (manifest) {
              flags |= (+(manifest.version === status.latestVersion) << 9)
                | (+(manifest.packageUrl === status.packageUrl) << 10)
                | (+(manifest.channel === status.releaseChannel) << 11)
                | (+(manifest.feedUrl === status.releaseFeedResolvedUrl) << 12)
                | (+(manifest.sha256 === status.sha256) << 13);
            }
            break;
          case Run.Backup:
            backupPath = await host.backup(status);
            flags = +(status.updaterMode === 'release') | (+sameSource(status, host.source()) << 1);
            break;
          case Run.Verify: {
            const current = (await host.snapshot(false)).status;
            flags = +sameSource(status, host.source()) | (+sameSource(status, current) << 1)
              | (+!!current.gitInstalled << 2) | (+!!current.repoDetected << 3)
              | (+(current.branch === status.branch) << 4) | (+(current.remote === status.remote) << 5)
              | (+(current.trackingBranch === status.trackingBranch) << 6) | (+!!current.clean << 7);
            status = current;
            break;
          }
          case Run.Stage:
            staged = await host.stage(manifest!, status);
            break;
          case Run.Pull:
            pull = await host.pull();
            break;
          case Run.RefreshRelease:
          case Run.RefreshSource:
            next = (await host.snapshot(step === Run.RefreshRelease)).status;
            flags = +!!pull?.ok;
            break;
          case Run.Staged:
            return host.json({
              success: true,
              output: 'Downloaded Umbra Studio ' + manifest!.version + ' to a protected staging folder. Review the staged package and apply it without replacing User/ or Tools/.',
              backupPath, stagingPath: staged.stagingDir, packagePath: staged.packagePath, manifestPath: staged.metadataPath,
              instructionsPath: staged.instructionsPath, packageSha256: staged.packageSha256, status: next,
            });
          case Run.Pulled:
            return host.json({ success: true, output: pull.stdout, backupPath, status: next });
          case Run.Failed:
            return host.json({ success: false, error: pull.stderr || 'git pull failed', output: pull.stdout, backupPath, status: next }, 500);
          case Run.Current:
            return host.json({ success: true, output: 'Umbra Studio is already on the latest release channel version.', status });
          case -3: return reject(400, status.message || 'Release update feed is not configured or not ready.', status);
          case -4: return reject(400, 'Git is required to update Umbra Studio.');
          case -5: return reject(400, 'Update source is not configured for this Umbra Studio installation.');
          case -6: return reject(400, 'Update source is not fully configured. Reinstall or relink your Umbra Studio update source.', status);
          case -7: return reject(409, 'Working tree has uncommitted changes. Commit or stash changes before updating.', status);
          case -8: return reject(409, 'The update source changed during preparation. Check for updates again.', status);
          default: throw new Error('Invalid release preparation step.');
        }
        step = preparation.updateRunStep(step, flags);
      }
    } catch (error: any) {
      return reject(500, error?.message || 'Failed to update Umbra Studio');
    } finally {
      busy = false;
    }
  };
}
