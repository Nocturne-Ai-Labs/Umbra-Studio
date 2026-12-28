import { writeUpdateJsonAtomic as writeJsonAtomic } from '../shared/updateStateFile';
import {
  releaseVersion, compareReleaseVersions, releaseAsset, cachedReleaseList, moreReleasePages,
  catalogVisibility, releaseCacheTTL, releaseCheckTimeout, releaseIdleTimeout,
  assertReleaseName, checkReleaseBytes, ReleasePhase,
} from './native/ReleasePolicy';
import { readFileSync } from 'node:fs';
import type { BigIntStats } from 'node:fs';
import * as fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import {
  createIdleUmbraUpdateState,
  normalizeUmbraVersion,
  normalizeUmbraUpdateState,
  type UmbraReleaseBuild,
  type UmbraUpdateState,
} from '../shared/appUpdate';
import {
  detectUmbraWindowsLauncherFlavor,
  type UmbraWindowsLauncherFlavor,
} from '../shared/portableLauncher';

const RELEASES_API_URL = 'https://api.github.com/repos/Nocturne-Ai-Labs/Umbra-Studio/releases?per_page=100';
type GithubAsset = {
  name?: unknown;
  browser_download_url?: unknown;
  size?: unknown;
  digest?: unknown;
};

type GithubRelease = {
  tag_name?: unknown;
  name?: unknown;
  body?: unknown;
  html_url?: unknown;
  published_at?: unknown;
  prerelease?: unknown;
  draft?: unknown;
  assets?: unknown;
};

export function readUmbraAppVersion(runtimeRoot: string, sourceRoot: string): string {
  const candidates = [
    join(resolve(sourceRoot), 'package.json'),
    join(resolve(runtimeRoot), 'package.json'),
  ];
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as Record<string, unknown>;
      const version = normalizeUmbraVersion(parsed.version);
      if (releaseVersion(version)) return version;
    } catch {
      // Try the next supported portable layout.
    }
  }
  return '0.0.0';
}

export function compareUmbraVersions(left: string, right: string): number {
  return compareReleaseVersions(left, right);
}

function normalizeDigest(value: unknown): string {
  const raw = String(value || '').trim().toLowerCase();
  return raw.startsWith('sha256:') ? raw.slice('sha256:'.length) : raw;
}

export function normalizeGithubRelease(
  value: GithubRelease,
  platform: NodeJS.Platform,
  arch: string,
  windowsLauncherFlavor: UmbraWindowsLauncherFlavor = 'bat',
): UmbraReleaseBuild | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.draft === true) return null;
  const tag = String(value.tag_name || '').trim();
  const version = normalizeUmbraVersion(tag);
  if (!releaseVersion(version)) return null;
  const assets = Array.isArray(value.assets) ? value.assets as GithubAsset[] : [];
  const asset = assets.find(entry => entry && typeof entry === 'object' && !Array.isArray(entry)
    && releaseAsset(String(entry.name || '').trim(), version, platform, arch, windowsLauncherFlavor === 'bat'));
  if (!asset) return null;
  const packageUrl = String(asset.browser_download_url || '').trim();
  if (!packageUrl.startsWith('https://github.com/')) return null;
  return {
    tag,
    version,
    name: String(value.name || tag).trim() || tag,
    channel: value.prerelease === true ? 'prerelease' : 'stable',
    publishedAt: String(value.published_at || '').trim(),
    notes: String(value.body || '').trim(),
    releaseUrl: String(value.html_url || '').trim(),
    packageName: String(asset.name).trim(),
    packageUrl,
    packageBytes: Math.max(0, Number(asset.size) || 0),
    sha256: normalizeDigest(asset.digest),
  };
}

export class AppUpdateService {
  readonly runtimeRoot: string;
  readonly currentVersion: string;
  readonly statePath: string;
  readonly windowsLauncherFlavor: UmbraWindowsLauncherFlavor;
  private releaseCache: { expiresAt: number; releases: UmbraReleaseBuild[] } | null = null;

  private loading?: Promise<UmbraReleaseBuild[]>;

