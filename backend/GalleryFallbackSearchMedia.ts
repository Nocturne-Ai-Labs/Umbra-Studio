import { basename, join, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { GalleryFileInput, GalleryMetadataSearchMatch } from '../gallery/GalleryDb';
import { gallerySearchPathKey } from '../gallery/GallerySearchPathKey';
import { liveGalleryMedia, type ScannedGalleryMedia } from '../gallery/NativeGalleryScan';
import { visibleMetadataRows } from './native/GalleryRuntime';
import { metadataWindow } from './native/GalleryPolicy';
import { fallbackMatches, fallbackOrder } from './native/GalleryFallback';
import { generationRules } from './native/GenerationRules';
import { discoveryMatch, discoverySelection } from './native/GalleryDiscovery';
import { galleryTextMatches } from './native/MediaSearch';
import { closeBloodLane, runBlood } from './native/BloodSession';

type Root = { fullPath: string; clientRootPath: string };
type Candidate = { absolute: string; expected?: string; path: string; folderPath: string };
type Authorize = (path: string) => Promise<string | null>;
type Folder = { name: string; path: string; rootPath: string };
type Inspection = { index: number; input: GalleryFileInput };
type Access = { absolute: string; expected?: string };

// Match the host filesystem's separators and case, including POSIX names
// containing a literal backslash. Never authorize a retargeted child.
async function permitted(file: Access, authorize: Authorize) {
  const owner = await authorize(file.absolute);
  return !!owner && (!file.expected || !relative(file.expected, owner));
}

// Preserve denied slots so the native inspector can return source ordinals.
// Limit outstanding permissions even when a tag index contains stale paths.
async function inspectBatches<T, R>(
  action: 'tags' | 'inspect', files: T[], resolve: (file: T) => Candidate,
  authorize: Authorize, signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const output: R[] = [];
  for (let offset = 0; offset < files.length; offset += 16) {
    const rows = await Promise.all(files.slice(offset, offset + 16).map(async file => {
      const item = resolve(file);
      const absolute = item.absolute && await permitted(item, authorize) ? item.absolute : '';
      return { absolute, path: item.path, folderPath: item.folderPath };
    }));
    signal?.throwIfAborted();
    if (!rows.some(row => row.absolute)) continue;
    const page = await runBlood<R[]>('discovery-stat', { action, offset, rows },
      action === 'tags' ? { lane: 'editor-search' } : {});
    signal?.throwIfAborted();
    output.push(...page);
  }
  return output;
}

export function existingTaggedPaths(
  paths: string[], resolve: (path: string) => string | undefined, authorize: Authorize, signal?: AbortSignal,
) {
  return inspectBatches<string, string>('tags', paths, path =>
    ({ absolute: resolve(path) || '', path, folderPath: '' }), authorize, signal);
}

export function inspectSearchMedia(files: Candidate[], authorize: Authorize, signal?: AbortSignal) {
  return inspectBatches<Candidate, Inspection>('inspect', files, file => file, authorize, signal);
}

type FolderCandidate = Folder & { absolute: string; expected?: string };
type DiscoveryPage = {
  next: 'scan' | 'inspect' | 'drain' | 'order' | '';
  pending: string[];
  revoked: Pick<FolderCandidate, 'absolute' | 'path'>[];
  origin: number;
  client: string;
  directories: string[];
  media: ScannedGalleryMedia[];
  verify: number[];
  folders: FolderCandidate[];
  checks: (Access & { name?: string })[];
  verifyClient: string;
  files: GalleryFileInput[];
  scanned: number;
  capped: boolean;
};

type GalleryCandidate = ScannedGalleryMedia & { absolutePath: string; clientPath: string; folderPath: string };
type GalleryProfile = {
  map: (origin: number, absolutePath: string) => string;
  has: (clientPath: string) => boolean;
  expired: () => boolean;
  onBatch: (folder: string, candidates: GalleryCandidate[]) => Promise<void>;
};

type Options = {
  gallery?: GalleryProfile;
  roots: Root[];
  query: string;
  authorize: Authorize;
  folderLimit: number;
  maxFolders?: number;
  deadline?: number;
  signal?: AbortSignal;
  onMedia?: (folder: string, files: GalleryFileInput[]) => Promise<void>;
};

// Don't duplicate ASCII names on the wire. Blood can fold them directly.
const unicodeFold = (value: string) => /[^\x00-\x7f]/.test(value) ? value.toLowerCase() : undefined;

// Never publish a matching child based solely on its parent's permission.
// Roots are already mapped by the caller, but their permissions can change
// while an indexed search or a different root is in flight.
async function collectFolders(
  options: Options, folders: Map<string, FolderCandidate>, items: FolderCandidate[],
  roots: boolean, expired: () => boolean,
) {
  const { gallery, onMedia, query, folderLimit, authorize, signal } = options;
  const flags = +!!gallery | (+roots << 1) | (+!!query << 2) | (+!!onMedia << 3);
  const { galleryFallbackWindow } = generationRules();
  for (let offset = 0; offset < items.length; offset += 64) {
    const policy = galleryFallbackWindow(3, flags, folders.size, folderLimit);
    if (policy === 4) break;
    const mode = policy === 2 ? 'roots' : policy === 1 ? 'gallery' : 'editor';
    if (!roots && expired()) return false;
    signal?.throwIfAborted();
    const chunk = items.slice(offset, offset + 64);
    const matches = mode === 'editor' ? fallbackMatches(query, chunk, item => [item.path, item.name], false) : null;
    const batch = matches ? chunk.filter((_, i) => matches[i]) : chunk;
    if (!batch.length) continue;
    const paths = await Promise.all(batch.map(item => authorize(item.absolute)));
    signal?.throwIfAborted();
    if (!roots && expired()) return false;
    const rows = batch.map(({ path, expected }, i) => {
      const key = policy === 3 ? path : gallerySearchPathKey(path);
      return { key, present: folders.has(key), authorized: paths[i], expected };
    });
    for (const i of discoverySelection(rows, mode, folders.size, folderLimit)) folders.set(rows[i].key, batch[i]);
  }
  return true;
}

// Re-check the visible index after authorization. A previous callback can
// have replaced its winners. The callback receives only physical children
// of the same folder that was inventoried, with the original client aliases.
async function deliverMedia(
  gallery: GalleryProfile, absolute: string, batch: GalleryCandidate[], authorize: Authorize, signal?: AbortSignal,
) {
  if (!batch.length) return true;
  if (gallery.expired()) return false;
  const paths = await Promise.all(batch.map(item => authorize(join(absolute, item.name))));
  signal?.throwIfAborted();
  if (gallery.expired()) return false;
  const selected = discoverySelection(batch.map(({ clientPath, absolutePath }, index) => ({
    key: clientPath, expected: absolutePath, authorized: paths[index], present: gallery.has(clientPath),
  })), 'media');
  if (selected.length) {
    await gallery.onBatch(batch[0].folderPath, Array.from(selected, index => batch[index]));
    signal?.throwIfAborted();
  }
  return true;
}

// Blood owns the frontier, directory snapshot, scan budgets and continuation
// order. The host supplies live permissions, client aliases and the ICU order.
export async function discoverFolders(options: Options) {
  const { roots, query, authorize, folderLimit, signal, onMedia, gallery } = options;
  const albums = !onMedia && !gallery;
  const folders = new Map<string, FolderCandidate>();
  const lane = randomUUID();
  let sequence = 0;
  const run = (request: object) => runBlood<DiscoveryPage>('discovery', {
    ...request, sequence: sequence++, collectFolders: folders.size < folderLimit,
  }, { lane, keepAlive: true });
  const expired = gallery?.expired ?? (() => options.deadline !== undefined && Date.now() >= options.deadline);
  signal?.throwIfAborted();
  if (!albums) {
    const hits = gallery && query ? await galleryTextMatches(roots, query, root =>
      [basename(root.clientRootPath) || root.clientRootPath, root.clientRootPath], signal) : roots;
    await collectFolders(options, folders, Array.from(hits, ({ fullPath: absolute, clientRootPath: path }) =>
      ({ absolute, name: basename(path) || path, path, rootPath: path })), true, expired);
  }
  signal?.throwIfAborted();
  let scannedFolders = 0;
  const result = (capped: boolean) => ({
    folders: Array.from(folders.values(), ({ name, path, rootPath }) => ({ name, path, rootPath })), scannedFolders, capped,
  });
  if (!roots.length || !query || expired()) return result(roots.length > 0);
  try {
    signal?.throwIfAborted();
    let page = await run({
      action: 'begin', query, contains: query.length >= 3, albums, profile: gallery ? 'gallery' : 'editor',
      roots: gallery ? roots.map(root => ({
        ...root, key: gallerySearchPathKey(root.fullPath), folded: unicodeFold(root.clientRootPath),
      })) : roots,
      maxFolders: Math.ceil(options.maxFolders ?? (albums ? Number.MAX_SAFE_INTEGER : 6000)),
    });
    let absolute = '', physical = '';
    const names: string[] = [];
    const indices: number[] = [];
    let order: AsyncGenerator<number[]> | undefined;
    let queue: GalleryCandidate[] = [];
    for (;;) {
      signal?.throwIfAborted();
      scannedFolders = page.scanned;
      for (const { absolute, path } of page.revoked) {
        const key = albums ? path : gallerySearchPathKey(path);
        if (folders.get(key)?.absolute === absolute) folders.delete(key);
      }
      if (page.folders.length && !await collectFolders(options, folders, page.folders, false, expired)) return result(true);
      if (albums && scannedFolders && folders.size >= folderLimit) return result(page.capped);
      if (gallery) {
        const { origin, client, media, verify } = page;
        const mapped = (name: string) => gallery.map(origin, join(absolute, name));
        for (const name of page.directories) {
          indices.push(names.length);
          names.push(name);
        }
        let pending = 0;
        if (media.length && expired()) return result(true);
        const matched = verify.length ? fallbackMatches(query, verify, i => media[i].name, true) : null;
        for (let i = 0; i < media.length; i++) {
          const entry = media[i];
          if (matched && i === verify[pending]) {
            const accepted = matched[pending++];
            if (!accepted) continue;
          }
          const clientPath = mapped(entry.name);
          if (gallery.has(clientPath)) continue;
          queue.push({ ...entry, absolutePath: join(physical, entry.name), clientPath, folderPath: client });
          if (queue.length === 64) {
            if (!await deliverMedia(gallery, absolute, queue, authorize, signal)) return result(true);
            queue = [];
            if (i + 1 < media.length && expired()) return result(true);
          }
        }
        if (queue.length && page.next !== 'drain') {
          if (!await deliverMedia(gallery, absolute, queue, authorize, signal)) return result(true);
          queue = [];
        }
      } else if (onMedia && page.files.length) {
        await onMedia(page.files[0].folderPath, page.files);
        signal?.throwIfAborted();
      }
      if (!page.next) return result(page.capped);
      if (expired()) return result(true);
      if (page.next === 'scan') {
        absolute = page.pending[0];
        const permitted = await Promise.all(page.pending.map(path => authorize(path)));
        signal?.throwIfAborted();
        if (expired()) return result(true);
        physical = gallery ? permitted[0] || '' : '';
        page = await run({ action: 'scan', authorized: permitted.map(path => path || '') });
      } else if (page.next === 'inspect') {
        const { checks, verifyClient } = page;
        const matched = checks[0].name && !discoveryMatch(query, verifyClient, false)
          ? fallbackMatches(query, checks, item => item.name!, false) : null;
        const approved = await Promise.all(checks.map((item, i) =>
          matched && !matched[i] ? false : permitted(item, authorize)));
        signal?.throwIfAborted();
        page = await run({ action: 'inspect', approved });
        signal?.throwIfAborted();
        if (expired()) return result(true);
      } else if (page.next === 'order' && gallery) {
        order ??= fallbackOrder(indices, index => names[index], indices.length, signal, expired);
        const next = await order.next();
        signal?.throwIfAborted();
        if (next.done || expired()) return result(true);
        const children = next.value.map(index => {
          const name = names[index];
          const path = join(absolute, name);
          const client = gallery.map(page.origin, path);
          return { index, key: gallerySearchPathKey(path), client, folded: unicodeFold(client), foldedName: unicodeFold(name) };
        });
        page = await run({ action: 'order', children });
        if (page.next !== 'order') {
          names.length = 0;
          indices.length = 0;
          order = undefined;
        }
      } else {
        page = await run({ action: 'drain' });
      }
    }
  } finally {
    await closeBloodLane('discovery', lane);
  }
}

// Both routes count only authorized regular files. A moved or missing row
// consumes an SQL offset but never a visible slot. A timeout is distinct
// from an empty result.
export async function liveMetadataMatches(options: {
  limit: number;
  signal?: AbortSignal;
  expired: () => boolean;
  fetch: (size: number, offset: number) => Promise<GalleryMetadataSearchMatch[]>;
  resolve: (path: string) => string | undefined;
  authorize: Authorize;
}) {
  const { limit, signal, expired, resolve, authorize } = options;
  const matches: GalleryMetadataSearchMatch[] = [];
  const { size, batchSize } = metadataWindow(limit);
  let cursor = 0;
  while (matches.length < limit) {
    signal?.throwIfAborted();
    if (cursor && expired()) return null;
    const page = await options.fetch(size, cursor);
    signal?.throwIfAborted();
    cursor += page.length;
    for (let i = 0; i < page.length && matches.length < limit; i += batchSize) {
      const batch = page.slice(i, i + batchSize);
      const live = await liveGalleryMedia(batch.map(row => resolve(row.path) || ''),
        async path => path ? authorize(path) : null);
      signal?.throwIfAborted();
      matches.push(...visibleMetadataRows(batch, live, matches.length, limit));
    }
    if (page.length < size) break;
  }
  return matches;
}
