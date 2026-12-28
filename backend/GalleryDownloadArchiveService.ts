import * as fs from 'node:fs/promises';
import { constants, type BigIntStats } from 'node:fs';
import { basename, extname, join, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { runBlood, sendUploadSlice, withFileStream } from './native/BloodSession';
import { modelFileRevision } from './native/ModelFiles';
import {
  galleryArchiveMember, galleryArchiveNames, galleryArchiveOwner,
  galleryArchiveRemaining, galleryArchiveRetry, galleryArchiveSelection,
} from './native/GalleryArchive';

export type GalleryDownloadEntry = {
  name: string;
  mtime: Date;
  size?: number;
  open: () => Readable | Promise<Readable>;
  verify?: () => Promise<void>;
};

type Selection = {
  paths: string[];
  signal: AbortSignal;
  resolve: (input: string) => { fullPath: string } | null;
  authorize: () => Promise<(path: string) => Promise<string | null>>;
  media: (path: string) => boolean;
  jpeg?: (path: string) => Readable | Promise<Readable>;
};

type Archive = { zipPath: string; size: number };
type Prepared = Archive & {
  filename: string;
  created: number;
  owner: BigIntStats;
  timer?: ReturnType<typeof setTimeout>;
};
// Only the physical snapshot returned by the request authorizer is eligible
// for direct native reads. Caller-supplied entries always use their stream.
const originals = new WeakMap<GalleryDownloadEntry, { path: string; revision: string }>();
const sealed = new WeakMap<Archive, BigIntStats>();
const preparedDownloads = new Map<string, Prepared>();

const readOnly = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const changed = () => new Error('Archive source changed during export. Select the files again.');

async function verifyPath(path: string, expected: BigIntStats) {
  const [physical, actual] = await Promise.all([fs.realpath(path), fs.lstat(path, { bigint: true })]);
  if (relative(physical, path) || !galleryArchiveOwner(expected, actual)) throw changed();
}

async function openVerified(path: string, expected: BigIntStats, canonical = true) {
  const input = await fs.open(path, readOnly);
  try {
    const [physical, actual] = await Promise.all([
      canonical ? fs.realpath(path) : path, input.stat({ bigint: true }),
    ]);
    if (relative(physical, path) || !galleryArchiveOwner(expected, actual)) throw changed();
    return input;
  } catch (error) {
    await input.close().catch(() => {});
    throw error;
  }
}

async function inspectMember(path: string, selection: Selection, authorize: Awaited<ReturnType<Selection['authorize']>>) {
  const resolved = selection.resolve(path);
  const physical = resolved && await authorize(resolved.fullPath);
  const info = physical ? await fs.stat(physical, { bigint: true }) : null;
  const jpeg = selection.jpeg;
  const ext = extname((jpeg ? resolved?.fullPath : physical) || '');
  const action = galleryArchiveMember(ext, !!jpeg, !!resolved, !!physical, !!info?.isFile(),
    !!(!jpeg && info?.isFile() && selection.media(physical!)));
  if (action === 1) return { error: 'Invalid path: ' + path };
  if (action === 2) return { error: 'Export path resolves outside allowed roots' };
  if (action === 3) return { error: 'Unsupported gallery export type' };
  if (!action || !resolved || !physical || !info) return {};
  const leaf = basename(resolved.fullPath);
  const verify = () => verifyPath(physical, info);
  if (action === 5 && jpeg) {
    return { entry: {
      name: (leaf.slice(0, -ext.length) || 'umbra-media') + '.jpg',
      mtime: info.mtime, verify,
      open: async () => { await verify(); return jpeg(physical); },
    } };
  }
  const entry: GalleryDownloadEntry = {
    name: leaf, mtime: info.mtime, size: Number(info.size), verify,
    open: async () => {
      const input = await openVerified(physical, info);
      try {
        // Do not follow an append indefinitely. Verify the snapshot again
        // at EOF, including an initially empty source which has since grown.
        return input.createReadStream({ end: Math.max(0, Number(info.size) - 1) });
      } catch (error) {
        await input.close().catch(() => {});
        throw error;
      }
    },
  };
  originals.set(entry, { path: physical, revision: modelFileRevision(info)! });
  return { entry };
}

// Resolve roots once per request. A remote authorizer combines each window
// into one permission frame. Consume outcomes in input order so a fast
// later failure cannot mask the first invalid or unauthorized path.
export async function galleryDownloadEntries(selection: Selection): Promise<
  { error: string; status: number } | { entries: GalleryDownloadEntry[] }
> {
  const kind = selection.jpeg ? 'jpeg' : 'originals';
  const paths = new Set<string>();
  for (const raw of selection.paths) {
    const path = raw.trim();
    if (path) paths.add(path);
    if (paths.size > 1000) break;
  }
  const { error, width } = galleryArchiveSelection(kind, paths.size);
  if (error) return { error, status: 400 };
  selection.signal.throwIfAborted();
  const authorize = await selection.authorize();
  const entries: GalleryDownloadEntry[] = [];
  const ordered = Array.from(paths);
  for (let start = 0; start < ordered.length; start += width) {
    selection.signal.throwIfAborted();
    const window = await Promise.allSettled(ordered.slice(start, start + width)
      .map(path => inspectMember(path, selection, authorize)));
    selection.signal.throwIfAborted();
    for (const item of window) {
      if (item.status === 'rejected') throw item.reason;
      if (item.value.error) return { error: item.value.error, status: 403 };
      if (item.value.entry) entries.push(item.value.entry);
    }
  }
  const result = galleryArchiveSelection(kind, entries.length, true);
  return result.error ? { error: result.error, status: 400 } : { entries };
}

export function galleryUploadEntries(files: ReturnType<FormData['getAll']>) {
  const { error } = galleryArchiveSelection('export', files.length, false,
    !files.every(file => typeof file !== 'string'));
  if (error) return { error };
  const entries: GalleryDownloadEntry[] = (files as File[]).map(file => ({
    name: file.name, mtime: new Date(), size: file.size,
    open: () => Readable.fromWeb(file.stream() as any),
  }));
  return { entries };
}

async function removeArchive(zipPath: string, owner: BigIntStats, complete: boolean, attempts = 0): Promise<void> {
  try {
    const actual = await fs.lstat(zipPath, { bigint: true });
    if (!galleryArchiveOwner(owner, actual, complete)) return;
    await fs.unlink(zipPath);
  } catch (error) {
    const delay = galleryArchiveRetry(error as NodeJS.ErrnoException, attempts);
    if (delay < 0) console.warn('[Gallery] Could not remove download archive:', zipPath, error);
    else if (delay) {
      const retry = setTimeout(() => void removeArchive(zipPath, owner, complete, attempts + 1), delay);
      retry.unref?.();
    }
  }
}

// A disconnected client must not wait for a stalled opener or a final
// verification. Close a descriptor if its opener resolves after cancellation.
async function cancellable<T>(pending: Promise<T>, signal?: AbortSignal, late?: (value: T) => void) {
  if (!signal) return pending;
  let stop!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });
  try { return await Promise.race([cancelled, pending]); }
  catch (error) {
    if (late && signal.aborted) void pending.then(late, () => {});
    throw error;
  } finally { signal.removeEventListener('abort', stop); }
}

