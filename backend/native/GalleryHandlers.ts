import type { GalleryDb } from '../../gallery/GalleryDb';
import { gallerySearchPathKey } from '../../gallery/GallerySearchPathKey';
import { generationRules } from './GenerationRules';
import { runtimeSpelling } from './RuntimePaths';

const loopback = (raw: string) => {
  const host = raw.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return host === '127.0.0.1' || host === '::1' || host === 'localhost';
};

export function galleryAccess(req: Request, url: URL, bridgeUrl: string, port: number, token: string) {
  const api = generationRules();
  const origin = String(req.headers.get('origin') || '').trim();
  const referer = String(req.headers.get('referer') || '').trim();
  const delegated = !!token && req.headers.get('x-umbra-gallery-bridge-token') === token;
  const site = String(req.headers.get('sec-fetch-site') || '').trim().toLowerCase();
  const trusted = (value: string, referring = false) => {
    if (!value) return false;
    try {
      const source = new URL(referring ? new URL(value).origin : value);
      const main = new URL(bridgeUrl);
      return !!api.galleryOrigin(+(source.protocol === 'http:' || source.protocol === 'https:'),
        +loopback(source.hostname), +loopback(main.hostname), Number(source.port || 80), port, Number(main.port || 80));
    } catch { return false; }
  };
  const action = api.galleryAdmission(+loopback(url.hostname), +!!origin, +trusted(origin), +delegated,
    +(!origin && !delegated && trusted(referer, true)), +(site === 'same-origin' || site === 'none'), +(req.method === 'OPTIONS'));
  return { allowed: !!action, preflight: action === 2, delegated };
}

export type GalleryBody = Record<string, unknown>;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const waitTurn = () => new Promise<void>(done => setImmediate(done));

export const normalizeGalleryPath = (value: string) => runtimeSpelling(String(value || ''), 'compare').trim();
const lanes = { tree: 0, sidebar: 1, gallery: 2, filmstrip: 3, permissions: 4, upsert: 5, media: 6, metadata: 7, watch: 8 };
export const galleryCapacity = (lane: keyof typeof lanes, threads = 1) => generationRules().galleryCapacity(lanes[lane], threads);
export function galleryPool(lane: Exclude<keyof typeof lanes, 'permissions' | 'upsert'>, threads: number): [number, number] {
  return [galleryCapacity(lane, threads), generationRules().galleryCapacity(lanes[lane] | 16, threads)];
}

export const gallerySearchRoots = (params: URLSearchParams) =>
  params.getAll('root').concat(params.getAll('roots')).flatMap(value => value.split('|'));

export async function galleryRequestPaths(req: Request, url: URL, delegated: boolean, body: GalleryBody | undefined,
  lookup?: (ids: string[]) => Promise<string[]>) {
  const route = url.pathname === '/api/fs/search' ? 1 : url.pathname === '/api/fs/tree-changes' ? 2 : body !== undefined ? 3 : 0;
  const scope = generationRules().galleryScope(+url.pathname.startsWith('/api/fs/'), +delegated,
    +(req.method === 'GET'), +(req.method === 'POST'), route,
    +!!req.headers.get('content-type')?.toLowerCase().startsWith('multipart/form-data'));
  const params = url.searchParams;
  if (!scope) return [];
  if (scope === 1) return params.get('path') ? [params.get('path')!] : [];
  if (scope === 2) return gallerySearchRoots(params);
  if (scope === 3) return params.getAll('path');
  const parsed = scope === 4 ? body : await req.clone().json().catch(() => null) as GalleryBody | null;
  const paths: string[] = [];
  // Local mutation handlers coerce path fields. Validate those spellings
  // too, including nested values that stringify to a filesystem path.
  const append = (value: unknown) => {
    if (typeof value === 'string') paths.push(value);
    else if (scope === 4 && value) paths.push(String(value));
  };
  append(parsed?.path);
  const values = list(parsed?.paths);
  for (let i = 0; i < values.length; i++) {
    if (i && i % 1024 === 0) await waitTurn();
    append(values[i]);
  }
  if (lookup && Array.isArray(parsed?.uids)) {
    const ids = await galleryStrings(parsed.uids, 0);
    for (const path of await lookup(ids)) paths.push(path);
  }
  return paths;
}

