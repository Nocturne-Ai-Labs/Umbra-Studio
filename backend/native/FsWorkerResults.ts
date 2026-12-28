import { join } from 'node:path';
import { generationRules } from './GenerationRules';
import { galleryNameCollator, stableGallerySort } from './GalleryPlan';
import type { WorkerScans } from './FsScan';

type TrashDisplay = { displayName: string; originalPath: string; deletedAt: string; expiresAt: string };
type FileInfo = { index: number; size: number; createdMs: number; modifiedMs: number };
type Name = { name: string; kind: string };
export type FileListing = Name & { relative: string; info: FileInfo | null; trash?: TrashDisplay };
type Legacy = {
  entries: FileListing[]; trashRoot: boolean;
  route: { simple: boolean; font: boolean; deletedFirst: boolean };
};
type Progress = {
  folders: Name[]; media: Name[]; indices: number[]; stats: FileInfo[]; positions: number[];
};
type Row = { name: string; path: string; [key: string]: unknown };

function compareListingNames(a: { name: string; path: string }, b: { name: string; path: string }) {
  const order = galleryNameCollator.compare(a.name, b.name);
  if (order) return order;
  // A depth-first walk used to decide ties for duplicate basenames. Keep
  // those paths grouped by directory even if native traversal order changes.
  const left = a.path.replaceAll('/', '\0');
  const right = b.path.replaceAll('/', '\0');
  if (process.platform === 'win32') {
    const lhs = left.toUpperCase();
    const rhs = right.toUpperCase();
    if (lhs !== rhs) return lhs < rhs ? -1 : 1;
  }
  return left < right ? -1 : left > right ? 1 : 0;
}

// Keep one fixed scratch area per worker. Rows are read after preparing
// paths, so allocate both regions before taking either WASM memory view.
const stride = 7, block = 2048;
const rowBytes = block * stride * 8, slotBytes = block * 8, pathBytes = 128 * 1024;
const scratchBytes = rowBytes + slotBytes + pathBytes * 7;
let address: number | undefined;

// The plain component and the query value often have identical bytes.
// Blood returns boundaries for the changed spans only. Neither URL
// decoding nor untrusted percent escapes are part of path projection.
function encodeWorkerPaths(parts: string[], thumbnail: boolean) {
  const image = new Array<string>(parts.length);
  const form = new Array<string>(parts.length);
  if (!parts.length) return { image, form };
  const rules = generationRules();
  const memory = rules.memory.buffer;
  const slotPtr = address! + rowBytes, inputPtr = slotPtr + slotBytes, outputPtr = inputPtr + pathBytes;
  const slots = new Uint32Array(memory, slotPtr, block * 2);
  const input = Buffer.from(memory, inputPtr, pathBytes);
  const output = Buffer.from(memory, outputPtr, 6 * pathBytes);
  for (let first = 0; first < parts.length;) {
    let end = first, used = 0;
    while (end < parts.length && end - first < block) {
      const text = parts[end];
      if (used + text.length * 3 > pathBytes) break;
      if (!text.isWellFormed()) throw new URIError('URI malformed');
      used += input.write(text, used);
      const at = 2 * (end - first);
      slots[at] = used;
      slots[at + 1] = +thumbnail;
      end++;
    }
    if (end === first) {
      // Even an oversized synthetic path stays on the same bounded ABI.
      const chunks: string[] = [];
      const text = parts[first];
      for (let start = 0; start < text.length;) {
        let cut = Math.min(text.length, start + 32768);
        if (cut < text.length && (text.charCodeAt(cut - 1) & 0xfc00) === 0xd800) cut--;
        chunks.push(text.slice(start, cut));
        start = cut;
      }
      const encoded = encodeWorkerPaths(chunks, thumbnail);
      image[first] = encoded.image.join('');
      if (thumbnail) form[first] = encoded.form.join('');
      first++;
      continue;
    }
    const count = rules.fsWorkerPaths(inputPtr, used, slotPtr, (end - first) * 2, outputPtr, output.length);
    if (!count) throw new Error('Invalid worker URL page');
    const encoded = output.toString('latin1', 0, count - 1);
    let from = 0;
    for (let i = first; i < end; i++) {
      const at = (i - first) * 2, middle = slots[at], to = slots[at + 1];
      image[i] = from === middle ? parts[i] : encoded.slice(from, middle);
      if (thumbnail) form[i] = middle === to ? image[i] : encoded.slice(middle, to);
      from = to;
    }
    first = end;
  }
  return { image, form };
}

