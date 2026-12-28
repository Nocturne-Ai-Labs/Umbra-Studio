import { mkdir, stat, rmdir, lstat } from 'fs/promises';
import { join, basename, dirname, resolve, relative, sep } from 'path';
import { isInsidePhysicalRoot } from '../CanonicalCandidate';
import { runtimeDrive, runtimeSpelling } from '../native/RuntimePaths';
import { recycleTarget } from '../native/SystemRecycle';
import { moveFileExclusive, moveTreeExclusive } from '../FsTransferCopy';
import { generationRules } from '../native/GenerationRules';
import { runBlood } from '../native/BloodSession';
import type { FsWorkerService } from '../FsWorkerService';
import {
  createGalleryPathAuthorizer, currentGalleryPathPolicy, resolveAllowedExistingGalleryPath, resolveAllowedGalleryPath,
} from '../GalleryPathAccess';

function json(data: any, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers }
  });
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index], index);
    }
  }));
  return results;
}

interface RouteContext {
  ROOT_DIR: string;
  USER_DIR: string;
  corsHeaders: Record<string, string>;
  thumbnailService?: any;
  fsWorkerService?: FsWorkerService;
  getTrashDir?: () => string;
  getExternalRoots?: () => string[];
  resolvePath?: (
    inputPath: string,
    options?: { allowOutsideRoot?: boolean }
  ) => { relativePath: string; fullPath: string } | null;
}

interface TrashMetadata {
  revision: string;
  items: Array<{
    id: string;
    originalPath: string;
    trashPath: string;
    name: string;
    type: 'image' | 'video' | 'folder';
    size: number;
    deletedAt: string;
    expiresAt: string;
  }>;
}

type TrashListItem = TrashMetadata['items'][number] & {
  url?: string;
  thumbnailUrl?: string;
  createdMs?: number;
  modifiedMs?: number;
};

function configuredTrash(context: RouteContext) {
  return resolve(context.getTrashDir?.() ?? join(context.ROOT_DIR, 'User', 'Trash'));
}

async function trashAccess(context: RouteContext) {
  if (currentGalleryPathPolicy()) throw new Error('Path escapes configured roots');
  const storage = configuredTrash(context);
  const [directory, root, user] = await trashStoragePaths(context, storage);
  const error = invalidStorage(directory, root, user);
  if (error || !directory || !root || !user) throw new Error(error || 'Invalid Trash directory.');
  const extras = context.resolvePath ? context.getExternalRoots?.() ?? [] : [];
  const authorize = await createGalleryPathAuthorizer([root, directory, ...extras]);
  const inTrash = await createGalleryPathAuthorizer([directory]);
  return { storage, directory, protected: [root, user], authorize, inTrash };
}

type TrashAccess = Awaited<ReturnType<typeof trashAccess>>;
type WorkspacePath = { relativePath: string; fullPath: string; physical: string };

type StorageContext = Pick<RouteContext, 'ROOT_DIR' | 'USER_DIR'>;

function trashStoragePaths(context: StorageContext, storage: string) {
  return Promise.all([storage, context.ROOT_DIR, context.USER_DIR].map(path =>
    resolveAllowedExistingGalleryPath(path, [path])));
}

export async function validateTrashStorageDirectory(context: StorageContext, storageDir: string): Promise<string | null> {
  const [directory, root, user] = await trashStoragePaths(context, resolve(storageDir));
  return invalidStorage(directory, root, user);
}

// A slow storage probe can be overtaken by another save. Guard every
// section in the original payload, including imports that can also replace
// the theme or prompter. No setting values or filesystem grants are cached.
export function createTrashSettingsGuard() {
  let app = 0, prompter = 0, theme = 0;
  return {
    capture(sections: number) {
      const a = app, p = prompter, t = theme;
      return () => app === a && (!(sections & 2) || prompter === p) && (!(sections & 4) || theme === t);
    },
    published(changes: { appSettings?: unknown; powerPrompterSettings?: unknown; themeSettings?: unknown }) {
      if (changes.appSettings) app++;
      if (changes.powerPrompterSettings) prompter++;
      if (Object.hasOwn(changes, 'themeSettings')) theme++;
    },
  };
}

function invalidStorage(physicalTrash: string | null, physicalRoot: string | null, physicalUser: string | null) {
  if (!physicalTrash || !physicalRoot || !physicalUser
    || dirname(physicalTrash) === physicalTrash
    || isInsidePhysicalRoot(physicalTrash, physicalRoot) || isInsidePhysicalRoot(physicalTrash, physicalUser)) {
    return 'Trash storage path cannot be the app root, User directory, or an ancestor';
  }
  return null;
}

function trashStorage<T>(context: RouteContext, request: {
  action: 'read' | 'revision' | 'guard' | 'restore' | 'schedule' | 'reschedule';
  stamp?: string;
  keys?: string[];
  requested?: string[];
  date?: string;
  paths?: string[];
  expected?: string;
  now?: string;
  days?: number;
  legacy?: string[];
}) {
  return runBlood<T>('trash-storage', { directory: trashConfig(context), ...request });
}

function trashConfig(context: RouteContext) {
  return normalizeRelPath(resolve(context.ROOT_DIR, 'User', 'Config'));
}