export async function galleryPermitted(paths: string[], resolve: (value: string) => string,
  authorize: (path: string) => Promise<string | null>) {
  const step = galleryCapacity('permissions');
  for (let i = 0; i < paths.length; i += step) {
    const batch = paths.slice(i, i + step).map(resolve);
    if (batch.some(value => !value) || !(await Promise.all(batch.map(path => authorize(path)))).every(Boolean)) return false;
  }
  return true;
}

type Mutations = Pick<GalleryDb, 'resolveUidsForPaths' | 'resolveUidsForFolderPaths' | 'reorderFolder' | 'resolveTagTargets' | 'applyTagEdit'>;
type Edit = 'reorder' | 'addTags' | 'setTags';

// Keep JavaScript coercion and UTF-16 trimming. Yield on wide requests
// before opening a write transaction. The DB still owns tag normalization.
export async function galleryStrings(input: unknown, mode: 0 | 1 | 2 | 3 | 4, normalize?: (value: string) => string) {
  const items = list(input);
  const policy = generationRules().galleryInputPolicy(mode, +!!normalize);
  const unique = policy & 2 ? new Set<string>() : null;
  const values: string[] = [];
  for (let i = 0; i < items.length; i++) {
    if (i && i % 1024 === 0) await waitTurn();
    let value = String(items[i] || '');
    if (policy & 1) value = value.trim();
    if (normalize) value = normalize(value);
    if ((!value && !(policy & 4)) || unique?.has(value)) continue;
    unique?.add(value);
    values.push(value);
  }
  return values;
}

export async function galleryEdit(kind: Edit, payload: GalleryBody, db: Mutations,
  directory: (value: string) => Promise<string>, allowed?: (paths: string[]) => Promise<boolean>) {
  let folder = '';
  if (kind === 'reorder') {
    const path = String(payload.path || '').trim();
    if (!path) return { error: 'Missing folder path' };
    folder = await directory(path);
  }
  const mode = kind === 'reorder' ? 3 : kind === 'addTags' ? 1 : 2;
  const paths = mode === 1 ? [] : await galleryStrings(mode === 3 ? payload.orderedPaths : payload.paths, mode, normalizeGalleryPath);
  const direct = await galleryStrings(mode === 3 ? payload.orderedUids : payload.uids, mode);
  const resolved = !paths.length ? [] : mode === 3
    ? await db.resolveUidsForFolderPaths(folder, paths) : await db.resolveUidsForPaths(paths);
  // Local tag edits use their own permissive payload rules. Carry the
  // exact pairs inspected here through the shared writer, including null
  // paths for missing IDs. A move during authorization rejects this edit
  // atomically. A delegated bridge edit retains the existing trusted path.
  const ids = mode === 2 && resolved.length ? [...new Set([...direct, ...resolved])] : direct;
  const checked = mode !== 3 && allowed ? await db.resolveTagTargets(ids) : undefined;
  if (checked && allowed) {
    const targets: string[] = [];
    for (const [, path] of checked) if (path !== null) targets.push(path);
    if (!await allowed(targets)) return { error: 'Access denied', denied: true };
  }
  const tags = mode === 3 ? [] : await galleryStrings(payload.tags, 0);
  const action = generationRules().galleryMutation(mode, direct.length, resolved.length, tags.length);
  if (action <= 4) return { error: [
    'Invalid mutation', 'Missing uids', 'Missing tags', 'Missing uids or paths', 'No valid ordered items resolved for reorder',
  ][action] };
  if (action === 7 || action === 8) {
    const merged = await db.reorderFolder(folder, action === 7 ? resolved : direct);
    return { success: true, folderPath: normalizeGalleryPath(folder), count: merged.length };
  }
  const changed = await db.applyTagEdit(action === 5 ? 'add-tags' : 'set-tags', ids, tags, checked);
  const tagsByUid: Record<string, string[]> = {};
  let count = 0;
  for (const [uid, names] of changed) {
    if (count && count % 1024 === 0) await waitTurn();
    tagsByUid[uid] = Array.isArray(names) ? names : [];
    count++;
  }
  return { success: true, updated: Object.keys(tagsByUid).length, tagsByUid };
}

// Search pages hold at most 256 indexed hits and 64 authorized rows.
// The winner limit is 1200. Scratch is never retained across an await.
let pointer: number | undefined;
const capacity = 8192;
function scratch(size: number) {
  if (size > capacity) throw new Error('Invalid Gallery search page size');
  const api = generationRules();
  pointer ||= api.blood_alloc(capacity * 4, 8);
  if (!pointer) throw new Error('Unable to allocate Gallery search page');
  return { api, ptr: pointer, words: new Uint32Array(api.memory.buffer, pointer, size) };
}
function identities() {
  const ids = new Map<string, number>();
  return (value: string) => {
    const previous = ids.get(value);
    if (previous !== undefined) return previous;
    const next = ids.size;
    ids.set(value, next);
    return next;
  };
}