  constructor(runtimeRoot: string, currentVersion: string) {
    this.runtimeRoot = resolve(runtimeRoot);
    this.currentVersion = normalizeUmbraVersion(currentVersion);
    this.statePath = join(this.runtimeRoot, 'User', 'Config', 'app-update.json');
    this.windowsLauncherFlavor = process.platform === 'win32'
      ? detectUmbraWindowsLauncherFlavor(this.runtimeRoot) || 'bat'
      : 'bat';
  }

  readState(): UmbraUpdateState {
    try {
      return normalizeUmbraUpdateState(JSON.parse(readFileSync(this.statePath, 'utf8')), this.currentVersion);
    } catch {
      return createIdleUmbraUpdateState(this.currentVersion);
    }
  }

  async writeState(state: UmbraUpdateState): Promise<UmbraUpdateState> {
    const normalized = normalizeUmbraUpdateState(state, this.currentVersion);
    await writeJsonAtomic(this.statePath, normalized);
    return normalized;
  }

  async listReleases(options: { refresh?: boolean; includePrerelease?: boolean } = {}) {
    if (cachedReleaseList(!!options.refresh, Date.now(), this.releaseCache?.expiresAt)) {
      return this.summarizeReleases(this.releaseCache!.releases, options.includePrerelease === true);
    }
    // Concurrent callers share the same complete snapshot, but still apply
    // their own channel preferences. Failed refreshes never poison the cache.
    this.loading ??= this.loadReleases().finally(() => { this.loading = undefined; });
    return this.summarizeReleases(await this.loading, options.includePrerelease === true);
  }

