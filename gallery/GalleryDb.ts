import { galleryRetryHints, type MissedHit, type RetryHints } from '../backend/native/GalleryHandlers';
import { generationRules } from '../backend/native/GenerationRules';
import { canReadGalleryMetadata } from '../backend/native/GalleryPolicy';
import { normalizeTag, normalizeTagList, type TagTarget } from '../backend/native/GalleryTags';
import { discardListingIndex, openListingIndex, readListingWindow } from '../backend/native/GalleryListing';
import { runBlood } from '../backend/native/BloodSession';
import { studioBatch } from '../backend/native/StudioBatch';
import { CoreError } from '../backend/native/CoreError';
import { stat } from 'fs/promises';
import { basename, dirname, resolve } from 'path';
import { MetadataParser } from '../backend/MetadataParser';
import { classifyUmbraMediaMetadata, type UmbraPrivacyClass } from '../shared/nsfwPrivacyClassifier';
import { mediaFileRevision } from '../backend/mediaFileRevision';
import { metadataFileRevision } from '../backend/metadataFileRevision';

export type GalleryMediaType = 'image' | 'gif' | 'video';
export type GallerySortBy = 'created' | 'modified' | 'name' | 'custom';
export type GallerySortOrder = 'asc' | 'desc';

export type GalleryFileInput = {
  revision?: string;
  metadataRevision?: string;
  path: string;
  folderPath: string;
  name: string;
  type: GalleryMediaType;
  size: number;
  createdMs: number;
  modifiedMs: number;
};

export type GalleryIndexedFile = {
  uid: string;
  path: string;
  folderPath: string;
  name: string;
  type: GalleryMediaType;
  size: number;
  createdMs: number;
  modifiedMs: number;
  customOrder: number;
  width: number;
  height: number;
  metadataReady: boolean;
  metadataFormat: string | null;
  tags: string[];
  privacyClass: UmbraPrivacyClass;
};

export type GallerySearchSuggestion = {
  type: 'tag' | 'folder';
  label: string;
  detail: string;
  value: string;
};

export type GalleryTagSummaryItem = {
  tag: string;
  count: number;
};

export type GalleryMetadataSearchMatch = {
  uid: string;
  path: string;
  name: string;
  folderPath: string;
  metadataFormat: string | null;
  snippet: string;
};

type MetadataQueueRow = {
  uid: string;
  path: string;
  folderPath: string;
  modifiedMs: number;
  type: GalleryMediaType;
  size: number;
  fileSig: string;
  metadataSourceRevision: string | null;
  requestedRevision?: string;
};



function normalizePath(value: string): string {
  return String(value || '').replace(/\\/g, '/').replace(/\/+$/, '').trim();
}

function normalizeTimestamp(value: number): number {
  return generationRules().galleryIndexNumber(0, value);
}

function searchNumber(field: number, value: number) {
  return generationRules().galleryIndexNumber(field, Number(value));
}

// Keep search and index projections cooperative even with huge imported
// workflows. A single projection preserves the order of the SQL snapshot.
async function projectRows<T>(rows: GalleryRow[], project: (row: GalleryRow, index: number) => T) {
  const result: T[] = [];
  let start = performance.now();
  for (let i = 0; i < rows.length; i++) {
    result.push(project(rows[i], i));
    if (i + 1 < rows.length && performance.now() - start >= 4) {
      await new Promise<void>(done => setImmediate(done));
      start = performance.now();
    }
  }
  return result;
}

let searchBuffer: number | undefined;

export function normalizeMetadataSearchTerms(value: string): string[] {
  const text = String(value || '').toLowerCase();
  const terms = new Set<string>();
  const rules = generationRules();
  const window = 4096;
  searchBuffer ??= rules.blood_alloc((window + 3) * 4, 8);
  const words = new Uint32Array(rules.memory.buffer, searchBuffer, window + 3);
  words[0] = 0;
  for (let offset = 0; offset < text.length; offset += window) {
    const size = Math.min(window, text.length - offset);
    for (let i = 0; i < size; i++) words[i + 3] = text.charCodeAt(offset + i);
    const end = rules.galleryQueryTerms(searchBuffer, size + 3, offset, +(offset + size === text.length));
    for (let i = 1; i < end; i += 2) {
      terms.add(text.slice(words[i], words[i + 1]));
      if (terms.size === 12) return [...terms];
    }
  }
  return [...terms];
}

