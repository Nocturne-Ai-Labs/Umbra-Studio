import { join } from 'node:path';
import { galleryCapacity } from '../backend/native/GalleryHandlers';
import {
  ListingCache, listingRegistrationBatches, openListingIndex, readListingWindow, type ListingIndex,
} from '../backend/native/GalleryListing';
import { runBlood } from '../backend/native/BloodSession';
import { planGalleryInventory } from '../backend/native/GalleryPlan';
import type { GalleryDb, GallerySortBy, GallerySortOrder } from './GalleryDb';
import type { GalleryInventory, ScannedGalleryMedia } from './NativeGalleryScan';

type Scope = {
  dirPath: string;
  clientFolderPath: string;
  sortBy: GallerySortBy;
  sortOrder: GallerySortOrder;
  fastPage: boolean;
};
type ListingDb = Pick<GalleryDb, 'getFolderListingPositions' | 'indexFolderFiles'>;
type ClientPath = (absolutePath: string) => string;
type PageCandidate = ScannedGalleryMedia & { absolutePath: string; clientPath: string; folderPath: string };
type FileInfo = { index: number; size: number; createdMs: number; modifiedMs: number };

export type GalleryDirectorySnapshot = Scope & {
  folders: { name: string; path: string }[];
  media: ScannedGalleryMedia[];
  index: ListingIndex;
  unregistered?: Uint8Array;
  firstUnregistered?: number;
  inventorySignature: string;
  weight: number;
};

export class GalleryDirectorySnapshots extends ListingCache<GalleryDirectorySnapshot> {
  constructor(now = Date.now) { super('bun:', now); }
}

const pause = () => new Promise<void>(done => setImmediate(done));

export async function planDirectoryPages(
  scope: Scope, inventory: GalleryInventory, clientPath: ClientPath, db: ListingDb, signal?: AbortSignal,
): Promise<GalleryDirectorySnapshot> {
  const { entries, signature } = await planGalleryInventory(inventory.entries, 'list', signal);
  const { dirPath, clientFolderPath, sortBy, sortOrder, fastPage } = scope;
  const folders: GalleryDirectorySnapshot['folders'] = [];
  const media: ScannedGalleryMedia[] = [];
  const paths: string[] = [];
  const ties: number[] = [];
  let weight = 0;
  for (let i = 0; i < entries.length; i++) {
    if (i && i % 2048 === 0) { await pause(); signal?.throwIfAborted(); }
    const entry = entries[i];
    weight += 96 + entry.name.length * 2;
    if (entry.kind === 'folder') {
      const path = clientPath(join(dirPath, entry.name));
      folders.push({ name: entry.name, path });
      weight += path.length * 2;
    } else {
      if (!fastPage) {
        const path = clientPath(join(dirPath, entry.name));
        // The inventory's secondary ICU tie-break is the file name. With
        // equal client paths under ICU, stable ties survive descending order.
        if (sortOrder === 'desc' && paths.length && paths[paths.length - 1].localeCompare(path) === 0) {
          ties.push(paths.length);
        }
        paths.push(path);
      }
      media.push(entry);
    }
  }
  if (fastPage || !media.length) {
    const index = await openListingIndex(scope, media.length, { signal });
    return { ...scope, media, folders, weight, inventorySignature: signature, index };
  }
  const positions = await db.getFolderListingPositions(clientFolderPath, paths);
  signal?.throwIfAborted();
  if (positions.length !== media.length) throw new Error('Incomplete Gallery listing positions.');
  const pending = new Uint8Array(positions.length);
  for (let i = 0; i < positions.length; i++) {
    if (i && i % 32768 === 0) { await pause(); signal?.throwIfAborted(); }
    if (positions[i] === null) pending[i] = 1;
  }
  const keys: (number | null)[] = sortBy === 'custom' ? positions : [];
  if (sortBy === 'created' || sortBy === 'modified') {
    // Date selection needs every timestamp, but no per-file sidecar, tags,
    // metadata refresh or database write. Bound the uncancellable I/O.
    for (let start = 0; start < media.length; start += 512) {
      const names = media.slice(start, start + 512).map(item => item.name);
      const dates = await runBlood<(number | null)[]>('gallery-page', {
        action: 'dates', directory: dirPath, sortBy, names,
      }, { lane: 'dates' });
      signal?.throwIfAborted();
      if (dates.length !== names.length) throw new Error('Incomplete Gallery timestamps.');
      for (const date of dates) {
        if (date === null) pending[keys.length] = 0;
        keys.push(date);
      }
    }
  }
  const index = await openListingIndex(scope, media.length, { keys, ties, signal });
  const snapshot: GalleryDirectorySnapshot = {
    ...scope, media, folders, index, inventorySignature: signature,
    unregistered: pending, firstUnregistered: pending.indexOf(1),
    weight: weight + index.total * 8 + pending.byteLength,
  };
  return snapshot;
}

