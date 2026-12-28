import { basename, dirname } from 'node:path';
import { setImmediate as yieldToHost } from 'node:timers/promises';
import { generationRules } from './GenerationRules';
import { discoveryMatch } from './GalleryDiscovery';
import { galleryNameCollator, stableGallerySort } from './GalleryPlan';

// Synchronous, fixed-size scratch windows. Key and field selectors project
// plain records. No WASM view survives a yield or an allocating rule.
const block = 2048, textSize = 32768, fields = 256;
let address: number | undefined, textAddress: number | undefined;
function work() {
  const rules = generationRules();
  address ??= rules.blood_alloc(block * 2 * 4, 16);
  return new Int32Array(rules.memory.buffer, address, block * 2);
}

// The query is copied once per frame. Preserve contextual ECMAScript
// lowercase, including final sigma and dotted I, before matching in Blood.
export function fallbackMatches<T>(
  query: string, rows: T[], describe: (item: T) => string | [string, string], gallery: boolean,
) {
  const rules = generationRules();
  textAddress ??= rules.blood_alloc(textSize * 6 + fields * 8, 16);
  const result = new Uint8Array(rows.length);
  let start = 0;
  while (start < rows.length) {
    const units = new Uint16Array(rules.memory.buffer, textAddress, textSize);
    const ends = new Uint32Array(rules.memory.buffer, textAddress + textSize * 2, fields * 2);
    const prefix = ends.byteOffset + ends.byteLength;
    let used = 0, count = 0;
    const copy = (value: string) => {
      for (let i = 0; i < value.length; i++) units[used++] = value.charCodeAt(i);
    };
    if (query.length <= textSize) copy(query);
    while (count < fields && start + count < rows.length) {
      const text = describe(rows[start + count]);
      const a = (typeof text === 'string' ? text : text[0]).toLowerCase();
      const b = typeof text === 'string' ? '' : text[1].toLowerCase();
      // Impossible fields consume no text space. A long repeated query
      // must not force a separate scalar search for every short name.
      const first = a.length < query.length ? '' : a;
      const second = b.length < query.length ? '' : b;
      if (query.length > textSize || used + first.length + second.length > textSize) {
        if (!count) {
          // Extremely long paths retain the original scalar implementation.
          // It may grow memory, so discard both views before continuing.
          const raw = typeof text === 'string' ? text : text[0];
          result[start++] = +((first.length >= query.length && discoveryMatch(query, raw, gallery))
            || (typeof text !== 'string' && second.length >= query.length && discoveryMatch(query, text[1], gallery)));
        }
        break;
      }
      copy(first);
      ends[2 * count] = used;
      copy(second);
      ends[2 * count + 1] = used;
      count++;
    }
    if (!count) continue;
    if (rules.galleryFallbackMatch(units.byteOffset, used, query.length, +gallery,
      ends.byteOffset, count * 2, prefix, query.length) !== count) throw new Error('Invalid Gallery text frame.');
    result.set(ends.subarray(0, count), start);
    start += count;
  }
  return result;
}

function partition<T>(
  rows: T[], start: number, pivot: string, key: (item: T) => string, left: T[], equal: T[], right: T[],
) {
  const size = Math.min(block, rows.length - start);
  const data = work();
  const compare = galleryNameCollator.compare;
  for (let i = 0; i < size; i++) {
    data[i] = Math.sign(compare(key(rows[start + i]), pivot));
  }
  const counts = generationRules().galleryFallbackPartition(data.byteOffset, size * 2);
  const low = size + (counts & 65535), high = low + (counts >>> 16);
  for (let i = size; i < low; i++) left.push(rows[start + data[i]]);
  for (let i = low; i < high; i++) equal.push(rows[start + data[i]]);
  for (let i = high; i < size * 2; i++) right.push(rows[start + data[i]]);
  return size;
}

type Run<T> = { rows: T[]; take: number; depth: number; ordered?: boolean };