function escapeSqlLike(value: string): string {
  return String(value || '').replace(/[\\%_]/g, (char) => `\\${char}`);
}

function metadataSearchSnippet(metadataJson: string | null | undefined, terms: string[]): string {
  const raw = String(metadataJson || '');
  if (!raw) return '';
  let text = raw;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const parts = [
      parsed.positive_prompt,
      parsed.negative_prompt,
      parsed.model,
      parsed.sampler,
      parsed.scheduler,
    ].map((entry) => String(entry || '').trim()).filter(Boolean);
    text = parts.length > 0 ? parts.join(' ') : raw;
  } catch {
    text = raw;
  }
  const compact = text.replace(/\s+/g, ' ').trim();
  if (!compact) return '';
  const lower = compact.toLowerCase();
  let first = Infinity;
  for (const term of terms) {
    const pos = lower.indexOf(term);
    if (pos >= 0 && pos < first) first = pos;
    if (!first) break;
  }
  if (first === Infinity) first = 0;
  const { gallerySnippetOffset } = generationRules();
  const start = gallerySnippetOffset(0, first, compact.length);
  const end = gallerySnippetOffset(1, first, compact.length);
  return `${start > 0 ? '...' : ''}${compact.slice(start, end)}${end < compact.length ? '...' : ''}`;
}

function parseMetadata(metadataJson: string | null) {
  if (!metadataJson) return null;
  try {
    return JSON.parse(metadataJson) as Record<string, unknown>;
  } catch { return null; }
}

let sharpPromise: Promise<any> | null = null;
async function readImageDimensions(filePath: string): Promise<{ width: number; height: number }> {
  const BunImage = (globalThis as any)?.Bun?.Image;
  if (typeof BunImage === 'function') {
    try {
      const metadata = await new BunImage(filePath).metadata();
      const width = Math.max(0, Math.trunc(Number(metadata?.width || 0)));
      const height = Math.max(0, Math.trunc(Number(metadata?.height || 0)));
      if (width > 0 && height > 0) return { width, height };
    } catch {
      // Fall through to Sharp for formats Bun.Image cannot inspect.
    }
  }

  try {
    if (!sharpPromise) {
      sharpPromise = import('sharp').then((mod) => mod.default).catch(() => null);
    }
    const sharp = await sharpPromise;
    if (!sharp) return { width: 0, height: 0 };
    const metadata = await sharp(filePath).metadata();
    const width = Math.max(0, Math.trunc(Number(metadata?.width || 0)));
    const height = Math.max(0, Math.trunc(Number(metadata?.height || 0)));
    return { width, height };
  } catch {
    return { width: 0, height: 0 };
  }
}

type GalleryRow = Omit<GalleryIndexedFile, 'width' | 'height' | 'metadataReady' | 'privacyClass'> & MetadataQueueRow & {
  metadataJson: string | null; metadataUpdatedMs: number | null;
};

function uniquePaths(inputs: string[]) {
  return [...new Set(inputs.map(normalizePath).filter(Boolean))];
}

function uniqueIds(inputs: string[]) {
  return [...new Set(inputs.map(value => String(value || '').trim()).filter(Boolean))];
}

function searchRoots(inputs: string[]) {
  const roots = uniquePaths(inputs);
  return process.platform === 'win32' ? roots.map(path => path.toLowerCase()) : roots;
}

type TagRow = [string, string[]];
async function tagMap(rows: TagRow[] | { ids: string[], tags: string[] }) {
  const result = new Map<string, string[]>();
  const list = Array.isArray(rows) ? rows : rows.ids;
  for (let i = 0; i < list.length; i++) {
    if (i && i % 512 === 0) await new Promise<void>(done => setImmediate(done));
    if (Array.isArray(rows)) {
      const [id, tags] = rows[i];
      result.set(id, tags.map(normalizeTag).filter(Boolean));
    } else {
      // The native plan proved every result equals the normalized input.
      result.set(rows.ids[i], rows.tags.slice());
    }
  }
  return result;
}

type TagGroup = [tags: string[], positions: number[]];