// Node owns platform path normalization. Only a plain, single child
// can reuse the same normalized parent. A UNC share root can add a
// trailing separator to the marker, in which case use join directly.
const pathSyntax = /[\\/:]/;
export function workerPaths(target: string) {
  const sample = join(target, '_').replaceAll('\\', '/');
  const reusable = sample.endsWith('_');
  const prefix = reusable ? sample.slice(0, -1) : '';
  return {
    prefix,
    child: (leaf: string) => reusable && leaf && leaf !== '.' && leaf !== '..' && !pathSyntax.test(leaf) && leaf.isWellFormed()
      ? prefix + leaf : join(target, leaf).replaceAll('\\', '/'),
  };
}

// Keep ICU, JS date parsing and filesystem references on the host.
// Nothing in the scratch area survives a yield to a concurrent request.
export async function projectWorkerRows(target: string, source: Legacy | Progress, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const legacy = 'entries' in source ? source : undefined;
  const page = 'indices' in source ? source : undefined;
  const prefix = page?.folders.length ?? 0;
  const count = page ? prefix + page.indices.length : legacy!.entries.length;
  if (page && (page.stats.length && page.stats.length !== page.indices.length
    || page.positions.length && page.positions.length !== page.indices.length)) {
    throw new Error('Incomplete Gallery listing response');
  }
  const route = legacy ? +legacy.trashRoot << 1 | +legacy.route.simple << 2
    | +legacy.route.font << 3 | +legacy.route.deletedFirst << 4 : 1;
  const folders: Row[] = [];
  const files: Row[] = [];
  const deleted = legacy?.route.deletedFirst ? new Map<Row, number>() : undefined;
  const rules = generationRules();
  const { prefix: base, child } = workerPaths(target);
  const thumbnail = !legacy?.route.simple;
  let root: ReturnType<typeof encodeWorkerPaths> | undefined;
  address ??= rules.blood_alloc(scratchBytes, 16);
  const pointer = address;
  for (let start = 0; start < count; start += block) {
    if (start) {
      await new Promise<void>(done => setImmediate(done));
      signal?.throwIfAborted();
    }
    const length = Math.min(count - start, block);
    const rows = new Float64Array(rules.memory.buffer, pointer, length * stride);
    const entries = new Array<Name & { relative?: string; trash?: TrashDisplay }>(length);
    for (let i = 0; i < length; i++) {
      const at = start + i, index = at - prefix, p = i * stride;
      const raw = legacy?.entries[at];
      const entry = raw ?? (index < 0 ? page!.folders[at] : page!.media[page!.indices[index]]);
      const info = raw ? raw.info : index < 0 ? null : page!.stats[index];
      if (!entry) throw new Error('Incomplete Gallery listing response');
      entries[i] = entry;
      rows[p] = +(entry.kind === 'folder') | +(entry.kind === 'video') << 1 | +(entry.kind === 'gif') << 2
        | +!!info << 3 | +!!raw?.trash << 4 | +!!page?.positions.length << 5;
      rows[p + 1] = info?.size ?? 0;
      rows[p + 2] = info?.createdMs ?? 0;
      rows[p + 3] = info?.modifiedMs ?? 0;
      rows[p + 4] = raw?.trash ? Date.parse(raw.trash.deletedAt) : NaN;
      if (page && info) {
        const requested = page.indices[index];
        rows[p + 5] = typeof requested === 'number' ? requested : NaN;
        rows[p + 6] = typeof info.index === 'number' ? info.index : NaN;
      }
    }
    const status = rules.fsWorkerRows(pointer, rows.length, route, Date.now());
    if (!status) throw new Error('Invalid worker listing page');
    if (status === 1) throw new Error('Incomplete Gallery listing response');
    const paths = new Array<string>(length);
    const parts = new Array<string>(status - 2);
    for (let i = 0; i < length; i++) {
      const flags = rows[i * stride], slot = flags >>> 7;
      if (!(flags & 7)) continue;
      const leaf = entries[i].relative ?? entries[i].name;
      const path = paths[i] = child(leaf);
      if (slot) {
        const shared = base && path.startsWith(base);
        if (shared && !root) root = encodeWorkerPaths([base], thumbnail);
        parts[slot - 1] = shared ? path.slice(base.length) : path;
      }
    }
    const links = encodeWorkerPaths(parts, thumbnail);
    for (let i = 0; i < length; i++) {
      const index = start + i - prefix, p = i * stride;
      const flags = rows[p], kind = flags & 7;
      if (!kind) continue;
      const entry = entries[i], path = paths[i], name = entry.trash?.displayName || entry.name;
      const link = (flags >>> 7) - 1;
      const shared = link >= 0 && parts[link] !== path;
      const image = link >= 0 ? (shared ? root!.image[0] : '') + links.image[link] : '';
      const size = rows[p + 1], created = rows[p + 2], modified = rows[p + 3];
      let row: Row;
      if (kind === 1) {
        row = { name, path, relativePath: path, modified, created, hasChildren: true };
        folders.push(row);
      } else if (kind <= 3) {
        row = { name, path, created, modified, size };
        if (kind === 3) row.url = '/api/fs/image?path=' + image;
        files.push(row);
      } else {
        const query = (shared ? root!.form[0] : '') + links.form[link];
        const revision = flags & 8 ? '&rev=m' + rows[p + 6] + '-s' + rows[p + 5] : '';
        row = {
          id: path, name, path, relativePath: path, url: '/api/fs/image?path=' + image,
          thumbnailUrl: '/api/fs/thumbnail?path=' + query + '&size=small&q=70' + revision,
          type: kind === 6 ? 'video' : kind === 5 ? 'gif' : 'image',
          width: 512, height: 512, created, modified, size,
        };
        if (flags & 32) { row.createdMs = rows[p + 5]; row.modifiedMs = rows[p + 6]; }
        if (flags & 64) row.customOrder = page!.positions[index];
        deleted?.set(row, rows[p + 4]);
        files.push(row);
      }
      if (flags & 16) {
        const meta = entry.trash!;
        row.trashOriginalPath = meta.originalPath || undefined;
        row.trashDeletedAt = meta.deletedAt || undefined;
        row.trashExpiresAt = meta.expiresAt || undefined;
      }
    }
  }
  if (page) return { folders, files };
  return {
    folders: await stableGallerySort<Row>(folders, compareListingNames, signal),
    files: await stableGallerySort<Row>(files, deleted
      ? (a, b) => deleted.get(b)! - deleted.get(a)! || compareListingNames(a, b)
      : compareListingNames, signal),
  };
}

