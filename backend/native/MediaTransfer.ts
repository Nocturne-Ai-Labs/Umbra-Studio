import { lstat } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { runBlood } from './BloodSession';

type SidecarOwner = { source: number; targets: number[]; release: boolean };
type SidecarBatch = { extensions: string[]; groups: SidecarOwner[] };
export type MediaPair = { source: string; target: string };
export type MediaSidecar = { source: string; targets: string[]; extension: string; release: boolean };

const windows = process.platform === 'win32';
const pathKey = (path: string) => windows ? resolve(path).toLowerCase() : resolve(path);
const stem = (name: string) => name.slice(0, -extname(name).length) || name;

// Append a suffix before normalizing. A stem can be a literal dot, and
// context-sensitive Windows casing can depend on the following character.
function addSlots(paths: string[], keys: string[], path: string) {
  const name = basename(path);
  for (const part of [stem(name), name]) {
    const candidate = join(dirname(path), part + '.txt');
    paths.push(candidate.slice(0, -4));
    keys.push(pathKey(candidate).slice(0, -4));
  }
}

// Stream the expanded plans in input, extension, then stem/name order.
// A shared stem can own thousands of destinations. Keep the five identical
// sets of ordinals compressed until the corresponding copy is attempted.
function* expand(batch: SidecarBatch, sources: string[], targets: string[]): Generator<MediaSidecar> {
  const { groups, extensions } = batch;
  for (let i = 0; i < groups.length; ) {
    const first = groups[i++];
    const second = first.source % 2 === 0 && groups[i]?.source === first.source + 1 ? groups[i++] : undefined;
    for (const extension of extensions) {
      for (const owner of second ? [first, second] : [first]) {
        yield {
          source: sources[owner.source] + extension,
          targets: owner.targets.map(slot => targets[slot] + extension),
          extension, release: owner.release,
        };
      }
    }
  }
}

export async function mediaSidecarPlan(pairs: MediaPair[], mode: 'move' | 'copy') {
  const sources: string[] = [], targets: string[] = [];
  const from: string[] = [], to: string[] = [];
  for (const pair of pairs) {
    addSlots(from, sources, pair.source);
    addSlots(to, targets, pair.target);
  }
  const batch = await runBlood<SidecarBatch>('media-transfer', {
    action: 'groups', sources, targets, moving: mode === 'move', media: pairs.map(pair => resolve(pair.target)),
  }, { lane: 'media-sidecars', timeoutMs: 120_000 });
  return expand(batch, from, to);
}

export async function mediaSidecarOwned(group: MediaSidecar) {
  const directory = dirname(group.source);
  const leaf = basename(group.source).slice(0, -group.extension.length);
  const names = await runBlood<true | string[]>('media-transfer', {
    action: 'siblings', directory: resolve(directory), leaf,
  }, { lane: 'media-sidecars' });
  if (names === true) return true;
  const key = pathKey(group.source);
  for (const name of names) {
    if ([stem(name), name].some(part => pathKey(join(directory, part + group.extension)) === key)
      && (await lstat(join(directory, name))).isFile()) return true;
  }
  return false;
}

export type ReplacementPlan = {
  extension: string; recovery: string; folder: string; quality: number; chroma: string;
  codec: 'copy' | 'png' | 'jpeg' | 'webp' | 'avif' | 'tiff'; rejection: string;
};

export function replacementKey(path: string) {
  const value = resolve(path).replace(/\\/g, '/').replace(/\/+$/, '');
  return windows ? value.toLowerCase() : value;
}

export async function mediaReplacementPlan(original: string, result: string, iso: string, nonce: string) {
  const plan = await runBlood<ReplacementPlan>('media-transfer', {
    action: 'replacement', original: basename(original), result: basename(result),
    same: replacementKey(original) === replacementKey(result), iso, nonce,
  }, { lane: 'replacement' });
  if (!/^[a-z0-9._+-]+$/i.test(plan.recovery) || plan.recovery !== basename(plan.recovery)
    || !plan.recovery.endsWith(nonce + plan.extension) || plan.folder !== iso.slice(0, 10)) {
    throw new Error('Invalid recovery name.');
  }
  return plan;
}