async function groupedTagMap(ids: string[], groups: TagGroup[]) {
  // Normalize legacy spellings with ECMAScript Unicode rules once per
  // distinct list. Preserve input insertion order and per-file ownership.
  const slots = new Array<string[]>(ids.length);
  let assigned = 0;
  for (const [raw, positions] of groups) {
    const normalized = raw.map(normalizeTag).filter(Boolean);
    for (const position of positions) {
      if (!Number.isInteger(position) || position < 0 || position >= ids.length || slots[position]) {
        throw new CoreError('Invalid Gallery tag position.');
      }
      slots[position] = normalized;
      if (++assigned % 2048 === 0) await new Promise<void>(done => setImmediate(done));
    }
  }
  if (assigned !== ids.length) throw new CoreError('Incomplete Gallery tag response.');
  const result = new Map<string, string[]>();
  for (const [i, id] of ids.entries()) {
    result.set(id, slots[i].slice());
    if ((i + 1) % 2048 === 0) await new Promise<void>(done => setImmediate(done));
  }
  return result;
}

function indexedMedia(row: GalleryRow, fresh: boolean, request?: (row: GalleryRow) => void): GalleryIndexedFile {
  const metadata = parseMetadata(row.metadataJson);
  const tags = row.tags.map(normalizeTag).filter(Boolean);
  const width = Math.max(0, Math.trunc(Number(metadata?.width || 0)));
  const height = Math.max(0, Math.trunc(Number(metadata?.height || 0)));
  const state = generationRules().galleryRefreshStep(0, +fresh, +(row.metadataUpdatedMs != null),
    row.metadataUpdatedMs ?? 0, row.modifiedMs, width, height);
  if (request && (state & 2) && canReadGalleryMetadata(row.path, row.type)) request(row);
  return {
    uid: row.uid, path: normalizePath(row.path), folderPath: normalizePath(row.folderPath),
    name: row.name, type: row.type, size: row.size,
    createdMs: normalizeTimestamp(row.createdMs), modifiedMs: normalizeTimestamp(row.modifiedMs),
    customOrder: Math.trunc(row.customOrder),
    width, height, metadataReady: !!(state & 1),
    metadataFormat: row.metadataFormat, tags, privacyClass: classifyUmbraMediaMetadata(metadata, tags),
  };
}

// One read snapshot or one commit per small burst. A distinct lane for
// metadata publication keeps background refresh out of the user edit queue.
function galleryLane(directory: string, lane: string, write: boolean) {
  const queue = studioBatch('gallery', write, (commands, bulk, deadline) =>
    runBlood('gallery', { directory, commands, write, windows: process.platform === 'win32' }, {
      lane: bulk && lane === 'gallery-read' ? 'gallery-bulk-read' : lane,
      deadline: write ? deadline : undefined, timeoutMs: 120_000, tryImmediate: true,
    }));
  function request<T>(action: string, payload: unknown) {
    return queue.request<T>({ action, data: JSON.stringify(payload) });
  }
  return { request, drain: queue.drain };
}

type SearchWindow = { hints?: RetryHints; page: Map<string, MissedHit> };

export class GalleryDb {
  private lastCappedSearch?: { key: string; hints: RetryHints };
  private readonly reads: ReturnType<typeof galleryLane>;
  private readonly writes: ReturnType<typeof galleryLane>;
  private readonly refresh: ReturnType<typeof galleryLane>;
  private readonly searches: ReturnType<typeof galleryLane>;
  private readonly metadataQueue = new Map<string, MetadataQueueRow>();
  private readonly metadataActive = new Map<string, MetadataQueueRow>();
  private closed = false;

  constructor(private readonly rootDir: string, options: { quiet?: boolean } = {}) {
    const directory = resolve(rootDir, 'User', 'Config');
    this.reads = galleryLane(directory, 'gallery-read', false);
    this.writes = galleryLane(directory, 'gallery-write', true);
    this.refresh = galleryLane(directory, 'gallery-metadata', true);
    this.searches = galleryLane(directory, 'gallery-search', false);
    if (!options.quiet) console.log('[GalleryDb] Initialized:', resolve(directory, 'GalleryDb.db'));
  }

  async drainWrites() {
    await Promise.all([this.writes.drain(), this.refresh.drain()]);
  }