function trashTransaction<T>(
  action: 'reserve' | 'stage' | 'undo' | 'inventory' | 'preflight' | 'purge' | 'select' | 'finish' | 'expire',
  context: RouteContext, access: TrashAccess, request: object,
) {
  return runBlood<T>('trash-transaction', {
    action, directory: access.directory, protected: access.protected, config: trashConfig(context), ...request,
  }, action === 'purge' ? { lane: 'purge', timeoutMs: 30 * 60_000 } : { timeoutMs: 120_000 });
}

function loadMetadata(context: RouteContext) {
  return trashStorage<TrashMetadata>(context, { action: 'read' });
}

async function ensureTrashDir(trashDir: string, context: RouteContext) {
  const exists = await stat(trashDir).then(info => info.isDirectory(), (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return false;
  });
  if (!exists) await createTransferDirectory(trashDir, context.fsWorkerService, 'Cannot create Trash folder');
}

// File moves and metadata commits must share the same lock, including cleanup.
const trashTransactions = new Map<string, Promise<void>>();

function withTrashTransaction<T>(context: RouteContext, operation: () => Promise<T>): Promise<T> {
  const key = normalizeFsPathForLock(context.ROOT_DIR);
  const previous = trashTransactions.get(key) || Promise.resolve();
  const result = previous.then(operation);
  const settled = result.then(() => undefined, () => undefined);
  trashTransactions.set(key, settled);
  void settled.then(() => {
    if (trashTransactions.get(key) === settled) trashTransactions.delete(key);
  });
  return result;
}

type TrashRoute = (req: Request, url: URL, context: RouteContext) => Promise<Response>;
const routeIds = { list: 0, retention: 1, stage: 2, restore: 3, empty: 4, permanent: 5, direct: 6, system: 7 } as const;
type TrashInput = { paths?: unknown; items?: unknown; days?: unknown; autoDeleteDays?: unknown; trashAutoDeleteDays?: unknown };
type TrashOperation = (context: RouteContext, input: TrashInput, paths: string[]) => Promise<Response>;

// A client still uploading JSON cannot own the workspace lock. Once an
// operation starts, finish recording its results even if the client leaves.
function trashRoute(name: keyof typeof routeIds, operation: TrashOperation): TrashRoute {
  const route = routeIds[name];
  return async (req, _url, context) => {
    const { trashRequest } = generationRules();
    const state = (phase: number, count = 0) => trashRequest(route, phase, +!!req?.signal?.aborted, count);
    const canceled = () => new Response(null, { status: 499, headers: context.corsHeaders });
    const start = state(0);
    if (start === 499) return canceled();
    let body: TrashInput = {};
    if (start === 1) {
      try { body = await req.json() as TrashInput ?? {}; }
      catch { return state(1) === 499 ? canceled() : json({ error: 'Invalid JSON body' }, 400, context.corsHeaders); }
    }
    const paths = Array.isArray(body.paths) ? body.paths.filter((path): path is string => typeof path === 'string') : [];
    const decision = state(1, paths.length);
    if (decision === 499) return canceled();
    if (decision === 400) return json({ error: 'Paths array required' }, 400, context.corsHeaders);
    return withTrashTransaction(context, async () => {
      if (state(2) === 499) return canceled();
      try { return await operation(context, body, paths); }
      catch (error) {
        const message = error instanceof Error ? error.message : 'Trash operation failed';
        const status = name === 'permanent' && message.toLowerCase().includes('path') ? 400 : 500;
        console.error('[Trash]', name, error);
        return json({ error: message }, status, context.corsHeaders);
      }
    });
  };
}

export const listTrash = trashRoute('list', listTrashUnlocked);
export const updateTrashRetention = trashRoute('retention', updateTrashRetentionUnlocked);
export const deleteToTrash = trashRoute('stage', deleteToTrashUnlocked);
export const restoreFromTrash = trashRoute('restore', restoreFromTrashUnlocked);
export const emptyTrash = removalRoute('empty');
export const permanentlyDelete = removalRoute('permanent');
export const permanentlyDeleteDirect = removalRoute('direct');
export const deleteToSystemTrash = removalRoute('system');

function verifyRevision(context: RouteContext, expected: string, stamp?: string) {
  return trashStorage<string>(context, { action: 'guard', expected, stamp });
}

const normalizeRelPath = (p: string) => runtimeSpelling(String(p || ''), 'slashes');
const TRASH_ROOT = 'User/Trash';
const inFlightTrashDeletes = new Set<string>();