// Produce the exact stable ICU order lazily. A capped discovery traversal
// may stop after the first 128 children. Unvisited branches need no leaf
// sort. The depth guard falls back to the existing yielding stable merge.
export async function* fallbackOrder<T>(
  rows: T[], key: (item: T) => string, limit: number, signal?: AbortSignal, expired?: () => boolean,
) {
  signal?.throwIfAborted();
  const { galleryFallbackWindow: plan } = generationRules();
  const compare = galleryNameCollator.compare;
  const byKey = (a: T, b: T) => compare(key(a), key(b));
  const runs: Run<T>[] = [{ rows, take: plan(0, rows.length, limit, 0), depth: 0 }];
  let output: T[] = [], workDone = 0;
  while (runs.length) {
    signal?.throwIfAborted();
    if (expired?.()) return;
    const { rows: input, take, depth, ordered } = runs.pop()!;
    const action = plan(1, input.length, take, depth);
    if (!action) continue;
    if (!ordered && action === 3) {
      // Directory enumerators often already supply locale order. Only the
      // initial run needs this linear check. Stop on the first inversion.
      if (depth === 0) {
        let at = 1;
        while (at < input.length && byKey(input[at - 1], input[at]) <= 0) {
          at++;
          if (++workDone >= block) {
            await yieldToHost();
            signal?.throwIfAborted();
            if (expired?.()) return;
            workDone = 0;
          }
        }
        if (at === input.length) {
          runs.push({ rows: input, take, depth, ordered: true });
          continue;
        }
      }
      const sample = [1, 3, 5, 7, 9].map(i => key(input[Math.floor(input.length * i / 10)]));
      const pivot = sample.sort(compare)[2];
      const left: T[] = [], equal: T[] = [], right: T[] = [];
      for (let start = 0; start < input.length; start += block) {
        workDone += partition(input, start, pivot, key, left, equal, right);
        if (workDone >= block) {
          await yieldToHost();
          signal?.throwIfAborted();
          if (expired?.()) return;
          workDone = 0;
        }
      }
      const last = plan(2, take, left.length, equal.length);
      if (last === 3) runs.push({ rows: right, take: take - left.length - equal.length, depth: depth + 1 });
      if (last >= 2) runs.push({ rows: equal, take: take - left.length, depth, ordered: true });
      runs.push({ rows: left, take, depth: depth + 1 });
      continue;
    }
    const sorted = ordered ? input : action === 1 ? input.slice().sort(byKey) : await stableGallerySort(input, byKey, signal);
    if (!ordered) workDone += input.length * 4;
    for (let i = 0; i < take && i < sorted.length; i++) {
      output.push(sorted[i]);
      if (output.length === 128) {
        yield output;
        output = [];
        signal?.throwIfAborted();
        if (expired?.()) return;
        workDone += 128;
      }
      if (workDone >= block) {
        await yieldToHost();
        signal?.throwIfAborted();
        if (expired?.()) return;
        workDone = 0;
      }
    }
  }
  if (output.length) yield output;
}

export async function rankedFallback<T>(rows: T[], key: (item: T) => string, limit: number, signal?: AbortSignal) {
  const result: T[] = [];
  for await (const page of fallbackOrder(rows, key, limit, signal)) result.push(...page);
  signal?.throwIfAborted();
  return result;
}

type Album = { name: string; path: string };
const parent = (path: string) => dirname(path).replace(/\\/g, '/');

function uniqueAlbums(folders: Album[], visible: string[]) {
  // Existing route limits are 600 folders and 800 tag hits.
  const length = folders.length + visible.length;
  if (length > block) throw new RangeError('Oversize editor album page');
  const names = visible.map(parent);
  const ids = new Map<string, number>();
  const data = work();
  for (let i = 0; i < length; i++) {
    const path = i < folders.length ? folders[i].path : names[i - folders.length];
    let id = ids.get(path);
    if (id === undefined) { id = ids.size; ids.set(path, id); }
    data[i] = id;
  }
  const count = generationRules().galleryFallbackAlbums(data.byteOffset, 2 * length, folders.length);
  const albums: Album[] = [];
  for (let i = 0; i < count; i++) {
    const index = data[i];
    if (index < folders.length) albums.push(folders[index]);
    else {
      const path = names[index - folders.length];
      albums.push({ name: basename(path), path });
    }
  }
  return albums;
}

export async function editorSearchPage(
  folders: Album[], visible: string[], limit: number, tagsFor: (paths: string[]) => Promise<string[][]>, signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const albums = await rankedFallback(uniqueAlbums(folders, visible), item => item.path, limit, signal);
  const page = await rankedFallback(visible, path => path, limit, signal);
  signal?.throwIfAborted();
  const tags = await tagsFor(page);
  signal?.throwIfAborted();
  return {
    albums: albums.map(({ path, name }) => ({ path, name, match: 'album' as const })),
    images: page.map((path, index) => ({
      path, name: basename(path), albumPath: parent(path), tags: tags[index], match: 'tag' as const,
    })),
  };
}