export type WorkerPage = {
  dirPath: string; clientFolderPath: string; sortBy: 'name' | 'created' | 'modified' | 'custom';
  sortOrder: 'asc' | 'desc'; limit: number; cursor: number; requestedSnapshot: string;
};
type Watch = Pick<WorkerScans<{ weight: number }, { length: number }>, 'watchSeed' | 'invalidate'>;
type Flight<T> = { controller: AbortController; owners: number; task: Promise<T> };

// A shared fresh request owns one date scan, index and immutable first
// response. Never retain completed results or coalesce custom order reads.
// Already-issued cursors read their own pinned index without subscribing.
export class WorkerPages<T> {
  private readonly running = new Map<string, Flight<T>>();
  constructor(private readonly scans: Watch) {}

  async read(page: WorkerPage, force: boolean, signal: AbortSignal | undefined,
    build: (signal?: AbortSignal) => Promise<T>, joined?: (result: T, waited: number) => T): Promise<T> {
    signal?.throwIfAborted();
    const rules = generationRules();
    const { dirPath, clientFolderPath, sortBy, sortOrder, cursor, limit, requestedSnapshot } = page;
    const started = Date.now();
    const key = JSON.stringify([dirPath, clientFolderPath, sortBy, sortOrder, cursor, limit]);
    if (force && !requestedSnapshot) this.scans.invalidate([dirPath], 'refresh');
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      const earlier = this.running.get(key);
      const flags = +!!requestedSnapshot | +(sortBy === 'custom') << 1 | +!!earlier << 2
        | +!!earlier?.controller.signal.aborted << 3;
      const route = rules.fsWorkerCursor(0, flags, 0);
      if (route === 0) return build(signal);
      const flight = route === 3 ? earlier! : this.start(dirPath, key, route === 2, build);
      flight.owners++;
      // A cancelled subscriber can free its worker lane immediately.
      // Keep one owner until an abandoned producer has released its index.
      const detached = signal ? Promise.withResolvers<never>() : undefined;
      const cancel = () => {
        if (rules.fsWorkerCursor(1, 0, --flight.owners)) flight.controller.abort(signal?.reason);
        else detached?.reject(signal?.reason);
      };
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        const result = await (detached ? Promise.race([flight.task, detached.promise]) : flight.task);
        signal?.throwIfAborted();
        return route === 3 && joined ? joined(result, Date.now() - started) : result;
      } catch (error) {
        const action = rules.fsWorkerCursor(2, +!!signal?.aborted | +flight.controller.signal.aborted << 1, attempt);
        if (action === 1) throw signal!.reason;
        if (action === 2) continue;
        if (action === 3) throw new Error('Gallery listing expired. Refresh the folder to retry.');
        throw error;
      } finally {
        signal?.removeEventListener('abort', cancel);
      }
    }
  }

  private start(path: string, key: string, share: boolean, build: (signal?: AbortSignal) => Promise<T>) {
    const controller = new AbortController();
    const release = this.scans.watchSeed(path, controller);
    const task = Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return build(controller.signal);
    }).then(result => {
      controller.signal.throwIfAborted();
      return result;
    }).finally(() => {
      release();
      if (this.running.get(key) === flight) this.running.delete(key);
    });
    const flight: Flight<T> = { controller, owners: 0, task };
    if (share) this.running.set(key, flight);
    return flight;
  }
}

export function transferReporter(cancelled: () => boolean, completed: () => number, totalUnits: number,
  emit: (event: object) => void) {
  const rules = generationRules();
  let lastPath: string | undefined, lastBytes = -1, lastSize = -1, lastUnits = -1;
  return (fileBytes: number, fileTotalBytes: number, currentPath: string) => {
    const completedUnits = completed();
    const flags = +cancelled() | +(currentPath === lastPath) << 1 | +(fileBytes === lastBytes) << 2
      | +(fileTotalBytes === lastSize) << 3 | +(lastUnits === completedUnits) << 4;
    const status = rules.fsWorkerProgress(1, flags);
    if (status === 2) throw new Error('Transfer cancelled; unfinished source retained');
    if (!status) return;
    lastPath = currentPath;
    lastBytes = fileBytes;
    lastSize = fileTotalBytes;
    lastUnits = completedUnits;
    emit({ phase: 'transferring', completedUnits, totalUnits, currentPath, fileBytes, fileTotalBytes });
  };
}