export function galleryFolderGroups<T extends { folderPath: string }>(files: T[]) {
  if (!files.length) return [];
  const n = files.length;
  const { api, ptr, words } = scratch(n * 4);
  const intern = identities();
  const folders = files.map((file, i) => {
    const key = normalizeGalleryPath(file.folderPath);
    words[i] = intern(key);
    return key;
  });
  const count = api.galleryRows(ptr, words.length, n);
  if (!count) throw new Error('Invalid Gallery search groups');
  const groups: [string, T[]][] = [];
  for (let i = 0; i < count; i++) {
    const head = words[2 * n + i];
    const rows: T[] = [];
    for (let row = head; row; row = words[3 * n + row - 1]) rows.push(files[row - 1]);
    groups.push([folders[head - 1], rows]);
  }
  return groups;
}

export function galleryMatchIndex<T extends { path: string }>(matches: T[]) {
  const identity = identities();
  const key = (path: string) => identity(gallerySearchPathKey(path));
  const initial = matches.map(row => key(row.path));
  return (permitted: { clientPath: string }[], valid: { path: string }[]) => {
    const count = matches.length + permitted.length + valid.length;
    const { api, ptr, words } = scratch(count + matches.length);
    words.set(initial);
    let offset = matches.length;
    for (const row of permitted) words[offset++] = key(row.clientPath);
    for (const row of valid) words[offset++] = key(row.path);
    if (!api.galleryReconcile(ptr, words.length, matches.length, permitted.length, matches.length)) {
      throw new Error('Unexpected path in Gallery search results');
    }
    return {
      stale: permitted.filter((_, i) => words[matches.length + i]).map(row => row.clientPath),
      indexed: valid.map((_, i) => matches[words[matches.length + permitted.length + i] - 1]),
    };
  };
}

export type MissedHit = [uid: string, path: string, signature: string];
export type RetryHints = { retry: MissedHit[]; resume?: MissedHit };

// Hints used by SQL are frozen for the whole traversal. Only the next
// traversal may use the newly selected rows. No paths cross the WASM ABI.
export function galleryRetryHints(previous: RetryHints | undefined, pending: MissedHit[]) {
  let next = previous;
  for (let start = 0; start < pending.length; start += 1024) {
    const prior = next?.retry ?? [];
    const hits = prior.concat(pending.slice(start, start + 1024));
    const n = hits.length;
    const { api, ptr, words } = scratch(4 * n);
    const identity = identities();
    for (let i = 0; i < n; i++) {
      const [uid, path, signature] = hits[i];
      words[i] = identity(path);
      words[n + i] = uid.length + path.length + signature.length;
    }
    const selection = api.galleryRetry(ptr, words.length, prior.length, +!!next?.resume);
    if (!selection) continue;
    if (selection === 1) next = { retry: [], resume: hits[words[3 * n]] };
    else next = { retry: Array.from(words.subarray(3 * n, 3 * n + selection - 1), i => hits[i]) };
  }
  return next;
}

export function galleryMediaStats(stat: { birthtimeMs: number; ctimeMs: number; mtimeMs: number; size: number }) {
  const api = generationRules();
  const field = (id: number) => api.galleryStat(id, stat.birthtimeMs, stat.ctimeMs, stat.mtimeMs, stat.size);
  return { createdMs: field(0), modifiedMs: field(1), size: field(2) };
}

export function galleryFolderDecision(kind: 'browse' | 'mkdir' | 'delete', value: string, missing = false, failures = 0, empty = !value) {
  const name = value.slice(value.lastIndexOf('/') + 1);
  return generationRules().galleryFolder(kind === 'browse' ? 0 : kind === 'mkdir' ? 1 : 2, +empty,
    +(!name || name.includes('\\') || name === '.' || name === '..'), +missing,
    +(value === 'User/Outputs' || value === 'Tools/ComfyUI/output'), failures);
}

export function galleryResultStatus(aborted: boolean, busy: boolean, nativeStatus = 0) {
  return generationRules().galleryResult(+aborted, +busy, nativeStatus);
}
