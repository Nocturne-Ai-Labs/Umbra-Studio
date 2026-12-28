import { newRulesInstance } from '../../launcher/EmbeddedRules';
import { requireUpdateRules } from '../../launcher/UpdateRulesMacro' with { type: 'macro' };
import { normalizeUmbraVersion } from '../../shared/appUpdate';

type Preparation = {
  updateRunStep(done: number, facts: number): number;
  updateFeed(mode: number, facts: number, comparison: number): number;
  updateInstallStep(done: number, facts: number): number;
  updateControllerState(mode: number, facts: number, comparison: number): number;
};

type ReleaseRules = Preparation & {
  updatePanelRoute(pointer: number, length: number, method: number, flags: number): number;
  updateChooseRelease(pointer: number, length: number, split: number, preview: number): number;
  updateStageIndex(pointer: number, length: number, previous: number): number;
  memory: WebAssembly.Memory;
  blood_alloc(bytes: number, alignment: number): number;
  releaseVersion(pointer: number, length: number): number;
  releaseCompare(pointer: number, length: number, split: number, feed: number): number;
  releaseAsset(pointer: number, length: number, split: number, flavor: number): number;
  releaseCatalog(kind: number, a: number, b: number, c: number, x: number, y: number): number;
  releaseManifest(kind: number, a: number, b: number, c: number): number;
  releasePackage(pointer: number, length: number, kind: number): number;
  releaseStream(phase: number, total: number, bytes: number, matches: number): number;
  releaseGitStep(done: number, ok: number, refresh: number): number;
  releaseGitLine(pointer: number, length: number, result: number, slots: number): number;
  releaseGitStatus(ok: number, clean: number, remote: number, tracking: number, behind: number): number;
  releaseStage(done: number, failed: number): number;
};

// The detached Setup bundle remains usable while the old installation is
// being moved. Never load policy from the candidate release or mutable cwd.
const api = newRulesInstance<ReleaseRules>(requireUpdateRules());
for (const key of ['releaseVersion', 'releaseCompare', 'releaseAsset', 'releaseCatalog', 'releaseManifest',
  'releasePackage', 'releaseStream', 'releaseGitStep', 'releaseGitLine', 'releaseGitStatus', 'releaseStage',
  'updateRunStep', 'updateFeed', 'updateStageIndex', 'updatePanelRoute', 'updateChooseRelease',
  'updateInstallStep', 'updateControllerState'] as const) {
  if (typeof api[key] !== 'function') throw new Error('Missing release rules. Rebuild the Blood runtime before packaging.');
}

const output = api.blood_alloc(32, 8);
let capacity = 0, address = 0;
function reserve(length: number) {
  if (!address || length > capacity) {
    capacity = Math.max(1024, capacity * 2, length);
    address = api.blood_alloc(capacity * 2, 8);
  }
  return address;
}

function text(value: string) {
  const pointer = reserve(value.length);
  const units = new Uint16Array(api.memory.buffer, pointer, value.length);
  for (let i = 0; i < units.length; i++) units[i] = value.charCodeAt(i);
  return units;
}

export const preparation: Preparation = api;

export function latestStageIndex(times: number[], previous: number) {
  const pointer = reserve(times.length * 4);
  new Float64Array(api.memory.buffer, pointer, times.length).set(times);
  return api.updateStageIndex(pointer, times.length, previous);
}

export const enum PanelRoute { Missing = -2, Denied, Other, Health, Releases, State, Update, Relaunch, RelaunchState, Close }

export function updatePanelRoute(url: URL, method: string, authorized: boolean) {
  // A prefix longer than any route can only be unknown. Do not allocate
  // memory in proportion to an untrusted path or pass the session token.
  const units = text(url.pathname.slice(0, 64));
  const flags = +authorized | (+(url.searchParams.get('refresh') === 'true') << 1)
    | (+(url.searchParams.get('channel') === 'prerelease') << 2);
  const action = api.updatePanelRoute(units.byteOffset, units.length, method === 'GET' ? 1 : method === 'POST' ? 2 : 0, flags);
  return {
    route: (action < 0 ? action : action & 255) as PanelRoute,
    refresh: action > 0 && !!(action & 256), includePrerelease: action > 0 && !!(action & 512),
  };
}

// Marshal a single ordered catalog, not release notes, URLs or packages.
// Reject oversized unrelated queries before growing shared linear memory.
export function chooseRelease<T extends { tag: string; version: string; channel: string }>(
  rows: readonly T[], requested: string, includePrerelease: boolean,
) {
  const tag = requested.trim();
  let max = 0, size = tag.length;
  for (const row of rows) {
    max = Math.max(max, row.tag.length, row.version.length + 1);
    size += 5 + row.tag.length + row.version.length;
  }
  if (!tag || tag.length > max) return undefined;
  const pointer = reserve(size);
  const units = new Uint16Array(api.memory.buffer, pointer, size);
  let at = 0;
  const write = (value: string) => {
    for (let i = 0; i < value.length; i++) units[at++] = value.charCodeAt(i);
  };
  write(tag);
  for (const row of rows) {
    units[at++] = row.tag.length;
    units[at++] = row.tag.length >>> 16;
    units[at++] = row.version.length;
    units[at++] = row.version.length >>> 16;
    units[at++] = +(row.channel === 'prerelease');
    write(row.tag);
    write(row.version);
  }
  const index = api.updateChooseRelease(pointer, at, tag.length, +includePrerelease);
  return index < 0 ? undefined : rows[index];
}

export function releaseVersion(value: string) {
  return api.releaseVersion(text(value).byteOffset, value.length);
}

