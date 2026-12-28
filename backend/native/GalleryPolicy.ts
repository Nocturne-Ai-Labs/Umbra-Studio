import { extname } from 'node:path';
import type { GalleryIndexedFile } from '../../gallery/GalleryDb';
import { generationRules } from './GenerationRules';
import { rankedFallback } from './GalleryFallback';

const galleryList = 0, editorList = 1, workerList = 2;
const gallerySearch = 3, editorSearch = 4, suggestions = 5, metadata = 6;
const by = ['created', 'created', 'modified', 'name', 'custom'] as const;
const order = (flags: number) => flags & 8 ? 'desc' as const : 'asc' as const;
const folded = (raw: string | null) => (raw || '').trim().toLowerCase();

let pointer: number | undefined;
let bytes: Uint8Array | undefined;

// One reusable scratch region. Unknown (including non-ASCII) field names
// still round-trip unchanged in the editor's response and request log.
function token(text: string | null | undefined, metadataKind = false) {
  if (typeof text !== 'string' || !text || text.length > 8) return 0;
  const api = generationRules();
  pointer ??= api.blood_alloc(8, 8);
  if (bytes?.buffer !== api.memory.buffer) bytes = new Uint8Array(api.memory.buffer, pointer, 8);
  for (let i = 0; i < text.length; i++) {
    const byte = text.charCodeAt(i);
    if (byte > 127) return 0;
    bytes[i] = byte;
  }
  return metadataKind ? api.galleryMetadataKind(pointer, text.length) : api.galleryToken(pointer, text.length);
}

export function canReadGalleryMetadata(path: string, type: string) {
  return token(extname(path).toLowerCase(), true) === (type === 'video' ? 2 : 1);
}

export function listPolicy(params: URLSearchParams, editor = false) {
  const route = editor ? editorList : galleryList;
  const api = generationRules();
  const cursor = api.galleryNumber(route, 0, Number(params.get('cursor')));
  const limit = api.galleryNumber(route, 1, Number(params.get('limit')));
  const requestedBy = (params.get('sortBy') || '').trim();
  const requestedOrder = (params.get('sortOrder') || '').trim();
  const sort = token(editor ? requestedBy : requestedBy.toLowerCase());
  const flags = api.galleryFlags(route, sort, token(editor ? requestedOrder : requestedOrder.toLowerCase()),
    token(folded(params.get('force') || (editor ? params.get('refresh') : null))),
    token(params.get('fast')?.trim()), token(params.get('filter')), token(params.get('recursive')?.toLowerCase()), 0, cursor);
  return {
    cursor, limit, sortBy: by[flags & 7], sortOrder: order(flags), requestedBy, requestedOrder, sort,
    force: !!(flags & 16), fastPage: !!(flags & 32), legacy: !!(flags & 64),
    snapshot: flags & 256 ? params.get('snapshot') || undefined : undefined,
  };
}

export function workerListPolicy(input: {
  sortBy?: string; sortOrder?: string; cursor?: number; limit?: number; snapshot?: string;
}) {
  const api = generationRules();
  const cursor = api.galleryNumber(workerList, 0, Number(input.cursor));
  const limit = api.galleryNumber(workerList, 1, Number(input.limit));
  const flags = api.galleryFlags(workerList, token(input.sortBy), token(input.sortOrder), 0, 0, 0, 0, 0, cursor);
  return {
    cursor, limit, sortBy: by[flags & 7], sortOrder: order(flags), needsNameTies: !!(flags & 512),
    requestedSnapshot: flags & 256 ? String(input.snapshot || '').trim() : '',
  };
}

function searchText(params: URLSearchParams) {
  return (params.get('q') || params.get('query') || '').replace(/\s+/g, ' ').trim();
}

export function simpleSearchPolicy(params: URLSearchParams, suggest = false) {
  const api = generationRules();
  const route = suggest ? suggestions : metadata;
  const text = searchText(params);
  const query = suggest ? text.toLowerCase() : text;
  const flags = api.galleryFlags(route, 0, 0, 0, 0, 0, 0, query.length, 0);
  return { query, eligible: !!(flags & 128), limit: api.galleryNumber(route, 1, Number(params.get('limit'))) };
}

export function metadataWindow(limit: number) {
  const api = generationRules();
  return { size: api.galleryNumber(metadata, 5, limit), batchSize: api.galleryNumber(metadata, 7, 0) };
}

export function editorAlbumSearchPlan(params: URLSearchParams) {
  const requested = Number.parseInt(params.get('limit') || '40', 10);
  const api = generationRules();
  return { limit: api.galleryNumber(7, 1, requested), folderLimit: api.galleryNumber(7, 2, requested),
    imageLimit: api.galleryNumber(7, 3, requested) };
}

export function searchPolicy(params: URLSearchParams, editor = false) {
  const api = generationRules();
  const route = editor ? editorSearch : gallerySearch;
  const query = searchText(params).toLowerCase();
  const requested = folded(params.get('sortBy') || (editor ? 'modified' : null));
  const flags = api.galleryFlags(route, token(requested), token(folded(params.get('sortOrder'))),
    0, 0, 0, 0, query.length, 0);
  const fileLimit = api.galleryNumber(route, 1, Number(params.get('limit')));
  const maxDurationMs = api.galleryNumber(route, 4, Number(params.get('maxMs')));
  return {
    query, eligible: !!(flags & 128), sortBy: editor ? requested : by[flags & 7], sortOrder: order(flags),
    fileLimit, maxDurationMs,
    folderLimit: api.galleryNumber(route, 2, Number(params.get('folderLimit'))),
    maxFolders: api.galleryNumber(route, 3, Number(params.get('maxFolders'))),
    pageSize: api.galleryNumber(route, 5, fileLimit),
    indexedMs: api.galleryNumber(route, 6, maxDurationMs),
    batchSize: api.galleryNumber(route, 7, 0),
  };
}

