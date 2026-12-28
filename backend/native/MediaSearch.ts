import { basename, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { gallerySearchPathKey } from '../../gallery/GallerySearchPathKey';
import { closeBloodLane, runBlood } from './BloodSession';
import { sortValueFor } from './GalleryPolicy';
import { galleryNameCollator } from './GalleryPlan';

type Candidate = { name?: string; path: string; folderPath?: string; tags?: string[]; createdMs?: number; modifiedMs?: number; customOrder?: number };
type Row = { name: string; path?: string; parent?: string; stem?: string; tags?: string[] };
type Match = { index: number; priority: number };
type Mode = 'editor' | 'gallery' | 'text';
const lower = (value: unknown) => String(value || '').toLowerCase();
const clean = (value: string) => value.replace(/\\/g, '/').replace(/\/+$/, '').trim();

async function scorePage<T>(input: T[], query: string, mode: Mode, project: (item: T) => Row, signal?: AbortSignal, shared = '') {
  const hits: Match[] = [];
  signal?.throwIfAborted();
  for (let offset = 0; offset < input.length; offset += 256) {
    const rows = input.slice(offset, offset + 256).map(project);
    const page = await runBlood<Match[]>('search-page', {
      query, mode, rows, shared, contains: query.length >= 3,
    }, { lane: mode });
    signal?.throwIfAborted();
    for (const match of page) hits.push({ index: offset + match.index, priority: match.priority });
  }
  return hits;
}

// Gallery folder names use the token-prefix rule even for two-character
// queries. Gallery paths use the same rule during discovery, but indexed
// files only match inside a whole ancestor path for longer queries.
export async function galleryTextMatches<T>(items: T[], query: string, describe: (item: T) => [string, string?], signal?: AbortSignal, shared = '') {
  const hits = await scorePage(items, query, 'text', item => {
    const [name, path] = describe(item);
    return { name: lower(name), path: lower(path) };
  }, signal, lower(shared));
  return new Set(hits.map(hit => items[hit.index]));
}

export class MediaSearch<T extends Candidate> {
  private readonly scores = new WeakMap<T, number>();
  constructor(
    private mode: Exclude<Mode, 'text'>,
    private query: string,
    private order: { sortBy: string; sortOrder: string; limit: number },
    private signal?: AbortSignal,
  ) {
    this.valueFor = sortValueFor(order.sortBy);
  }
  private readonly valueFor: ReturnType<typeof sortValueFor>;

  async files(items: T[]) {
    const hits = await scorePage(items, this.query, this.mode, file => {
      const tags = Array.isArray(file.tags) ? file.tags.map(value => lower(value).trim()) : [];
      if (this.mode === 'editor') return { name: lower(file.name), path: lower(file.path), tags };
      const folder = clean(file.folderPath || clean(join(file.path, '..')));
      const name = file.name || basename(file.path);
      // Removing an extension can change the contextual lowercase form of Greek sigma.
      const stem = name.includes('Σ') ? lower(name.replace(/\.[^.]+$/, '')) : undefined;
      return { name: lower(name), stem, path: lower(folder), parent: lower(basename(folder)), tags };
    }, this.signal);
    return hits.map(({ index, priority }) => {
      const file = items[index];
      this.scores.set(file, priority);
      return file;
    });
  }

  // Only stat fields change here. Re-indexed records go through files()
  // again because tags, filenames and folder names may have changed.
  refreshed(file: T, stats: Partial<T>): T {
    const next = { ...file, ...stats };
    this.scores.set(next, this.scores.get(file)!);
    return next;
  }

  private readonly lane = randomUUID();
  private sequence = 0;
  private closed = false;
  private locale: T[] = [];
  private visible: T[] = [];
  private keys?: Set<string>;

  get results(): readonly T[] { return this.visible; }
  has(path: string) {
    this.keys ??= new Set(this.visible.map(file => gallerySearchPathKey(file.path)));
    return this.keys.has(gallerySearchPathKey(path));
  }

  private compareLocale(a: T, b: T) {
    const byName = galleryNameCollator.compare(a.name || basename(a.path), b.name || basename(b.path));
    return byName || (this.mode === 'gallery' ? a.path.localeCompare(b.path) : 0);
  }

  // ICU is host-specific. Send only the new page and its insertion points
  // between the retained names. Equal names share a rank, including ties
  // across page boundaries. Blood owns duplicate policy and all ranking.
  private ranks(page: T[], previous: T[]) {
    const indexes = page.map((_, i) => i).sort((a, b) => this.compareLocale(page[a], page[b]));
    const ranks: number[] = [];
    let low = 0;
    for (const [i, index] of indexes.entries()) {
      const file = page[index];
      if (i && this.compareLocale(page[indexes[i - 1]], file) === 0) {
        ranks[index] = ranks[indexes[i - 1]];
        continue;
      }
      let high = previous.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if (this.compareLocale(previous[mid], file) < 0) low = mid + 1;
        else high = mid;
      }
      ranks[index] = low < previous.length && this.compareLocale(previous[low], file) === 0
        ? (low + 1) * 257 : low * 257 + i + 1;
    }
    return ranks;
  }

  async merge(items: T[], reset = false) {
    if (this.closed) throw new Error('Gallery search is closed');
    this.signal?.throwIfAborted();
    const { sortOrder, limit } = this.order;
    for (let offset = 0; offset < items.length || reset; offset += 256) {
      const page = items.slice(offset, offset + 256);
      const previous = reset ? [] : this.locale;
      const ranks = this.ranks(page, previous);
      const rows = page.map((file, i) => {
        const priority = this.scores.get(file);
        if (priority === undefined) throw new Error('Unscored Gallery search result');
        return { key: gallerySearchPathKey(file.path), priority, value: this.valueFor(file), rank: ranks[i] };
      });
      const { display, locale } = await runBlood<{ display: number[]; locale: number[] }>('gallery-search', {
        rows, limit: Math.trunc(limit), descending: sortOrder === 'desc', replace: this.mode === 'editor',
        reset, sequence: this.sequence++,
      }, { lane: this.lane, keepAlive: true });
      this.signal?.throwIfAborted();
      const at = (i: number) => i < previous.length ? previous[i] : page[i - previous.length];
      this.locale = locale.map(at);
      this.visible = display.map(at);
      this.keys = undefined;
      reset = false;
    }
  }

  async close() {
    this.closed = true;
    await closeBloodLane('gallery-search', this.lane);
  }
}