export function compareReleaseVersions(left: string, right: string, feed = false) {
  const a = normalizeUmbraVersion(left);
  const b = normalizeUmbraVersion(right);
  const units = text(a + b);
  return api.releaseCompare(units.byteOffset, units.length, a.length, +feed);
}

export function releaseAsset(name: string, version: string, platform: NodeJS.Platform, arch: string, bat: boolean) {
  const flavor = arch !== 'x64' ? 0 : platform === 'win32' ? bat ? 1 : 2 : platform === 'linux' ? 3 : 0;
  const units = text(name + version);
  return !!api.releaseAsset(units.byteOffset, units.length, name.length, flavor);
}

export const releaseCacheTTL = api.releaseCatalog(3, 0, 0, 0, 0, 0);
export const releaseCheckTimeout = api.releaseCatalog(4, 0, 0, 0, 0, 0);
export const releaseIdleTimeout = api.releaseCatalog(5, 0, 0, 0, 0, 0);

export function cachedReleaseList(refresh: boolean, now: number, expires?: number) {
  return !!api.releaseCatalog(0, +refresh, +(expires !== undefined), 0, now, expires ?? 0);
}

export function moreReleasePages(page: number, entries: unknown) {
  const valid = Array.isArray(entries);
  const status = api.releaseCatalog(1, page, +valid, 0, valid ? entries.length : 0, 0);
  if (status === -1) throw new Error('Invalid GitHub release list. Please try checking for updates again.');
  if (status === -2) throw new Error('GitHub release history exceeded the supported page count. No incomplete list was cached.');
  return status === 1;
}

export function catalogVisibility(includePrerelease: boolean, stable: boolean, known: boolean, version: string, current: string) {
  return api.releaseCatalog(2, +includePrerelease, +stable, +known, releaseVersion(version), compareReleaseVersions(version, current));
}

export function manifestSource(valid: boolean, nested: boolean, direct: boolean) {
  const index = api.releaseManifest(0, +valid, +nested, +direct);
  if (index < 0) throw new Error('Release feed did not return a valid JSON object.');
  return index;
}

export function manifestField(a: unknown, b: unknown, c?: unknown, notes = false) {
  const mask = (value: unknown) => value ? 3 : value == null ? 0 : 2;
  const slot = api.releaseManifest(notes ? 2 : 1, mask(a), mask(b), mask(c));
  return [undefined, a, b, c][slot];
}

export function assertManifestFields(version: string, url: string) {
  const status = api.releaseManifest(3, +!!version, +!!url, 0);
  if (status === -2) throw new Error('Release manifest is missing a version.');
  if (status === -3) throw new Error('Release manifest is missing a package URL.');
}

export function manifestNotes(value: unknown) {
  switch (api.releaseManifest(4, +(typeof value === 'string'), +Array.isArray(value), 0)) {
    case 1: return (value as string).trim() || undefined;
    case 2: return (value as unknown[]).map(item => String(item || '').trim()).filter(Boolean).join('\n') || undefined;
    default: return undefined;
  }
}

export function safeStagingVersion(version: string) {
  const units = text(version);
  const length = api.releasePackage(units.byteOffset, units.length, 2);
  return Buffer.from(units.buffer, units.byteOffset, length * 2).toString('utf16le');
}

export function assertReleaseName(name: string, stage = false) {
  if (typeof name !== 'string' || !api.releasePackage(text(name).byteOffset, name.length, +stage)) {
    throw new Error('Invalid release package filename.');
  }
}

const downloadErrors = ['', 'Invalid release package size.', 'Release package size does not match the published asset.',
  'Release package exceeds its expected size.', 'Downloaded release package is empty or incomplete.',
  'Downloaded release package failed SHA-256 verification.'];
export const enum ReleasePhase { Asset, Header, Chunk, Complete }
export function checkReleaseBytes(phase: ReleasePhase, total: number, bytes: number, matches = true, staged = false) {
  const code = api.releaseStream(phase, total, typeof bytes === 'number' ? bytes : NaN, +matches);
  if (code === 5 && staged) throw new Error('Downloaded package failed SHA-256 verification.');
  if (code) throw new Error(downloadErrors[code]);
}

export function gitStep(done: number, ok: boolean, refresh: boolean) {
  return api.releaseGitStep(done, +ok, +refresh);
}

export function gitFacts(stdout: string, ok: boolean, remote: string | null, trackingBranch: string | null) {
  const value = text(stdout);
  const clean = api.releaseGitLine(value.byteOffset, value.length, output, 4);
  const [start, end, ahead, behind] = new Float64Array(api.memory.buffer, output, 4);
  const bits = api.releaseGitStatus(+ok, clean, +!!remote, +!!trackingBranch, behind);
  return {
    branch: stdout.slice(start, end) || null, remote, trackingBranch, ahead, behind,
    clean: !!(bits & 1), updateSourceReady: !!(bits & 2), needsUpdate: !!(bits & 4),
  };
}

export async function publishReleaseStage(actions: {
  create(): Promise<void>; download(): Promise<void>; instructions(): Promise<void>;
  metadata(): Promise<void>; publish(): Promise<void>; discard(): Promise<void>;
}) {
  let step = 0;
  for (;;) {
    step = api.releaseStage(step, 0);
    if (step === 6) return;
    try {
      switch (step) {
        case 1: await actions.create(); break;
        case 2: await actions.download(); break;
        case 3: await actions.instructions(); break;
        case 4: await actions.metadata(); break;
        case 5: await actions.publish(); break;
        default: throw new Error('Invalid release staging action.');
      }
    } catch (error) {
      if (api.releaseStage(step, 1) === 7) await actions.discard().catch(() => undefined);
      throw error;
    }
  }
}
