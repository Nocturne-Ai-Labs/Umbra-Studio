import { normalizeGalleryPath } from './GalleryHandlers';
import { generationRules } from './GenerationRules';

// Only process-local ordinals and numeric state cross the synchronous
// boundary. The caller owns paths, watch handles and subscriptions.
let pointer = 0, capacity = 0;
function watchRows(size: number) {
  const api = generationRules();
  if (!capacity || size > capacity) {
    capacity = Math.max(512, capacity * 2, size);
    pointer = api.blood_alloc(capacity * 8, 8);
  }
  return new Float64Array(api.memory.buffer, pointer, size);
}

type Revision = { revision: number };
export function galleryChangedPaths(paths: string[], entries: ReadonlyMap<string, Revision>, revision: number, since: number) {
  const rows = watchRows(paths.length);
  for (let i = 0; i < paths.length; i++) rows[i] = entries.get(paths[i])?.revision ?? 0;
  const count = generationRules().galleryWatchRows(pointer, rows.length, 0, revision, since);
  const result: string[] = [];
  for (let i = 0; i < count; i++) result.push(paths[rows[i]]);
  return result;
}

type Lease = { subscribers?: number; touchedAt: number };
export function galleryRetireKeys(entries: ReadonlyMap<string, Lease>, cutoff: number, capacity?: number) {
  const rows = watchRows(entries.size * 2);
  let next = 0;
  for (const entry of entries.values()) {
    rows[next++] = entry.touchedAt;
    rows[next++] = entry.subscribers ?? 0;
  }
  const count = generationRules().galleryWatchRows(pointer, rows.length,
    capacity === undefined ? 1 : 2, capacity ?? 0, cutoff);
  const paths: string[] = [];
  if (count) {
    next = 0;
    for (const path of entries.keys()) {
      if (rows[paths.length] === next++) paths.push(path);
      if (paths.length === count) break;
    }
  }
  return paths;
}

const signals = { identity: 0, rename: 1, publish: 2, scan: 3, listen: 4 };
export function galleryWatchSignal(event: keyof typeof signals, live: boolean, flag: boolean, extra = false, now = 0, retry = 0) {
  return generationRules().galleryWatchSignal(signals[event], +live, +flag, +extra, now, retry);
}

const policies = { wait: 0, acquire: 1, retry: 2, cutoff: 3, debounce: 4, timeout: 5, sampleOption: 6, sampleCutoff: 7 };
export function galleryWatchPolicy(action: keyof typeof policies, value: number, limit?: number) {
  return generationRules().galleryWatchPolicy(policies[action], value, limit ?? NaN);
}

export function galleryTreeRequest(params: URLSearchParams) {
  const flags = generationRules().galleryTreeRequest(0, 0,
    +(params.get('force')?.trim() === '1'), +(params.get('shallow') === '1'));
  return { force: !!(flags & 1), invalidateSummary: !!(flags & 2), warm: !!(flags & 4) };
}

export function galleryWatchRequest(paths: string[], resolve: (value: string) => string) {
  const rules = generationRules();
  let status = rules.galleryTreeRequest(1, paths.length, 0, 0);
  if (status === 200 && paths.some(path => !path.trim())) status = rules.galleryTreeRequest(1, paths.length, 1, 0);
  if (status !== 200) return { error: 'Watch between 1 and 64 folder paths', status };
  const aliases = new Map<string, string[]>();
  for (const path of paths) {
    const resolved = resolve(path);
    if (!resolved) return { error: 'Invalid folder path', status: 400 };
    const key = normalizeGalleryPath(resolved);
    const prior = aliases.get(key);
    if (prior) prior.push(path);
    else aliases.set(key, [path]);
  }
  return {
    keys: [...aliases.keys()],
    expand: (changed: string[]) => changed.flatMap(path => aliases.get(path) || []),
  };
}

export const galleryWaitError = (aborted: boolean) => generationRules().galleryTreeRequest(2, 0, +aborted, 0);

const stages = { codec: 0, response: 1, render: 2, retry: 3 };
export function galleryPreviewRoute(stage: keyof typeof stages, first: boolean, second: boolean, third = false) {
  return generationRules().galleryPreviewRoute(stages[stage], +first, +second, +third);
}

// A source may change and then change back before the retry's stat. Release
// this revision before retrying, otherwise the retry can await itself.
// Never let an older finally remove the new owner's in-flight entry.
export async function galleryPreviewBuild<T>(pending: Map<string, Promise<T>>, key: string, cached: T | null,
  render: () => Promise<T>, latest: () => Promise<string | null>, expected: string, retry?: () => Promise<T>) {
  const existing = pending.get(key);
  const action = galleryPreviewRoute('render', !!cached, !!existing);
  if (action === 1) return cached!;
  if (action === 2) return existing!;
  function release() { if (pending.get(key) === work) pending.delete(key); }
  const work: Promise<T> = render().catch(async error => {
    const current = retry ? await latest() : null;
    if (galleryPreviewRoute('retry', !retry, current !== null, current === expected) && retry) {
      release();
      return retry();
    }
    throw error;
  }).finally(release);
  pending.set(key, work);
  return work;
}

// Scratch is private to each synchronous batch. Release views before
// yielding, since another worker request may grow or reuse WASM memory.
const linkRows = 256, linkBytes = 131072, linkOutput = linkBytes * 6 + linkRows * 96;
let linkPointer = 0;
type LinkSource = { path: string; revision: string };
function linkBatch<T extends LinkSource, U>(rows: T[], output: U[],
  project: (row: T, url: string, thumbnail: string) => U) {
  const api = generationRules();
  linkPointer ||= api.blood_alloc(linkRows * 8 + linkBytes + linkOutput, 8);
  if (!linkPointer) throw new Error('Unable to allocate Gallery link buffer');
  const memory = api.memory.buffer;
  const slots = new Uint32Array(memory, linkPointer, linkRows * 2);
  const input = Buffer.from(memory, linkPointer + linkRows * 8, linkBytes);
  const start = output.length;
  let used = 0, words = 0;
  for (let i = start; i < Math.min(rows.length, start + linkRows); i++) {
    const { path, revision } = rows[i];
    if (used + Buffer.byteLength(path) + Buffer.byteLength(revision) > linkBytes) break;
    if (!path.isWellFormed() || !revision.isWellFormed()) throw new URIError('URI malformed');
    used += input.write(path, used);
    slots[words++] = used;
    used += input.write(revision, used);
    slots[words++] = used;
  }
  if (!words) throw new Error('Gallery media URL exceeds the path limit');
  const out = linkPointer + linkRows * 8 + linkBytes;
  const length = api.galleryLinks(input.byteOffset, used, linkPointer, words, out, linkOutput);
  if (!length) throw new Error('Invalid Gallery media URL batch');
  const links = Buffer.from(memory, out, length - 1).toString('latin1');
  let from = 0;
  for (let i = 0; i < words; i += 2) {
    const mid = slots[i], end = slots[i + 1];
    output.push(project(rows[start + i / 2], links.slice(from, mid), links.slice(mid, end)));
    from = end;
  }
}

export async function galleryLinks<T extends LinkSource, U>(rows: T[],
  project: (row: T, url: string, thumbnail: string) => U, signal?: AbortSignal) {
  const output: U[] = [];
  signal?.throwIfAborted();
  while (output.length < rows.length) {
    if (output.length) await new Promise<void>(done => setImmediate(done));
    signal?.throwIfAborted();
    linkBatch(rows, output, project);
  }
  return output;
}
