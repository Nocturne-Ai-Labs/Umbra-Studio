import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { updateSourceProbe } from './UpdatePolicy';

// Historical order and source names are part of the persisted fingerprint,
// even when the bootstrap measures the copies in a detached workspace.
export const sessionAssets: readonly [string, string?][] = [
  ['setup/UmbraSetupApp.js', 'UmbraSetupApp.js'],
  ['setup/index.html'], ['setup/models.js'], ['setup/onboarding.js'],
  ['launcher/UmbraUpdateWorker.js', 'UmbraUpdateWorker.js'],
  ['updater/UmbraRelaunchWorker.js', 'UmbraRelaunchWorker.js'],
  ['updater/update-panel.html'], ['updater/update-panel.css'], ['updater/update-panel.js'], ['updater/update-panel.bundle.js'],
];

// Mutation guards intentionally have no yield between verification and
// admission. Only read-only observers can share an asynchronous result.
export function setupSourceFingerprint(sourceRoot: string): string {
  const hash = createHash('sha256');
  for (const [file] of sessionAssets) {
    hash.update(file + '\0'); hash.update(readFileSync(join(sourceRoot, file))); hash.update('\0');
  }
  return hash.digest('hex');
}

export async function fingerprintAssets(root: string, detached = false): Promise<string> {
  const hash = createHash('sha256');
  for (const [file, target] of sessionAssets) {
    hash.update(file + '\0');
    const stream = createReadStream(join(root, detached && target || file), { highWaterMark: 128 * 1024 });
    for await (const bytes of stream) hash.update(bytes);
    hash.update('\0');
  }
  return hash.digest('hex');
}

async function assetStamp(root: string): Promise<string> {
  const entries = await Promise.all(sessionAssets.map(async ([file]) => {
    const info = await stat(join(root, file), { bigint: true });
    if (!info.isFile()) throw new Error('Setup asset is not a regular file.');
    return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':');
  }));
  return entries.join('/');
}

const disk = { stamp: assetStamp, digest: fingerprintAssets, fresh: setupSourceFingerprint, now: () => performance.now() };
type Observation = { stamp: string; at: number; reopen: boolean };
const enum Decision { Ready, Join, Inspect, Reuse, Digest, Retry, Match, Mismatch }

export function createSetupSourceMonitor(root: string, expected: string, io = disk) {
  let cache: Observation | undefined;
  let active: { full: boolean; result: Promise<boolean> } | undefined;
  let generation = 0;
  let latest = false;

  function fresh(): boolean {
    // A synchronous observation supersedes a scan already in flight.
    generation++;
    active = undefined;
    cache = undefined;
    try { latest = !!expected && expected !== io.fresh(root); }
    catch { latest = true; }
    return latest;
  }

  async function scan(mine: number, full: boolean, previous?: Observation): Promise<Observation | undefined> {
    let stamp = await io.stamp(root);
    if (mine !== generation) return undefined;
    const flags = +(previous?.stamp === stamp) | (+full << 1);
    const plan = updateSourceProbe(1, flags, previous ? io.now() - previous.at : 0);
    if (plan === Decision.Reuse) return previous;
    if (plan !== Decision.Digest) return undefined;
    for (let attempt = 0; ; attempt++) {
      const at = io.now();
      const match = expected === await io.digest(root);
      if (mine !== generation) return undefined;
      const after = await io.stamp(root);
      if (mine !== generation) return undefined;
      const action = updateSourceProbe(2, +(stamp === after) | (attempt << 1) | (+match << 2), 0);
      if (action === Decision.Match || action === Decision.Mismatch) {
        return { stamp, at, reopen: action === Decision.Mismatch };
      }
      if (action !== Decision.Retry) return undefined;
      stamp = after;
    }
  }

  function poll(full = false): Promise<boolean> {
    const flags = +!!expected | (+!!active << 1) | (+full << 2) | (+!!active?.full << 3);
    const action = updateSourceProbe(0, flags, 0);
    if (action === Decision.Ready) return Promise.resolve(false);
    if (action === Decision.Join && active) return active.result;
    if (action !== Decision.Inspect) return Promise.resolve(true);
    const mine = ++generation;
    const result: Promise<boolean> = scan(mine, full, cache).catch(() => undefined).then(observation => {
      // A stronger health request or a fresh mutation check may have
      // superseded this scan. Never publish older bytes over its result.
      if (mine !== generation) return active?.result ?? latest;
      active = undefined;
      cache = observation;
      latest = observation?.reopen ?? true;
      return latest;
    });
    active = { full, result };
    return result;
  }

  return { fresh, poll };
}