  private async loadReleases() {
    const releases: UmbraReleaseBuild[] = [];
    for (let page = 1; ; page++) {
      const response = await fetch(`${RELEASES_API_URL}&page=${page}`, {
        signal: AbortSignal.timeout(releaseCheckTimeout),
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Umbra-Studio/${this.currentVersion || 'unknown'}`,
          'X-GitHub-Api-Version': '2022-11-28',
          'Cache-Control': 'no-cache',
        },
      });
      if (!response.ok) {
        const detail = (await response.text().catch(() => '')).trim().slice(0, 300);
        throw new Error(detail
          ? `GitHub release check failed (${response.status}): ${detail}`
          : `GitHub release check failed (${response.status}).`);
      }
      const entries = await response.json();
      const more = moreReleasePages(page, entries);
      for (const row of entries as GithubRelease[]) {
        const entry = normalizeGithubRelease(row, process.platform, process.arch, this.windowsLauncherFlavor);
        if (entry) releases.push(entry);
      }
      if (!more) break;
    }
    releases.sort((left, right) => compareUmbraVersions(right.version, left.version));
    this.releaseCache = { expiresAt: Date.now() + releaseCacheTTL, releases };
    return releases;
  }

  private summarizeReleases(releases: UmbraReleaseBuild[], includePrerelease: boolean) {
    const visible: UmbraReleaseBuild[] = [];
    const known = releaseVersion(this.currentVersion) === 2;
    let updateCount = 0;
    let latestVersion = this.currentVersion;
    for (const entry of releases) {
      const action = catalogVisibility(includePrerelease, entry.channel === 'stable', known, entry.version, this.currentVersion);
      if (action) visible.push(entry);
      if (action === 2) {
        if (updateCount === 0) latestVersion = entry.version;
        updateCount++;
      }
    }
    return {
      currentVersion: this.currentVersion,
      platform: process.platform,
      arch: process.arch,
      updateCount,
      latestVersion,
      releases: visible,
    };
  }

  async downloadRelease(
    release: UmbraReleaseBuild,
    workspaceRoot: string,
    onProgress: (processedBytes: number, totalBytes: number) => void | Promise<void>,
  ): Promise<{ archivePath: string; sha256: string; totalBytes: number }> {
    return receiveReleasePackage(release, workspaceRoot, this.currentVersion, onProgress);
  }
}

type PackageIdentity = Pick<BigIntStats, 'dev' | 'ino' | 'size' | 'birthtimeNs'>;
type PackageFile = {
  stat(options: { bigint: true }): Promise<PackageIdentity>;
  write(bytes: Uint8Array, offset: number, length: number): Promise<{ bytesWritten: number }>;
  sync(): Promise<void>;
  close(): Promise<void>;
};

export type ReleaseStorage = {
  fetch(url: string, init: RequestInit): Promise<Response>;
  create(path: string): Promise<PackageFile>;
  inspect(path: string): Promise<PackageIdentity | null>;
  remove(path: string): Promise<void>;
};

export const releaseStorage: ReleaseStorage = {
  fetch: (url, init) => fetch(url, init),
  create: path => fs.open(path, 'wx'),
  inspect: path => fs.lstat(path, { bigint: true }).catch(() => null),
  remove: path => fs.unlink(path),
};

function samePackage(file: PackageIdentity | null, owned: PackageIdentity) {
  return file?.dev === owned.dev && file.ino === owned.ino &&
    (process.platform !== 'win32' || file.birthtimeNs === owned.birthtimeNs);
}

// Both the standalone updater and the legacy configured feed use bounded,
// incremental hashing. Never load a multi-gigabyte package back into memory.
export async function receiveReleasePackage(
  release: Pick<UmbraReleaseBuild, 'packageName' | 'packageUrl' | 'packageBytes' | 'sha256'>,
  workspaceRoot: string,
  currentVersion: string | null,
  onProgress?: (read: number, total: number) => void | Promise<void>,
  io: ReleaseStorage = releaseStorage,
) {
  const staged = currentVersion === null;
  assertReleaseName(release.packageName, staged);
  const archivePath = join(workspaceRoot, release.packageName);
  checkReleaseBytes(ReleasePhase.Asset, 0, release.packageBytes);
  const controller = new AbortController();
  const network = async <T>(operation: () => Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        const error = new Error('Release download stalled for two minutes. Retry when the connection is available.');
        controller.abort(error);
        reject(error);
      }, releaseIdleTimeout);
    });
    try { return await Promise.race([operation(), deadline]); }
    finally { clearTimeout(timer); }
  };
  const response = await network(() => io.fetch(release.packageUrl, {
    headers: {
      ...(!staged ? { Accept: 'application/octet-stream', 'User-Agent': 'Umbra-Studio/' + (currentVersion || 'unknown') } : {}),
      'Cache-Control': 'no-cache',
      'Accept-Encoding': 'identity',
    },
    redirect: 'follow',
    signal: controller.signal,
  }));
  if (!response.ok || !response.body) {
    let detail = '';
    if (staged && !response.ok) {
      detail = await network(() => response.text()).then(value => value.slice(0, 200).trim(), () => '');
    } else {
      void response.body?.cancel().catch(() => undefined);
    }
    throw new Error('Release package download failed (' + response.status + ')' + (detail ? ': ' + detail : '.'));
  }
  const reader = response.body.getReader();
  let output: PackageFile | undefined;
  let owned: PackageIdentity | undefined;
  let complete = false;
  let processed = 0;
  try {
    const declared = Number(response.headers.get('content-length') || 0);
    checkReleaseBytes(ReleasePhase.Header, release.packageBytes, declared);
    const total = release.packageBytes || declared;
    const digest = createHash('sha256');
    output = await io.create(archivePath);
    owned = await output.stat({ bigint: true });
    for (;;) {
      const chunk = await network(() => reader.read());
      if (chunk.done) break;
      const bytes = chunk.value;
      processed += bytes.byteLength;
      checkReleaseBytes(ReleasePhase.Chunk, total, processed);
      digest.update(bytes);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesWritten } = await output.write(bytes, offset, bytes.length - offset);
        if (!bytesWritten) throw new Error('Release package could not be written.');
        offset += bytesWritten;
      }
      if (onProgress) await onProgress(processed, total);
    }
    const sha256 = digest.digest('hex');
    checkReleaseBytes(ReleasePhase.Complete, total, processed, !release.sha256 || sha256 === release.sha256.toLowerCase(), staged);
    await output.sync();
    await output.close();
    output = undefined;
    const current = await io.inspect(archivePath);
    // Windows can commit modified timestamps only when a writer closes.
    // Compare identity and byte length, not mutable timestamps across close.
    if (!current || !samePackage(current, owned) || current.size !== BigInt(processed)) {
      throw new Error('Release package changed during download.');
    }
    complete = true;
    return { archivePath, sha256, totalBytes: processed };
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
    try { await output?.close(); }
    finally {
      if (!complete && owned && samePackage(await io.inspect(archivePath).catch(() => null), owned)) {
        await io.remove(archivePath).catch(() => undefined);
      }
    }
  }
}