async function registerBeforePage(
  snapshot: GalleryDirectorySnapshot, indices: number[], clientPath: ClientPath, db: ListingDb, signal?: AbortSignal,
) {
  const pending = snapshot.unregistered;
  const first = snapshot.firstUnregistered ?? -1;
  if (!pending || first < 0) return;
  const { dirPath, clientFolderPath, media } = snapshot;
  const batchSize = galleryCapacity('upsert');
  for await (const slots of listingRegistrationBatches(pending, first, indices, signal)) {
    signal?.throwIfAborted();
    const names = slots.map(index => media[index].name);
    const stats = await runBlood<FileInfo[]>('gallery-page', {
      action: 'register', directory: dirPath, names,
    }, { lane: 'register' });
    for (let j = 0; j < stats.length; j += batchSize) {
      signal?.throwIfAborted();
      const inputs = stats.slice(j, j + batchSize).map(({ index, size, createdMs, modifiedMs }) => {
        const { name, kind } = media[slots[index]];
        return { path: clientPath(join(dirPath, name)), folderPath: clientFolderPath,
          type: kind, name, size, createdMs, modifiedMs };
      });
      await db.indexFolderFiles(clientFolderPath, inputs, false);
      await pause();
    }
    signal?.throwIfAborted();
    for (const index of slots) pending[index] = 0;
  }
}

export async function readDirectoryPage<T extends { path: string }>(
  snapshot: GalleryDirectorySnapshot, cursor: number, limit: number, clientPath: ClientPath, db: ListingDb,
  hydrate: (candidates: PageCandidate[]) => Promise<T[]>, signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const { media, dirPath, clientFolderPath } = snapshot;
  const { indices, input, total, nextCursor } = await readListingWindow(snapshot.index, cursor, limit, signal);
  await registerBeforePage(snapshot, indices, clientPath, db, signal);
  signal?.throwIfAborted();
  const candidates = indices.map(index => {
    const entry = media[index];
    const absolutePath = join(dirPath, entry.name);
    return { ...entry, absolutePath, folderPath: clientFolderPath, clientPath: clientPath(absolutePath) };
  });
  // Hydrate in insertion order, then restore the planned presentation order.
  const byIndex = new Map(indices.map((index, i) => [index, candidates[i]]));
  const hydrated = await hydrate(input.length ? input.map(index => byIndex.get(index)!) : candidates);
  signal?.throwIfAborted();
  const rows = new Map(hydrated.map(row => [row.path, row]));
  const page: T[] = [];
  for (let i = 0; i < indices.length; i++) {
    const row = rows.get(candidates[i].clientPath);
    if (row) {
      if (snapshot.unregistered) snapshot.unregistered[indices[i]] = 0;
      page.push(row);
    }
  }
  const first = snapshot.firstUnregistered ?? -1;
  if (snapshot.unregistered && first >= 0) {
    snapshot.firstUnregistered = snapshot.unregistered.indexOf(1, first);
  }
  // Deleted or replaced entries can vanish during hydration. Count examined
  // ordinals so the next request cannot repeat the final item of this page.
  return { page, total, nextCursor };
}
