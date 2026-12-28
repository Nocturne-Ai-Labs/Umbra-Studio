import { extname } from 'node:path';
import type { GalleryInventory } from '../../gallery/NativeGalleryScan';
import { galleryNameCollator } from './GalleryPlan';
import { generationRules } from './GenerationRules';

let pointer: number | undefined;
let bytes: Uint8Array | undefined;

// Only fixed ASCII options and bounded route suffixes cross the ABI.
// Never truncate an unknown option into a recognized one.
function ascii(value: string) {
  if (!value || value.length > 32) return;
  const api = generationRules();
  pointer ||= api.blood_alloc(32, 8);
  if (!pointer) throw new Error('Unable to allocate Gallery format field');
  if (bytes?.buffer !== api.memory.buffer) bytes = new Uint8Array(api.memory.buffer, pointer, 32);
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code > 127) return;
    bytes[i] = code;
  }
  return pointer;
}

const actions = [
  'static', 'changes', 'tree', 'list', 'summary', 'search', 'metadataSearch',
  'thumbnail', 'image', 'metadata', 'mkdir', 'preview', 'delete', 'reorder', 'addTags', 'setTags',
  'health', 'healthDenied', 'bridge', 'api',
] as const;

let routeAddress: number | undefined;

// Forward only a bounded prefix for classification. The host retains the
// complete URL, token, stream and query, including repeated parameters.
export function galleryDispatch(url: URL, method: string, tokenRequired: boolean, delegated: boolean) {
  const path = url.pathname;
  const api = generationRules();
  const length = Math.min(64, path.length);
  routeAddress ||= api.blood_alloc(64, 8);
  if (!routeAddress) throw new Error('Unable to allocate Gallery route field');
  const frame = new Uint8Array(api.memory.buffer, routeAddress, length);
  for (let i = 0; i < length; i++) frame[i] = Math.min(255, path.charCodeAt(i));
  const verb = method === 'GET' ? 1 : method === 'POST' ? 2 : method === 'HEAD' ? 3 : 0;
  const continuation = verb === 1 && url.searchParams.get('snapshot')?.startsWith('fs:');
  const flags = api.galleryDispatch(routeAddress, length, verb, continuation ? 1 : 0, +tokenRequired, +delegated);
  if (flags & 1024) url.pathname = '/api/fs/' + path.slice('/api/gallery-bridge/fs/'.length);
  return {
    action: actions[flags & 31], settings: !!(flags & 32), parseBody: !!(flags & 64),
    editChecks: !!(flags & 128), timed: !!(flags & 256), stream: !!(flags & 512),
  };
}

// Call only after origin admission. Preserve cache dimensions supplied by
// Studio, particularly Vary: Accept-Encoding on forwarded responses.
export function withTrustedCors(req: Request, response: Response): Response {
  const origin = String(req.headers.get('origin') || '').trim();
  if (origin) {
    response.headers.set('Access-Control-Allow-Origin', origin);
    const vary = response.headers.get('Vary');
    if (!vary?.split(',').some(key => key.trim() === '*' || key.trim().toLowerCase() === 'origin')) {
      response.headers.append('Vary', 'Origin');
    }
  }
  return response;
}

function format(value: string) {
  const ptr = ascii(value);
  return ptr === undefined ? 0 : generationRules().galleryFormat(ptr, value.length);
}

const media = [undefined, 'image', 'gif', 'video'] as const;

export function galleryMediaType(path: string) {
  return media[format(extname(path).toLowerCase())];
}

export function normalizeThumbnailFitMode(value: unknown) {
  return format(String(value || '').trim().toLowerCase()) === 4 ? 'contain' : 'cover';
}

export type WorkerLane = 'gallery' | 'filmstrip';

export function normalizeWorkerLane(value: unknown): WorkerLane {
  return format(String(value || '').trim().toLowerCase()) === 5 ? 'filmstrip' : 'gallery';
}

const caches = { summary: 0, tree: 1, metadata: 2, thumbnail: 3, recent: 4 };

export function galleryOverBudget(key: keyof typeof caches, count: number, bytes = 0) {
  return generationRules().galleryCacheState(caches[key], 0, 1, count, bytes) === 2;
}

export function warmPage(cursor: number, folderCount: number, fileCount: number) {
  const flags = generationRules().galleryWarmPage(cursor, folderCount, fileCount);
  return flags ? { folders: (flags >>> 8) & 255, files: flags & 255 } : null;
}

export function warmExpiry(permanent: boolean, now = Date.now()) {
  return generationRules().galleryWarmExpiry(+permanent, now);
}

export function mayWarmMedia(managed: boolean, opened: number, gallery: number, filmstrip: number, now = Date.now()) {
  return !!generationRules().galleryWarmAccess(+managed, opened, now, gallery, filmstrip);
}

// Summary order includes a secondary locale comparison. Warming uses only
// numeric base collation, with ties in directory order. Reuse the summary
// sort, resolving just the requested tied ranks against the original scan.
export async function warmNames(inventory: GalleryInventory, ordered: GalleryInventory['entries']) {
  if (!inventory.warmMedia.length) return [];
  const media: string[] = [];
  for (let i = 0; i < ordered.length; i++) {
    if (ordered[i].kind !== 'folder') media.push(ordered[i].name);
    if ((i + 1) % 8192 === 0) await new Promise<void>(done => setImmediate(done));
  }
  // A group may contain many case, accent and numeric variants. Each
  // requested group gets a shared write cursor. Replay the directory once
  // for all ties, leaving summary order and isolated names untouched.
  const groups = new Map<string, { next: number }>();
  const compare = galleryNameCollator.compare;
  for (const index of inventory.warmMedia) {
    const name = media[index];
    if (name === undefined) throw new Error('Invalid warmup media position');
    if (groups.has(name)) continue;
    let start = index;
    while (start && !compare(media[start - 1], name)) {
      if (--start % 2048 === 0) await new Promise<void>(done => setImmediate(done));
    }
    if (start === index && (index + 1 === media.length || compare(name, media[index + 1]))) continue;
    const group = { next: start };
    for (let i = start; i < media.length && !compare(media[i], name); i++) {
      groups.set(media[i], group);
      if ((i + 1) % 2048 === 0) await new Promise<void>(done => setImmediate(done));
    }
  }
  if (groups.size) {
    for (let i = 0; i < inventory.entries.length; i++) {
      const entry = inventory.entries[i];
      const group = entry.kind === 'folder' ? undefined : groups.get(entry.name);
      if (group) media[group.next++] = entry.name;
      if ((i + 1) % 8192 === 0) await new Promise<void>(done => setImmediate(done));
    }
  }
  return inventory.warmMedia.map(index => media[index]);
}

export function visibleMetadataRows<T>(batch: T[], live: boolean[], count: number, limit: number) {
  const rows: T[] = [];
  for (let offset = 0; offset < batch.length; offset += 16) {
    let present = 0;
    const size = Math.min(batch.length - offset, 16);
    for (let i = 0; i < size; i++) if (live[offset + i]) present |= 1 << i;
    const mask = generationRules().galleryMetadataStep(present, count + rows.length, limit);
    for (let i = 0; i < size; i++) if (mask & (1 << i)) rows.push(batch[offset + i]);
  }
  return rows;
}