export function sortValueFor(sortBy: string) {
  const sort = token(sortBy);
  const api = generationRules();
  return (file: { createdMs?: number; modifiedMs?: number; customOrder?: number }) =>
    api.gallerySortValue(sort, file.createdMs ?? 0, file.modifiedMs ?? 0, file.customOrder ?? 0);
}

// The two profiles intentionally batch different inputs. The Gallery
// batches scored candidates, the editor batches original SQL rows. Advance
// offsets by the SQL count even when none of the authorized matches survive.
export async function indexedSearchPages<T>(
  policy: ReturnType<typeof searchPolicy>, elapsed: () => number,
  fetch: (size: number, offset: number) => Promise<T[]>,
  consume: (rows: T[], batches: (rows: T[]) => Iterable<T[]>) => Promise<void>,
  signal?: AbortSignal,
) {
  const api = generationRules();
  const { pageSize, batchSize, indexedMs } = policy;
  let capped = false;
  function* batches(rows: T[]) {
    for (let i = 0; i < rows.length;) {
      signal?.throwIfAborted();
      const end = api.gallerySearchStep(i, i ? elapsed() : 0, indexedMs, batchSize, 0);
      if (end <= i) {
        capped = true;
        return;
      }
      yield rows.slice(i, end);
      i = end;
    }
  }
  let offset = 0;
  for (;;) {
    signal?.throwIfAborted();
    const page = await fetch(pageSize, offset);
    signal?.throwIfAborted();
    if (!page.length) return false;
    await consume(page, batches);
    signal?.throwIfAborted();
    if (capped) return true;
    offset = api.gallerySearchStep(offset, elapsed(), indexedMs, page.length, pageSize);
    if (offset <= 0) return offset < 0;
  }
}

export async function rankedFolders<T extends { path: string }>(rows: T[], limit: number, signal?: AbortSignal) {
  return rankedFallback(rows, row => row.path, limit, signal);
}

const media = ['image', 'image', 'video', 'gif'] as const;
export function inferGalleryMediaType(path: string, fallback: unknown) {
  const kind = token(folded(String(fallback || '')));
  return media[generationRules().galleryOverlay(0, 0, kind, token(extname(path).toLowerCase()))];
}

type WorkerFile = {
  path?: string; relativePath?: string; uid?: string; id?: string; type?: string;
  createdMs?: number; modifiedMs?: number; created?: number; modified?: number; size?: number; customOrder?: number;
};

export async function overlayListingRows(
  policy: ReturnType<typeof listPolicy>, files: WorkerFile[], paths: string[],
  matched: (GalleryIndexedFile | undefined)[], signal?: AbortSignal,
) {
  const api = generationRules();
  const indexedFlags = api.galleryOverlay(policy.sort, 1, 0, 0);
  const stats = !!(indexedFlags & 8);
  const position = !!(indexedFlags & 16);
  const rows = [];
  signal?.throwIfAborted();
  for (let i = 0; i < files.length; i++) {
    if (i && i % 1024 === 0) {
      await new Promise<void>(done => setImmediate(done));
      signal?.throwIfAborted();
    }
    const file = files[i], indexed = matched[i];
    if (indexed) {
      rows.push({
        ...file,
        uid: indexed.uid, path: indexed.path,
        createdMs: stats ? file.createdMs : indexed.createdMs,
        modifiedMs: stats ? file.modifiedMs : indexed.modifiedMs,
        customOrder: position ? file.customOrder : indexed.customOrder,
        size: stats ? file.size : indexed.size,
        type: indexed.type, metadataReady: indexed.metadataReady, metadataFormat: indexed.metadataFormat,
        tags: Array.isArray(indexed.tags) ? indexed.tags : [],
        privacyClass: indexed.privacyClass === 'nsfw' ? 'nsfw' : 'normal',
        width: api.galleryField(0, typeof indexed.width === 'number' ? indexed.width : 0, 0),
        height: api.galleryField(0, typeof indexed.height === 'number' ? indexed.height : 0, 0),
      });
      continue;
    }
    const path = paths[i];
    const uid = String(file?.uid || file?.id || path || '').trim();
    const createdMs = api.galleryField(0, Number(file?.createdMs ?? file?.created ?? 0), 0);
    const modifiedMs = api.galleryField(0, Number(file?.modifiedMs ?? file?.modified ?? 0), createdMs);
    const type = inferGalleryMediaType(path, file?.type);
    rows.push({
      ...file, uid, id: uid, path: path || String(file?.path || file?.relativePath || '').trim(),
      createdMs, modifiedMs, customOrder: api.galleryField(1, Number(file?.customOrder), policy.cursor + i),
      type, tags: [], privacyClass: 'normal', width: 0, height: 0,
    });
  }
  return rows;
}