function getLocalDateStamp(date: Date): string {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function normalizeFsPathForLock(fullPath: string): string {
  const normalized = normalizeRelPath(resolve(fullPath));
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

async function resolveWorkspacePath(
  input: string, context: RouteContext, access: TrashAccess,
): Promise<WorkspacePath> {
  const raw = String(input || '');
  if (!raw) throw new Error('Path is required');
  if (raw.includes('\0') || /[\uD800-\uDFFF]/u.test(raw)) throw new Error('Invalid path');
  let fullPath: string;
  let relativePath: string;
  if (context.resolvePath) {
    const resolved = context.resolvePath(raw);
    if (!resolved) throw new Error('Invalid path');
    fullPath = resolve(resolved.fullPath);
    relativePath = normalizeRelPath(resolved.relativePath);
  } else {
    if (runtimeDrive(raw, raw.startsWith('/')) === 1) throw new Error('Absolute paths are not allowed');
    const root = resolve(context.ROOT_DIR);
    fullPath = resolve(root, normalizeRelPath(raw).replace(/^\/+/, ''));
    if (fullPath !== root && !fullPath.startsWith(root + sep)) throw new Error('Path escapes workspace');
    relativePath = normalizeRelPath(relative(root, fullPath));
  }
  if (!relativePath || relativePath === '.') throw new Error('Path cannot target workspace root');
  const physical = await access.authorize(fullPath);
  if (!physical) throw new Error('Path escapes configured roots');
  return { relativePath, fullPath, physical };
}

type RecycleMode = 'stage' | 'permanent' | 'empty' | 'direct' | 'system' | 'expire';
type RecycleItem = {
  index: number; requestedPath: string; path: string; fullPath: string; physical: string; stamp: string;
};
type RecycleFailure = { index: number; path: string; error: string };
type Selection = {
  items: RecycleItem[]; rejected: RecycleFailure[]; revision: string; indexed: boolean; manifest: string; attempts: number[];
};

async function planRecycle(mode: RecycleMode, paths: string[], access: TrashAccess, context: RouteContext, expected?: string, due?: number[]) {
  const items = await mapWithConcurrency(paths, 12, async (input, index) => {
    const requestedPath = mode === 'empty' ? TRASH_ROOT + '/' + input : input;
    try {
      if (mode === 'empty') {
        if (!validTrashLeaf(input)) throw new Error('Invalid Trash entry.');
        const fullPath = join(access.directory, input);
        const physical = await access.inTrash(fullPath);
        if (!physical) throw new Error('Invalid Trash entry.');
        return { index, requestedPath, fullPath, physical, path: requestedPath };
      }
      const { relativePath: path, fullPath, physical } = await resolveWorkspacePath(input, context, access);
      return { index, requestedPath, fullPath, physical, path };
    } catch (error) {
      // The transport accepts only Unicode scalar values. Do not normalize a
      // denied input into a different, potentially valid filesystem path.
      return { index, requestedPath: requestedPath.replace(/[\uD800-\uDFFF]/gu, '\uFFFD'), path: '', fullPath: '', physical: '',
        error: mode !== 'stage' && error instanceof Error ? error.message : 'Invalid path' };
    }
  });
  return trashTransaction<Selection>('select', context, access, {
    mode, items, expected, due, worker: mode !== 'system' && !!context.fsWorkerService,
  });
}

function isTrashItemPath(path: string): boolean {
  return normalizeRelPath(path).startsWith(`${TRASH_ROOT}/`);
}

function validTrashLeaf(leaf: string) {
  return !!leaf && leaf !== '.' && leaf !== '..' && basename(leaf) === leaf && !/[\\/\0]/.test(leaf);
}

async function createTransferDirectory(fullPath: string, worker: FsWorkerService | undefined, failure: string) {
  if (!worker) return mkdir(fullPath, { recursive: true });
  const result = await worker.mkdir({ fullPath });
  if (result?.success === false) throw new Error(result.error || failure);
}

async function ensureDailyTrashFolder(trashDir: string, dateStamp: string, context: RouteContext) {
  const leaf = await runBlood<string>('trash-actions', { action: 'daily', directory: trashDir, name: dateStamp, folder: true });
  if (!validTrashLeaf(leaf)) throw new Error('Invalid Trash destination.');
  const fullPath = join(trashDir, leaf);
  await createTransferDirectory(fullPath, context.fsWorkerService, 'Cannot create Trash folder');
  const snapshot = await lstat(fullPath, { bigint: true });
  if (!snapshot.isDirectory() || !await resolveAllowedGalleryPath(fullPath, [trashDir])) {
    throw new Error('Invalid Trash folder.');
  }
  const current = async () => {
    const now = await lstat(fullPath, { bigint: true }).catch(() => null);
    return !!now?.isDirectory() && snapshot.dev === now.dev && snapshot.ino === now.ino;
  };
  return { leaf, fullPath, current };
}

type DailyFolder = Awaited<ReturnType<typeof ensureDailyTrashFolder>>;

type TrashSchedule = TrashMetadata & { due: number[] };
type LegacyDates = { revision: string; legacy: string[] };

function trashSchedule(context: RouteContext): Promise<TrashSchedule>;
function trashSchedule(context: RouteContext, days: number): Promise<{ updated: number }>;
async function trashSchedule(context: RouteContext, days?: number) {
  const now = new Date();
  const action = days === undefined ? 'schedule' : 'reschedule';
  const request = { action, now: now.toISOString(), days } as const;
  type Result = TrashSchedule | { updated: number };
  const plan = await trashStorage<Result | LegacyDates>(context, request);
  if (!('legacy' in plan)) return plan;

  // Only noncanonical timestamps require the host Date parser. Keep one
  // clock across both calls and reject answers for a superseded manifest.
  const { trashLegacyDate } = generationRules();
  const legacy = plan.legacy.map(date => {
    const result = trashLegacyDate(new Date(date).getTime(), now.getTime(), days ?? 0);
    return days === undefined ? String(result) : new Date(result).toISOString();
  });
  return trashStorage<Result>(context, { ...request, expected: plan.revision, legacy });
}

// Only expire tracked items. Unindexed files may belong to an interrupted move.
async function cleanupTrash(context: RouteContext) {
  try {
    const metadata = await trashSchedule(context);
    const { due } = metadata;
    if (!due.length) return { items: metadata.items };
    const access = await trashAccess(context);
    const { items, revision, manifest, attempts } = await planRecycle(
      'expire', due.map(i => metadata.items[i].trashPath), access, context, metadata.revision, due);
    if (!items.length) return { items: metadata.items };
    const paths: string[] = [];
    for (const index of attempts) {
      const item = items[index];
      // Other instances may extend retention during a slow OS recycle.
      const ready = await trashTransaction<boolean>('preflight', context, access, {
        mode: 'expire', items: [item], expected: revision, manifest,
      });
      if (ready !== true) continue;
      try {
        await sendPathToSystemTrash(item, context);
        paths.push(item.path);
      } catch (error) {
        console.warn('[Trash] Retaining unconfirmed expired item:', error);
      }
    }
    const expired = new Set(await trashTransaction<number[]>('expire', context, access, {
      mode: 'expire', items, expected: revision, paths,
    }));
    return { items: metadata.items.filter((_, index) => !expired.has(index)) };
  } catch (e) {
    console.error('[Trash] Cleanup failed:', e);
    return null;
  }
}

export async function runTrashCleanup(context: RouteContext) {
  return withTrashTransaction(context, async () => (await cleanupTrash(context)) ?? { items: [] });
}

type TrashMedia = { index: number; size: number; createdMs: number; modifiedMs: number; revision: string };

async function enrichTrashList(items: TrashMetadata['items'], context: RouteContext): Promise<TrashListItem[]> {
  if (!items.length) return [];
  // Authorize the physical root once for this read. Each virtual path must
  // still pass the request's Gallery policy and resolve inside this Trash.
  const { inTrash: authorize } = await trashAccess(context);
  const result: TrashListItem[] = items.slice();
  for (let start = 0; start < items.length; start += 256) {
    const paths = await mapWithConcurrency(items.slice(start, start + 256), 24, async item => {
      if (item.type === 'folder') return '';
      try {
        const source = context.resolvePath
          ? context.resolvePath(item.trashPath)
          : { fullPath: resolve(context.ROOT_DIR, item.trashPath), relativePath: item.trashPath };
        if (!source || !isTrashItemPath(source.relativePath)) return '';
        return (await authorize(source.fullPath)) ?? '';
      } catch { return ''; }
    });
    if (!paths.some(Boolean)) continue;
    const media = await runBlood<TrashMedia[]>('trash-inventory', { action: 'media', paths });
    for (const { index, size, createdMs, modifiedMs, revision } of media) {
      const item = items[start + index];
      const path = encodeURIComponent(item.trashPath);
      result[start + index] = {
        ...item, size, createdMs, modifiedMs,
        url: `/api/fs/image?path=${path}&rev=${revision}`,
        thumbnailUrl: `/api/fs/thumbnail?path=${path}&size=small&q=70&rev=${revision}`,
      };
    }
  }
  return result;
}

async function listTrashUnlocked(context: RouteContext) {
  // Reuse the cleaned snapshot. If cleanup lost a revision race or failed,
  // reload the current manifest so the listing never appears empty on error.
  const metadata = (await cleanupTrash(context)) ?? (await loadMetadata(context));
  const items = await enrichTrashList(metadata.items, context);
  return json({ items }, 200, context.corsHeaders);
}

function trashDayInput(value: unknown) {
  // JSON objects can shadow toString and make Number(value) throw.
  try { return Number(value); } catch { return NaN; }
}

async function updateTrashRetentionUnlocked(context: RouteContext, body: TrashInput) {
  const raw = trashDayInput(body.days ?? body.autoDeleteDays ?? body.trashAutoDeleteDays);
  const days = generationRules().trashDays(raw, 1);
  if (!days) return json({ error: 'days must be a positive number' }, 400, context.corsHeaders);

  const { updated } = await trashSchedule(context, days);
  const cleaned = await cleanupTrash(context);
  return json({
    success: true, days, updated, remaining: cleaned?.items.length ?? updated,
  }, 200, context.corsHeaders);
}

type TrashSlot = { leaf: string; error: string };
type StagedItems = {
  items: { trashPath: string; originalPath: string; requestedPath: string; name: string }[];
  failed: { path: string; error: string }[];
  indices: number[];
  warning: string;
};

async function clearTrashPreviews(context: RouteContext, paths: string[]) {
  if (!paths.length || !context.thumbnailService) return;
  try { await context.thumbnailService.clearCacheForPaths(paths); }
  catch (error) { console.warn('[Trash] Thumbnail cache clear warning after move:', error); }
}

// Local fallback only. Capture source identities before asking Blood to
// recheck their original stamps and reserve all names in selection order.
// A conflicting entry created after the reservation is never overwritten.
async function moveLocalTrash(
  items: RecycleItem[], access: TrashAccess, context: RouteContext, folder: DailyFolder,
) {
  const { trashTransfer } = generationRules();
  const { leaf: day, fullPath: directory } = folder;
  const replies = [];
  for (let start = 0; start < items.length; start += 256) {
    const batch = items.slice(start, start + 256);
    const snapshots = await mapWithConcurrency(batch, 12, item =>
      lstat(item.fullPath, { bigint: true }).catch(() => null));
    const reserve = async (pending: RecycleItem[]) => {
      const slots = await trashTransaction<TrashSlot[]>('reserve', context, access, {
        mode: 'stage', day, items: pending,
      });
      if (slots.length !== pending.length) throw new Error('Incomplete Trash name reservation.');
      return slots;
    };
    let slots = await reserve(batch);
    for (const [i, item] of batch.entries()) {
      const { path, fullPath } = item;
      try {
        const source = snapshots[i];
        for (let attempt = 0; ; attempt++) {
          const { leaf, error } = slots[i];
          if (error) throw new Error(error);
          if (!source) throw new Error('Path changed before deletion. Refresh before retrying.');
          if (!validTrashLeaf(leaf)) throw new Error('Invalid Trash destination.');
          const newPath = join(directory, leaf);
          // A bulk reservation can outlive an earlier directory copy.
          // Recheck ctime on pickup as well as the descriptor identity,
          // mode, length and mtime checked by the exclusive mover.
          const [current, authorized, picked] = await Promise.all([
            folder.current(), access.authorize(fullPath), lstat(fullPath, { bigint: true }).catch(() => null),
          ]);
          const samePath = authorized && !relative(authorized, item.physical);
          const observed = +current | (+!!samePath << 1) | (+!!picked << 2) | (+(picked?.ctimeNs === source.ctimeNs) << 3);
          if (!trashTransfer(2, 0, observed)) {
            throw new Error('Path changed before deletion. Refresh before retrying.');
          }
          try {
            if (source.isFile()) await moveFileExclusive(fullPath, newPath, undefined, undefined, source);
            else await moveTreeExclusive(fullPath, newPath, undefined, undefined, source);
            replies.push({ path, success: true, newPath, isDirectory: source.isDirectory(), size: Number(source.size) });
            break;
          } catch (error: any) {
            if (!trashTransfer(1, attempt, +['EEXIST', 'ENOTEMPTY'].includes(error?.code))) throw error;
            slots = slots.slice(0, i).concat(await reserve(batch.slice(i)));
          }
        }
      } catch (error: any) {
        replies.push({ path, success: false, error: error?.message || 'Failed to move to Trash' });
      }
    }
  }
  return replies;
}

async function deleteToTrashUnlocked(context: RouteContext, body: TrashInput, paths: string[]) {
  const { trashDays } = generationRules();
  const rawInputPaths = paths.filter(path => !/[\uD800-\uDFFF]/u.test(path));
  const autoDeleteDays = trashDays(trashDayInput(body.autoDeleteDays), 0);

  const inputPaths = await runBlood<string[]>('trash-actions', { action: 'paths', paths: rawInputPaths });
  if (inputPaths.length === 0) {
    return json({ success: true, count: 0, items: [] }, 200, context.corsHeaders);
  }

  const access = await trashAccess(context);
  const revision = await trashStorage<string>(context, { action: 'revision' });
  await ensureTrashDir(access.storage, context);
  const now = new Date();
  const folder = await ensureDailyTrashFolder(access.directory, getLocalDateStamp(now), context);
  const { leaf: dateFolderName, fullPath: dateFolderDir } = folder;
  const dateFolderRelativePath = normalizeRelPath(join(TRASH_ROOT, dateFolderName));

  const work: RecycleItem[] = [];
  const acquired: string[] = [];
  const selection = await planRecycle('stage', inputPaths, access, context);
  let result: StagedItems = { items: [], failed: [], indices: [], warning: '' };
  try {
    // Different workspaces can share an external root. Claim the native
    // selection synchronously across requests before yielding to the mover.
    for (const source of selection.items) {
      const lockKey = normalizeFsPathForLock(source.fullPath);
      if (inFlightTrashDeletes.has(lockKey)) {
        selection.rejected.push({ index: source.index, path: source.requestedPath, error: 'Path is already being deleted' });
        continue;
      }
      inFlightTrashDeletes.add(lockKey);
      acquired.push(lockKey);
      work.push(source);
    }
    if (work.length) {
      if (!await folder.current()) throw new Error('Trash folder changed. Refresh Trash before retrying.');
      const replies = context.fsWorkerService
        ? (await context.fsWorkerService.move({
          items: work.map(item => ({
            sourcePath: item.path, sourceFullPath: item.fullPath, sourceStamp: item.stamp,
          })),
          destination: dateFolderRelativePath, destinationFullPath: dateFolderDir, transferMode: 'default',
        }))?.results
        : await moveLocalTrash(work, access, context, folder);
      // Check the published entries and commit the manifest from the same
      // native snapshot. Do not replay transfers on a metadata conflict.
      result = await trashTransaction<StagedItems>('stage', context, access, {
        mode: 'stage', day: dateFolderName, now: now.toISOString(), days: autoDeleteDays, expected: revision,
        paths: work.map(item => item.requestedPath), items: work,
        ids: work.map(() => `trash-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`),
        replies: Array.isArray(replies) && await folder.current() ? replies : [],
      });
    }
  } finally {
    for (const lockKey of acquired) inFlightTrashDeletes.delete(lockKey);
  }
  if (!result.items.length && await folder.current()) {
    // A nonempty or replaced directory must never be recursively removed.
    await rmdir(dateFolderDir).catch(() => {});
  }
  const failed = selection.rejected.sort((a, b) => a.index - b.index).map(({ path, error }) => ({ path, error }));
  void clearTrashPreviews(context, result.indices.map(index => work[index].fullPath));
  if (result.warning) console.warn('[Trash] Metadata save warning after delete:', result.warning);
  return json({
    success: !failed.length && !result.failed.length, count: result.items.length,
    items: result.items, failed: failed.concat(result.failed), warning: result.warning || undefined,
  }, 200, context.corsHeaders);
}

type RecoveryPath = WorkspacePath & { entry: string };
type RecoveryOption = RecoveryPath & { fallback: boolean };
type RecoveryRow = {
  option: number;
  kind: 'file' | 'folder' | 'link';
  leaf: string;
  stamp: string;
  bytes: string;
  error: string;
};
type RestoreCandidate = {
  trashPath: string;
  source: RecoveryPath;
  original: RecoveryOption;
  target: string;
  restoredPath: string;
  folder: boolean;
  kind: RecoveryRow['kind'];
  stamp: string;
  bytes: string;
};
type RecoveryDispatch = {
  ready: number[];
  errors: string[];
  moves: { sourcePath: string; sourceFullPath: string; sourceStamp: string; targetFullPath: string }[];
  restoreExact: boolean;
};

// Authorize the final leaf and its parent independently when a linked root
// or leaf was resolved. Moves operate on the directory entry, never its referent.
async function recoveryPath(input: string, context: RouteContext, access: TrashAccess): Promise<RecoveryPath> {
  const path = await resolveWorkspacePath(input, context, access);
  if (!relative(path.fullPath, path.physical)) return { ...path, entry: path.fullPath };
  const parent = await access.authorize(dirname(path.fullPath));
  if (!parent) throw new Error('Path escapes configured roots');
  return { ...path, entry: join(parent, basename(path.fullPath)) };
}

async function planRestore(
  items: Array<{ trashPath: string; originalPath: string }>, failures: Map<string, string>,
  context: RouteContext, access: TrashAccess,
) {
  const sources = await mapWithConcurrency(items, 12, item => recoveryPath(item.trashPath, context, access).catch(() => null));
  type Choice = { index: number; error: string; targets: Array<{ path: string; fallback: boolean }> };
  const { choices, revision } = await trashStorage<{ choices: Choice[]; revision: string }>(context, {
    action: 'restore',
    paths: sources.map(source => source?.relativePath ?? ''),
    keys: sources.map(source => source ? normalizeFsPathForLock(source.entry) : ''),
    requested: items.map(item => item.originalPath),
    date: getLocalDateStamp(new Date()),
  });
  // Keep permission checks bounded and independent while preserving ordering
  // for the single native collision table shared across the entire request.
  const selections = await mapWithConcurrency(choices, 12, async ({ index, error, targets }) => {
    const { trashPath } = items[index];
    const source = sources[index];
    if (error || !source) {
      failures.set(trashPath, error || 'Invalid trash path');
      return null;
    }
    const options: RecoveryOption[] = [];
    for (const { path, fallback } of targets) {
      const original = await recoveryPath(path, context, access).catch(() => null);
      if (original) {
        options.push({ ...original, fallback });
        break;
      }
    }
    return { trashPath, source, options, alternate: targets[1] };
  });
  const valid = selections.filter(item => item !== null);
  // Most originals are usable. Resolve the recovery folder only after the
  // native path policy rules out the original or authorization denied it.
  const primary = valid.filter(({ options, alternate }) => alternate && options[0]?.fallback === false);
  const project = ({ relativePath, physical, entry }: RecoveryOption) => ({ relativePath, physical, entry });
  for (let start = 0; start < primary.length; start += 256) {
    const batch = primary.slice(start, start + 256);
    const needed = await runBlood<number[]>('trash-recovery', {
      action: 'fallback', directory: access.directory, originals: batch.map(item => project(item.options[0])),
    });
    await mapWithConcurrency(needed, 12, async index => {
      const { alternate, options } = batch[index];
      const path = await recoveryPath(alternate.path, context, access).catch(() => null);
      if (path) options.push({ ...path, fallback: alternate.fallback });
    });
  }
  const rows = valid.length ? await runBlood<RecoveryRow[]>('trash-recovery', {
    action: 'plan', directory: access.directory,
    items: valid.map(({ source, options }) => ({
      path: source.relativePath, source: source.entry,
      options: options.map(project),
    })),
  }, { timeoutMs: 120_000 }) : [];
  if (!Array.isArray(rows) || rows.length !== valid.length) throw new Error('Invalid Trash restore plan');
  const planned = await mapWithConcurrency(valid, 12, async ({ trashPath, source, options }, i) => {
    try {
      const { option, leaf, error, kind, stamp, bytes } = rows[i];
      if (error) throw new Error(error);
      const original = options[option];
      if (!original || !stamp || !leaf || leaf === '.' || leaf === '..' || /[\\/\0]/.test(leaf)
        || !['file', 'folder', 'link'].includes(kind)) throw new Error('Invalid Trash restore plan');
      const logical = join(dirname(original.fullPath), leaf);
      const target = join(dirname(original.entry), leaf);
      const authorized = await recoveryPath(context.resolvePath ? logical : relative(context.ROOT_DIR, logical), context, access);
      if (relative(logical, authorized.fullPath) || relative(target, authorized.entry)
        || relative(target, authorized.physical) || authorized.relativePath === TRASH_ROOT || isTrashItemPath(authorized.relativePath)) {
        throw new Error('Invalid restore target path');
      }
      const folder = kind === 'link' ? (await stat(source.entry)).isDirectory() : kind === 'folder';
      return { trashPath, source, original, target, restoredPath: authorized.relativePath, folder, kind, stamp, bytes };
    } catch (error) {
      failures.set(trashPath, error instanceof Error ? error.message : 'Restore failed');
      return null;
    }
  });
  return { revision, candidates: planned.filter(item => item !== null) };
}

async function executeRestore(
  candidates: RestoreCandidate[], context: RouteContext, directory: string, revision: string,
) {
  if (!candidates.length) return { errors: [] as string[], replies: [] as unknown[], worker: false };
  const worker = context.fsWorkerService;
  const manifest = await verifyRevision(context, revision);
  const parents = [...new Set(candidates.map(candidate => dirname(candidate.target)))];
  const blocked = new Map<string, string>();
  await mapWithConcurrency(parents, 8, async fullPath => {
    try {
      await createTransferDirectory(fullPath, worker, 'Cannot create restore folder');
    } catch (error) {
      blocked.set(fullPath, error instanceof Error && error.message || 'Cannot create restore folder');
    }
  });
  // Capture local descriptors before checking the reservation. Exclusive
  // moves compare those same identities again at open and publication.
  const snapshots = worker ? [] : await mapWithConcurrency(candidates, 12, item =>
    lstat(item.source.entry, { bigint: true }).catch(() => null));
  // Bound JSON frames after the global reservation. Finish checking every
  // batch and the manifest before releasing any moves to the worker.
  const plan: RecoveryDispatch = { ready: [], errors: [], moves: [], restoreExact: false };
  for (let start = 0; start < candidates.length; start += 256) {
    const items = candidates.slice(start, start + 256).map(({ source, target, stamp, bytes, kind }) => ({
      path: source.relativePath, source: source.entry, target, stamp, bytes, kind, error: blocked.get(dirname(target)) || '',
    }));
    const batch = await runBlood<RecoveryDispatch>('trash-recovery', {
      action: 'dispatch', directory, items, worker: !!worker,
    }, { timeoutMs: 120_000 });
    if (batch.errors.length !== items.length || batch.errors.some(error => typeof error !== 'string')
      || (worker && batch.moves.length !== batch.ready.length)) throw new Error('Invalid Trash restore confirmation');
    plan.ready.push(...batch.ready.map(i => start + i));
    plan.errors.push(...batch.errors);
    plan.moves.push(...batch.moves);
    plan.restoreExact ||= batch.restoreExact;
  }
  const { ready, errors, moves, restoreExact } = plan;
  if (!ready.length) return { errors, replies: [], worker: false };
  await verifyRevision(context, revision, manifest);
  if (worker) {
    const execution = await worker.move({
      items: moves, destination: '', destinationFullPath: context.ROOT_DIR, transferMode: 'default', restoreExact,
    });
    return { errors, replies: Array.isArray(execution?.results) ? execution.results : [], worker: true };
  } else {
    await mapWithConcurrency(ready, 4, async i => {
      try {
        const { source, target, kind } = candidates[i];
        const observed = snapshots[i];
        if (!observed) throw new Error('Trash item changed during restore. Refresh before retrying.');
        if (kind === 'file') await moveFileExclusive(source.entry, target, undefined, undefined, observed);
        else await moveTreeExclusive(source.entry, target, undefined, undefined, observed);
      } catch (error) { errors[i] = error instanceof Error && error.message || 'Restore failed'; }
    });
  }
  return { errors, replies: [], worker: false };
}

async function restoreFromTrashUnlocked(context: RouteContext, body: TrashInput) {
  // Project just the two strings. Unpaired UTF-16 and arbitrary malformed
  // fields must not break the JSON transport for unrelated valid requests.
  const field = (value: unknown) => typeof value === 'string' && !/[\uD800-\uDFFF]/u.test(value) ? value : '';
  const items = await runBlood<Array<{ trashPath: string; originalPath: string }>>('trash-actions', {
    action: 'requests',
    items: Array.isArray(body?.items) ? body.items.map((item: any) => ({
      trashPath: field(item?.trashPath), originalPath: field(item?.originalPath),
    })) : [],
  });
  if (items.length === 0) {
    return json({ error: 'Items array required' }, 400, context.corsHeaders);
  }

  const failures = new Map<string, string>();
  const access = await trashAccess(context);
  const { revision, candidates } = await planRestore(items, failures, context, access);
  const { errors, worker, replies } = await executeRestore(candidates, context, access.directory, revision);
  const { restored, failed, indices, warning } = await trashTransaction<{
    restored: { trashPath: string; originalPath: string; restoredPath: string; type: 'file' | 'folder'; fallback: boolean }[];
    failed: { trashPath: string; error: string }[];
    indices: number[];
    warning: string;
  }>('undo', context, access, {
    expected: revision, worker, replies, paths: items.map(item => item.trashPath),
    failures: Array.from(failures, ([trashPath, error]) => ({ trashPath, error })),
    undo: candidates.map(({ trashPath, source, original, target, restoredPath, folder, stamp, bytes, kind }, i) => ({
      requested: trashPath, originalPath: original.relativePath, fallback: original.fallback, restoredPath, folder,
      item: { path: source.relativePath, source: source.entry, target, stamp, bytes, kind, error: errors[i], success: !errors[i] },
    })),
  });
  void clearTrashPreviews(context, indices.map(index => candidates[index].source.fullPath));
  if (warning) console.warn('[Trash] Metadata save warning after restore:', warning);
  return json({ success: !failed.length, restored, failed, warning: warning || undefined }, 200, context.corsHeaders);
}

type RemoveMode = 'direct' | 'system' | 'permanent' | 'empty';

async function removeSelection(mode: RemoveMode, requested: string[], context: RouteContext) {
  const access = await trashAccess(context);
  // Pin the index before enumerating a directory or launching any worker.
  // Ordinary removals outside Trash remain usable if the manifest is damaged.
  const { trashRemoval } = generationRules();
  const route = routeIds[mode];
  const source = trashRemoval(route, 0, 0, 0, 0);
  const { paths, revision } = source === 1
    ? await trashTransaction<{ paths: string[]; revision: string }>('inventory', context, access, { mode })
    : source === 2
      ? { revision: await trashStorage<string>(context, { action: 'revision' }), paths: [...new Set(requested)] }
      : { revision: undefined, paths: requested };
  const { items, attempts, rejected, indexed, revision: expected, manifest: stamp } = await planRecycle(mode, paths, access, context, revision);
  const dispatch = trashRemoval(route, 1, items.length, rejected.length, +!!context.fsWorkerService);
  if (dispatch === 400) return json({ error: rejected[0].error }, 400, context.corsHeaders);
  const ready = attempts.map(index => items[index]);
  let replies: unknown[] = [];
  const outcomes: string[] = [];
  if (dispatch === 1 && context.fsWorkerService) {
    if (indexed && ready.length) await verifyRevision(context, expected, stamp);
    const execution = ready.length ? await context.fsWorkerService.delete({
      items: ready.map(({ path, fullPath, stamp }) => ({ path, fullPath, stamp })),
      force: true,
    }) : null;
    if (Array.isArray(execution?.results)) replies = execution.results;
  } else {
    // Verify one OS dispatch group or purge one bounded local batch. An
    // uncertain response affects only its group. Never replay that operation.
    for (let start = 0; start < ready.length; start += dispatch) {
      const work = ready.slice(start, start + dispatch);
      try {
        const action = mode === 'system' ? 'preflight' : 'purge';
        const errors = await trashTransaction<string[]>(action, context, access, {
          mode, items: work, expected, manifest: stamp,
        });
        if (errors.length !== work.length) throw new Error('Incomplete Trash confirmation');
        if (mode === 'system') {
          // The OS adapter verifies the exact source stamp again before
          // starting a utility. An ambiguous recycle is never a permanent delete.
          await Promise.all(work.map(async (item, index) => {
            if (errors[index]) return;
            try { await sendPathToSystemTrash(item, context); }
            catch (error) { errors[index] = error instanceof Error && error.message || 'Deletion failed'; }
          }));
        }
        outcomes.push(...errors);
      } catch (error) {
        const message = error instanceof Error && error.message || 'Deletion was not confirmed.';
        outcomes.push(...work.map(() => message));
      }
    }
  }

  const { body, indices, warning } = await trashTransaction<{ body: object; indices: number[]; warning: string }>(
    'finish', context, access, {
      mode, worker: dispatch === 1, replies, expected, rejected, errors: outcomes,
      items,
    });
  const warnings = new Set<string>();
  if (warning) warnings.add(warning);
  if (context.thumbnailService) {
    await mapWithConcurrency(indices, 8, i => clearDeletedThumbnailCache(items[i].fullPath, context, warnings));
  }
  return json({ ...body, warning: [...warnings].join(' ') || undefined }, 200, context.corsHeaders);
}

function removalRoute(mode: RemoveMode): TrashRoute {
  return trashRoute(mode, (context, _body, paths) => removeSelection(mode, paths, context));
}

async function sendPathToSystemTrash({ fullPath, stamp }: RecycleItem, context: RouteContext) {
  if (!context.fsWorkerService) return recycleTarget({ fullPath, stamp });
  const result = await context.fsWorkerService.systemTrash({ fullPath, stamp });
  if (result?.success !== true) throw new Error(result?.error || 'System trash was not confirmed.');
}

async function clearDeletedThumbnailCache(fullPath: string, context: RouteContext, warnings: Set<string>): Promise<void> {
  try {
    await context.thumbnailService?.clearCache(fullPath);
  } catch (error) {
    warnings.add('Deletion completed, but thumbnail cache cleanup failed. Refresh Gallery; do not repeat the deletion.');
    console.warn('[Trash] Thumbnail cleanup warning after deletion:', error);
  }
}
