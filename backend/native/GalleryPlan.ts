import { lstat, realpath, rmdir } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { GalleryInventory, ScannedGalleryMedia } from '../../gallery/NativeGalleryScan';
import { runBlood, runBloodInventory } from './BloodSession';

type Entry = GalleryInventory['entries'][number];
type Summary = { signature: string; firstMedia: ScannedGalleryMedia | null; totalMediaCount: number };

export const galleryNameCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// ICU controls the actual user-visible order. Preserve the original order of
// equal names in summaries and the existing media-first merge tie in lists.
// Limit uninterrupted ICU work on wide listings. A stable merge must take
// the left run first when even the secondary locale comparison ties.
async function sortedInventory(input: Entry[], list: boolean, signal?: AbortSignal) {
  const compare = (a: Entry, b: Entry) => galleryNameCollator.compare(a.name, b.name)
    || a.name.localeCompare(b.name) || (list ? Number(a.kind === 'folder') - Number(b.kind === 'folder') : 0);
  return stableGallerySort(input, compare, signal);
}

export async function stableGallerySort<T>(input: T[], compare: (a: T, b: T) => number, signal?: AbortSignal) {
  const run = 2048;
  signal?.throwIfAborted();
  if (input.length <= run) return input.slice().sort(compare);
  const pause = async () => {
    await new Promise<void>(done => setImmediate(done));
    signal?.throwIfAborted();
  };
  let source = new Array<T>(input.length);
  let merged = new Array<T>(input.length);
  for (let start = 0; start < input.length; start += run) {
    const chunk = input.slice(start, start + run).sort(compare);
    for (let i = 0; i < chunk.length; i++) source[start + i] = chunk[i];
    await pause();
  }
  for (let width = run; width < source.length; width *= 2) {
    for (let start = 0; start < source.length; start += 2 * width) {
      const middle = Math.min(start + width, source.length);
      const end = Math.min(middle + width, source.length);
      let left = start;
      let right = middle;
      for (let i = start; i < end; i++) {
        merged[i] = right === end || (left < middle && compare(source[left], source[right]) <= 0)
          ? source[left++] : source[right++];
        if ((i + 1) % 8192 === 0) await pause();
      }
    }
    [source, merged] = [merged, source];
  }
  return source;
}

export async function planGalleryInventory(input: Entry[], lane: 'list' | 'summary' | 'warm', signal?: AbortSignal) {
  const entries = await sortedInventory(input, lane === 'list', signal);
  signal?.throwIfAborted();
  const plan = await runBloodInventory<Summary>('gallery-plan', { action: 'summary', entries }, { lane }, signal);
  signal?.throwIfAborted();
  return { ...plan, entries };
}

export function galleryWatchIdentity(directory: string) {
  return runBlood<string>('gallery-plan', { action: 'identity', directory }, { lane: 'watch' });
}

function childPath(root: string, path: string) {
  const child = resolve(root, path);
  const rel = relative(root, child);
  if (isAbsolute(path) || !rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new Error('Invalid Gallery cleanup path.');
  }
  return child;
}

// Only the root may be an explicitly authorized alias. Keep the original
// spelling for the client and the exact physical path for nonrecursive rmdir.
export async function planEmptyGalleryFolders(root: string) {
  const directory = await realpath(root);
  const names = await runBlood<string[]>('gallery-plan', { action: 'empty', directory },
    { lane: 'cleanup', timeoutMs: 120_000 });
  const folders = names.map(name => childPath(root, name))
    .sort((a, b) => b.length - a.length || b.replaceAll('\\', '/').localeCompare(a.replaceAll('\\', '/')));
  const planned = new Set(folders);
  return {
    folders,
    async remove(folder: string) {
      if (!planned.delete(folder)) throw new Error('Folder is not in the Gallery cleanup plan.');
      const target = childPath(directory, relative(root, folder));
      if (relative(target, await realpath(folder)) || !(await lstat(target)).isDirectory()) {
        throw new Error('Gallery folder changed after scanning.');
      }
      // New content or a failed child removal makes this operation fail safely.
      await rmdir(target);
    },
  };
}