  close(): void {
    this.closed = true;
    this.lastCappedSearch = undefined;
    this.metadataQueue.clear();
  }

  private read<T>(action: string, payload: unknown) {
    if (this.closed) throw new Error('Gallery database closed');
    return this.reads.request<T>(action, payload);
  }

  private write<T>(action: string, payload: unknown) {
    if (this.closed) throw new Error('Gallery database closed');
    return this.writes.request<T>(action, payload);
  }

  async getFolderMetadataRevision(folderPath: string): Promise<number> {
    return this.closed ? 0 : this.read<number>('metadata-revision', normalizePath(resolve(this.rootDir, folderPath)));
  }

  async upsertFolderFiles(folder: string, inputs: GalleryFileInput[], tags: string[] = []): Promise<GalleryIndexedFile[]> {
    return this.indexPage(folder, inputs, false, tags);
  }

  // Registration-only calls reserve missing positions for a page prefix.
  // They never hydrate or return media and cannot replace existing metadata.
  async indexFolderFiles(folder: string, inputs: GalleryFileInput[], hydrate = true): Promise<GalleryIndexedFile[]> {
    const rows: GalleryIndexedFile[] = [];
    for (let offset = 0; offset < inputs.length; offset += 256) {
      rows.push(...await this.indexPage(folder, inputs.slice(offset, offset + 256), true, [], hydrate));
    }
    return rows;
  }

  private async indexPage(folderPath: string, inputs: GalleryFileInput[], cache: boolean, tags: string[] = [], hydrate = true) {
    const paths = inputs.map(item => normalizePath(item.path));
    const unique = new Map(inputs.map((item, i) => [paths[i], item]));
    unique.delete('');
    if (!unique.size) return [];
    // Keep Unicode folding on the host. Blood normalizes stat facts and
    // validates the entire page before it returns any cached metadata.
    const items = [...unique].map(([path, item]) => ({
      path, folder: normalizePath(item.folderPath), name: item.name, lowerName: item.name.toLowerCase(),
      type: item.type, size: item.size, createdMs: item.createdMs, modifiedMs: item.modifiedMs,
      revision: item.metadataRevision ?? item.revision,
    }));
    if (!hydrate) {
      await this.write('register', { items });
      return [];
    }
    const cached = cache ? await this.read<GalleryRow[] | null>('cache', { folder: normalizePath(folderPath), items }) : null;
    const rows = cached ?? await this.write<GalleryRow[]>('index', { items, tags: normalizeTagList(tags) });
    const media = await projectRows(rows, (row, index) =>
      indexedMedia(row, !cached, entry => this.enqueueMetadataRefresh(entry, items[index].revision)));
    const indexed = new Map(media.map(item => [item.path, item]));
    return paths.filter(Boolean).map(path => indexed.get(path)!);
  }

  async getFolderFilesByPaths(folderPath: string, inputs: string[]): Promise<GalleryIndexedFile[]> {
    const folder = normalizePath(folderPath), paths = uniquePaths(inputs);
    if (!folder || !paths.length) return [];
    const files: GalleryIndexedFile[] = [];
    for (let offset = 0; offset < paths.length; offset += 256) {
      const items = paths.slice(offset, offset + 256).map(path => ({ path }));
      const rows = await this.read<GalleryRow[]>('files', { folder, items });
      for (const row of rows) files.push(indexedMedia(row, false));
    }
    return files;
  }

  async getFolderListingPositions(folderPath: string, paths: string[]): Promise<(number | null)[]> {
    if (!paths.length) return [];
    return this.read<(number | null)[]>('listing-positions', { folder: normalizePath(folderPath), paths });
  }

  async openFolderListingIndex(folderPath: string, paths: string[], descending = false, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const keys = paths.length ? await this.read<number[]>('listing-values', {
      folder: normalizePath(folderPath), paths,
    }) : [];
    signal?.throwIfAborted();
    const linked: { index: number; previous: number }[] = [];
    if (descending) {
      const prior = new Map<number, number>();
      for (let i = 0; i < paths.length; i++) {
        const previous = prior.get(keys[i]);
        if (previous !== undefined && paths[previous].localeCompare(paths[i]) === 0) linked.push({ index: i, previous });
        prior.set(keys[i], i);
      }
    }
    return openListingIndex({
      dirPath: '', clientFolderPath: folderPath, fastPage: false, sortBy: 'custom', sortOrder: descending ? 'desc' : 'asc',
    }, paths.length, { keys, linked, worker: true, signal });
  }