type PackReply = 'member' | 'progress' | 'next' | 'finish' | { dev: string; ino: string; size: string; mtime: string };

async function streamMember(entry: GalleryDownloadEntry, lane: string, signal?: AbortSignal) {
  const opened = entry.open();
  const source = opened instanceof Readable ? opened : await cancellable(opened, signal, stream => stream.destroy());
  const stop = () => source.destroy();
  signal?.addEventListener('abort', stop, { once: true });
  try {
    signal?.throwIfAborted();
    for await (const chunk of source) {
      const block: Uint8Array = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      for (let pos = 0; pos < block.length; pos += 131072) {
        signal?.throwIfAborted();
        const ack = await sendUploadSlice(lane, block.subarray(pos, pos + 131072), 'gallery-zip');
        if (ack !== 'next') throw changed();
      }
    }
    return await sendUploadSlice<PackReply>(lane, Buffer.alloc(0), 'gallery-zip');
  } finally {
    signal?.removeEventListener('abort', stop);
    if (!source.readableEnded) source.destroy();
    signal?.throwIfAborted();
  }
}

export async function buildGalleryDownloadArchive(
  tempRoot: string,
  label: 'originals' | 'jpeg-metadata' | 'jpeg-clean' | 'export',
  entries: GalleryDownloadEntry[],
  signal?: AbortSignal,
): Promise<Archive> {
  signal?.throwIfAborted();
  const names = galleryArchiveNames(entries.map(entry => entry.name));
  await fs.mkdir(tempRoot, { recursive: true });
  signal?.throwIfAborted();
  const zipPath = join(await fs.realpath(tempRoot), 'umbra-' + label + '-' + randomUUID() + '.zip');
  let owner: BigIntStats | undefined;
  try {
    return await withFileStream('gallery-zip', async lane => {
      const send = (frame: object) => runBlood<PackReply>('gallery-zip', frame, { lane });
      const created = await send({ path: zipPath, count: entries.length });
      if (typeof created !== 'object') throw changed();
      const first = await fs.lstat(zipPath, { bigint: true });
      if (!first.isFile() || String(first.dev) !== created.dev || String(first.ino) !== created.ino) throw changed();
      owner = first;
      let reply = await send({ next: true });
      for (const [index, entry] of entries.entries()) {
        signal?.throwIfAborted();
        if (reply !== 'member') throw changed();
        const date = new Date(entry.mtime);
        if (!Number.isFinite(date.getTime())) date.setTime(0);
        reply = await send({
          name: names[index], expected: entry.size ?? -1, ...originals.get(entry),
          stamp: Math.floor(date.getTime() / 1000), year: date.getFullYear(), month: date.getMonth() + 1,
          day: date.getDate(), hour: date.getHours(), minute: date.getMinutes(), second: date.getSeconds(),
        });
        while (reply === 'progress') {
          signal?.throwIfAborted();
          reply = await send({ next: true });
        }
        if (reply === 'next') reply = await streamMember(entry, lane, signal);
        if (entry.verify) await cancellable(entry.verify(), signal);
      }
      signal?.throwIfAborted();
      if (reply !== 'finish') throw changed();
      const receipt = await send({ next: true });
      if (typeof receipt !== 'object') throw changed();
      const actual = await fs.lstat(zipPath, { bigint: true });
      signal?.throwIfAborted();
      if (String(actual.size) !== receipt.size || String(actual.mtimeNs) !== receipt.mtime ||
          !galleryArchiveOwner(first, actual, false)) throw changed();
      const archive = Object.freeze({ zipPath, size: Number(actual.size) });
      sealed.set(archive, actual);
      return archive;
    });
  } catch (error) {
    if (owner) await removeArchive(zipPath, owner, false);
    throw error;
  }
}

// Keep the descriptor tied to a single reader. The size header and
// cleanup both belong to the same sealed file. A later path replacement
// must neither be downloaded nor removed by an old receipt.
function archiveResponse(archive: Prepared): Response {
  let input: fs.FileHandle | undefined;
  let stopped = false;
  let remaining = archive.size;
  const release = async () => {
    stopped = true;
    const handle = input;
    input = undefined;
    await handle?.close().catch(() => {});
  };
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (!input) {
          const owner = archive.owner;
          if (owner.size !== BigInt(archive.size)) throw changed();
          // User/Temp can itself be an alias. The descriptor must still
          // match the exact file sealed by the packer.
          input = await openVerified(archive.zipPath, owner, false);
          if (stopped) return release();
        }
        const block = new Uint8Array(Math.min(remaining, 256 * 1024));
        const { bytesRead } = await input.read(block);
        if (stopped) return;
        if (!bytesRead && remaining) throw changed();
        if (bytesRead) controller.enqueue(block.subarray(0, bytesRead));
        remaining -= bytesRead;
        if (!remaining) {
          await release();
          controller.close();
        }
      } catch (error) {
        if (!stopped) controller.error(error);
        await release();
      }
    },
    cancel: release,
  }, { highWaterMark: 0 });
  return new Response(stream, { headers: {
    'Content-Type': 'application/zip',
    'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(archive.filename),
    'Content-Length': String(archive.size),
    'Cache-Control': 'no-store',
  } });
}

function retire(id: string, ready: Prepared) {
  if (ready.timer) clearTimeout(ready.timer);
  if (preparedDownloads.get(id) === ready) preparedDownloads.delete(id);
  void removeArchive(ready.zipPath, ready.owner, true);
}

export function prepareGalleryDownloadResponse(req: Request, archive: Archive, label: string): Response {
  const id = randomUUID();
  const created = Date.now();
  const owner = sealed.get(archive);
  if (!owner) throw changed();
  const ready: Prepared = {
    ...archive, created, filename: 'umbra-' + label + '-' + new Date(created).toISOString().slice(0, 10) + '.zip',
    owner,
  };
  if (req.signal.aborted) {
    retire(id, ready);
    req.signal.throwIfAborted();
  }
  const wantsReceipt = req.headers.get('accept')?.includes('application/json');
  if (wantsReceipt) preparedDownloads.set(id, ready);
  ready.timer = setTimeout(() => retire(id, ready), galleryArchiveRemaining(0));
  ready.timer.unref?.();
  // Preparing via fetch surfaces errors. A later GET streams to disk
  // without buffering the archive in frontend memory.
  return wantsReceipt
    ? Response.json({ url: '/api/fs/download-archive?id=' + id, filename: ready.filename, size: archive.size })
    : archiveResponse(ready);
}

export function getPreparedGalleryDownload(id: string): Response {
  const archive = preparedDownloads.get(id);
  if (archive && galleryArchiveRemaining(Date.now() - archive.created)) return archiveResponse(archive);
  if (archive) retire(id, archive);
  return Response.json({ error: 'This download expired. Export the selection again.' }, { status: 404 });
}