  async getFolderListingOrder(folderPath: string, paths: string[], descending = false): Promise<[number, number][]> {
    if (!paths.length) return [];
    const index = await this.openFolderListingIndex(folderPath, paths, descending);
    try {
      const page = await readListingWindow(index, 0, 0);
      return page.indices.map((ordinal, i) => [ordinal, page.positions[i]]);
    } finally { discardListingIndex(index); }
  }

  async getTagsForUids(inputs: string[]) {
    const ids = uniqueIds(inputs);
    if (ids.length > 256) return groupedTagMap(ids, await this.read<TagGroup[]>('tag-groups', ids));
    return tagMap(ids.length ? await this.read<TagRow[]>('tags', ids) : []);
  }

  // Keep a single bounded set of traversal hints for a repeated query.
  // Freeze the set per traversal so concurrent searches can't shift offsets.
  searchWindow(inputs: string[], query: string) {
    const key = JSON.stringify([inputs, query]);
    const previous = this.lastCappedSearch;
    const hints = previous?.key === key ? previous.hints : undefined;
    const window: SearchWindow = { hints, page: new Map() };
    let next = hints;
    return {
      fetch: (size: number, offset: number) => this.searchFiles(inputs, query, size, offset, window),
      defer: (paths: string[]) => {
        const hits: MissedHit[] = [];
        for (const path of paths) {
          const hit = window.page.get(path);
          if (hit) hits.push(hit);
        }
        next = galleryRetryHints(next, hits);
      },
      finish: (capped: boolean) => {
        if (this.closed || this.lastCappedSearch !== previous) return;
        this.lastCappedSearch = capped && next && next !== hints ? { key, hints: next } : undefined;
      },
    };
  }

  async searchFiles(inputs: string[], queryInput: string, limitInput = 400, offsetInput = 0, window?: SearchWindow): Promise<GalleryIndexedFile[]> {
    const roots = searchRoots(inputs);
    const query = String(queryInput || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!query || !roots.length) return [];
    const hints = window?.hints;
    const rows = await this.searches.request<GalleryRow[]>(hints ? 'retry-search' : 'search', {
      ...hints,
      roots, needle: '%' + escapeSqlLike(query) + '%',
      limit: searchNumber(2, limitInput),
      offset: searchNumber(1, offsetInput),
    });
    window?.page.clear();
    return (await projectRows(rows, row => {
      const file = indexedMedia(row, false);
      window?.page.set(file.path, [row.uid, row.path, row.fileSig]);
      return file;
    })).filter(row => row.path);
  }

  async searchFolderMetadata(folderPath: string, queryInput: string, limitInput = 2000, offsetInput = 0): Promise<GalleryMetadataSearchMatch[]> {
    const folder = searchRoots([folderPath])[0];
    const terms = normalizeMetadataSearchTerms(queryInput);
    if (!folder || !terms.length) return [];
    const rows = await this.searches.request<GalleryRow[]>('metadata-search', {
      folder, snippetOnly: true, needles: terms.map(term => '%' + escapeSqlLike(term) + '%'),
      limit: searchNumber(3, limitInput),
      offset: searchNumber(1, offsetInput),
    });
    return (await projectRows(rows, row => ({
      uid: row.uid, path: normalizePath(row.path), folderPath: normalizePath(row.folderPath),
      name: row.name || basename(row.path), metadataFormat: row.metadataFormat || null,
      snippet: metadataSearchSnippet(row.metadataJson, terms),
    }))).filter(row => row.path);
  }

  async searchSuggestions(inputs: string[], queryInput: string, limitInput = 18): Promise<GallerySearchSuggestion[]> {
    const roots = searchRoots(inputs);
    const query = String(queryInput || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const limit = searchNumber(4, limitInput);
    if (!query || !roots.length) return [];
    const prefix = escapeSqlLike(query) + '%';
    const rows = await this.searches.request<{ tags: [string, number][]; folders: string[] }>('suggest', {
      roots, query, needle: '%' + prefix, prefix, limit: searchNumber(5, limit),
    });
    const suggestions: GallerySearchSuggestion[] = [];
    for (const [raw, count] of rows.tags) {
      const tag = normalizeTag(raw);
      if (tag) suggestions.push({ type: 'tag', label: tag, detail: count + ' tagged media', value: tag });
    }
    for (const value of rows.folders) {
      const path = normalizePath(value);
      if (path) suggestions.push({ type: 'folder', label: basename(path) || path, detail: path, value: path });
    }
    return suggestions.slice(0, limit);
  }

  async tagSummaryForFolders(inputs: string[], limitInput = 300): Promise<GalleryTagSummaryItem[]> {
    const roots = searchRoots(inputs).slice(0, 240);
    if (!roots.length) return [];
    const limit = searchNumber(6, limitInput);
    const rows = await this.searches.request<GalleryTagSummaryItem[]>('tag-summary', { roots, limit });
    return rows.map(row => ({ tag: normalizeTag(row.tag), count: row.count })).filter(row => row.tag && row.count > 0);
  }

  async resolveUidsForPaths(inputs: string[]) {
    const paths = uniquePaths(inputs);
    return paths.length ? this.read<string[]>('uids', { paths }) : [];
  }

  async resolveUidsForFolderPaths(folderPath: string, inputs: string[]) {
    const folder = normalizePath(folderPath), paths = uniquePaths(inputs);
    return folder && paths.length ? this.read<string[]>('uids', { folder, paths }) : [];
  }

  async resolvePathsForUids(inputs: string[]) {
    const ids = uniqueIds(inputs);
    return ids.length ? uniquePaths(await this.read<string[]>('paths', ids)) : [];
  }

  async resolveTagTargets(inputs: string[]) {
    const ids = uniqueIds(inputs);
    return ids.length ? this.read<TagTarget[]>('tag-targets', ids) : [];
  }

  async applyTagEdit(action: 'add-tags' | 'remove-tags' | 'set-tags', uidInputs: string[], tagInputs: string[], checked?: TagTarget[]) {
    const ids = uniqueIds(uidInputs), tags = normalizeTagList(tagInputs);
    if (!ids.length || (!tags.length && action !== 'set-tags')) return new Map<string, string[]>();
    const rows = await this.write<TagRow[] | { ids: string[], tags: string[] }>(action, {
      ids: checked ? undefined : ids, checked, tags, compact: action !== 'remove-tags',
    });
    // Add returns the same normalized view as a tag lookup. Truncating a
    // 48-unit input can leave trailing whitespace after the first trim.
    if (action === 'add-tags' && !Array.isArray(rows)) rows.tags = rows.tags.map(normalizeTag).filter(Boolean);
    return tagMap(rows);
  }

  addTagsToFiles(uids: string[], tags: string[]) { return this.applyTagEdit('add-tags', uids, tags); }
  removeTagsFromFiles(uids: string[], tags: string[]) { return this.applyTagEdit('remove-tags', uids, tags); }
  setTagsForFiles(uids: string[], tags: string[]) { return this.applyTagEdit('set-tags', uids, tags); }

  async removeRecordsForPaths(inputs: string[]) {
    const paths = uniquePaths(inputs);
    return paths.length ? this.write<number>('remove', paths) : 0;
  }

  // Resolve paths and merge custom order in a single revision-checked plan.
  // Null means neither matching paths nor fallback IDs were supplied.
  async reorderSelection(folderPath: string, paths: string[], fallback: string[], legacy: string, output: string) {
    return this.write<number | null>('reorder-selection', {
      folder: normalizePath(folderPath), paths, fallback, legacy, output,
    });
  }

  async reorderFolder(folderPath: string, ordered: string[]) {
    return this.write<string[]>('reorder', { folder: normalizePath(folderPath), ids: uniqueIds(ordered) });
  }

  async transferRecords(mode: 'move' | 'copy', pairs: Array<{ sourcePath: string; targetPath: string }>): Promise<number> {
    type Page = { cursor: string; items: Array<{ uid: string; source: string; target: string }> };
    let changed = 0;
    for (const pair of pairs) {
      const source = normalizePath(pair.sourcePath), target = normalizePath(pair.targetPath);
      let cursor = '';
      do {
        const page: Page = await this.read<Page>('transfer-page', { source, target, cursor });
        if (!page.items.length) break;
        const items = await Promise.all(page.items.map(async row => {
          const name = basename(row.target);
          const item = { ...row, name, lowerName: name.toLowerCase(),
            folder: normalizePath(dirname(row.target)) };
          try {
            const stats = await stat(resolve(this.rootDir, row.target));
            return { ...item, size: stats.size, createdMs: normalizeTimestamp(stats.birthtimeMs), modifiedMs: normalizeTimestamp(stats.mtimeMs) };
          } catch { return item; }
        }));
        changed += await this.write<number>(mode, items);
        cursor = page.cursor;
      } while (cursor);
    }
    return changed;
  }

  // Keep only the revision token and stat fields in the work queue. The
  // native publish compares the same fields again under its writer lock.
  private enqueueMetadataRefresh(row: MetadataQueueRow, requestedRevision?: string) {
    const { uid, path, folderPath, modifiedMs, type, size, fileSig, metadataSourceRevision } = row;
    const active = this.metadataActive.get(uid);
    if (!generationRules().galleryRefreshStep(1, +this.closed, +(active?.fileSig === fileSig),
      +(active?.path === path), +(active?.metadataSourceRevision === metadataSourceRevision),
      +(active?.requestedRevision === requestedRevision), 0)) return;
    this.metadataQueue.set(uid, { uid, path, folderPath, modifiedMs, type, size, fileSig, metadataSourceRevision, requestedRevision });
    this.pumpMetadataQueue();
  }

  private pumpMetadataQueue() {
    const { galleryRefreshStep } = generationRules();
    for (const [uid, row] of this.metadataQueue) {
      const step = galleryRefreshStep(2, +this.closed, this.metadataActive.size, +this.metadataActive.has(uid), 0, 0, 0);
      if (!step) return;
      if (step === 2) continue;
      this.metadataQueue.delete(uid);
      this.metadataActive.set(uid, row);
      void this.processMetadataJob(row).catch(() => {
        // A later listing retries if the file or database is unavailable.
      }).finally(() => {
        this.metadataActive.delete(uid);
        this.pumpMetadataQueue();
      });
    }
  }

  private async processMetadataJob(row: MetadataQueueRow, retry = true): Promise<void> {
    const { galleryRefreshStep } = generationRules();

    const filePath = resolve(this.rootDir, row.path);
    const before = await stat(filePath);
    if (!galleryRefreshStep(3, before.size, row.size, before.mtimeMs, row.modifiedMs, 0, 0)) return;
    const sourceRevision = await metadataFileRevision(filePath, mediaFileRevision(before));
    const parsed = (await MetadataParser.parse(filePath, { throwOnReadError: true })) || {};
    // The video parser already probes encoded dimensions; image decoders cannot read containers.
    const dimensions = row.type === 'video'
      ? { width: Math.max(0, Math.trunc(Number(parsed.width || 0))), height: Math.max(0, Math.trunc(Number(parsed.height || 0))) }
      : await readImageDimensions(filePath);
    const after = await metadataFileRevision(filePath, mediaFileRevision(await stat(filePath)));
    if (!galleryRefreshStep(4, +this.closed, dimensions.width, dimensions.height, +(after === sourceRevision), 0, 0)) return;
    // The parser can alias multi-MiB graphs. Send the effective workflow
    // only once. Blood projects the saved fields before taking the lock.
    const { prompt, umbra_api_workflow, umbra_metadata, umbra_inpaint, umbra_power_prompter, ...metadata } = parsed;
    const reply = await this.refresh.request<true | { current: string | null }>('publish-metadata', {
      uid: row.uid, path: row.path, signature: row.fileSig, previous: row.metadataSourceRevision,
      revision: sourceRevision, modifiedMs: normalizeTimestamp(row.modifiedMs),
      folder: normalizePath(resolve(this.rootDir, row.folderPath)),
      metadata: { ...metadata, ...dimensions, fallback: umbra_power_prompter?.prompt },
    });
    // Re-read the actual sidecar once. Never replay stale parsed bytes with
    // the winning writer's revision or displace a newer queued refresh.
    if (retry && reply !== true && !this.closed && !this.metadataQueue.has(row.uid)) {
      await this.processMetadataJob({ ...row, metadataSourceRevision: reply.current }, false);
    }
  }
}
