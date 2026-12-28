import { randomUUID } from 'node:crypto';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { DANBOORU_TAG_CLASSIFIERS } from '../shared/danbooru/tagClassifiers';
import { prepareGenerationRules } from './native/GenerationRules';
import { runBlood } from './native/BloodSession';
import { CoreError } from './native/CoreError';
import { sortLocaleRuns, type PowerPrompterCsvItem as Item } from './powerPrompterCsv';
import { compareCatalogNames, sameCatalogName, catalogSorts, type CatalogSort } from './powerPrompterCatalogSort';

type SearchOptions = {
  scope?: string; cardType?: string; fast?: string | boolean; browse?: string | boolean;
  sort?: string; category?: unknown; classifier?: string; includeExplicit?: string | boolean;
};
type Page = { results: number[]; total: number; hasMore: boolean };
type Order = CatalogSort | 'browse' | 'fast' | '';
const orders: readonly Order[] = ['', '', 'browse', 'fast', ...catalogSorts];
const bit = new Map<string, number>(DANBOORU_TAG_CLASSIFIERS.map(({ id }, i) => [id, 2 ** i]));
const normalized = (value = '') => value.toLowerCase().replace(/_/g, ' ').replace(/^["']|["']$/g, '').replace(/\s+/g, ' ').trim();
const flag = (value?: string | boolean) => value === true || String(value).trim() === '1';

// One resident catalog for all callers. Publish new generations only between
// requests so an in-flight page always refers to its original array.
let tail: Promise<unknown> = Promise.resolve();
let active = '';

export class PowerPrompterCatalog {
  private readonly version = randomUUID();
  private hasLocale = false;
  private hasBrowse = false;

  constructor(readonly index: Item[] = [], private readonly browse: Item[] = []) {}

  private call<T>(request: object) {
    return runBlood<T>('prompt-catalog', { version: this.version, size: this.index.length, ...request },
      { lane: 'catalog', keepAlive: true, timeoutMs: 60_000 });
  }

  private async load() {
    active = '';
    const sourceIds = new Map<string, number>();
    this.hasLocale = this.hasBrowse = false;
    await this.call({ action: 'reset' });
    for (let offset = 0; offset < this.index.length; offset += 512) {
      const sources: { id: string; name: string }[] = [];
      const rows = this.index.slice(offset, offset + 512).map(item => {
        const id = item.sourceId || item.type + ':' + item.source.trim();
        let source = sourceIds.get(id);
        if (source === undefined) {
          source = sourceIds.size;
          sourceIds.set(id, source);
          sources.push({ id, name: item.source });
        }
        const known = Number.isFinite(item.count);
        return {
          tag: item.tag.toLowerCase(), source,
          extra: item.extra?.toLowerCase(), display: item.displayTag?.toLowerCase(), aliases: item.searchAliases?.toLowerCase(),
          category: Number.isSafeInteger(item.category) ? item.category : -1,
          known: known || undefined, posts: known ? item.count : undefined,
          character: item.type === 'character' || undefined, explicit: item.explicit || undefined,
          mask: item.classifiers.reduce((mask, id) => mask | (bit.get(id) ?? 0), 0) || undefined,
        };
      });
      await this.call({ action: 'append', offset, rows, sources });
      await yieldTurn();
    }
    active = this.version;
  }

  preload() {
    if (!this.index.length) return Promise.resolve();
    const operation = tail.then(async () => {
      if (active !== this.version) await this.load();
    });
    tail = operation.catch(() => {});
    return operation;
  }

  private async installOrder(locale: boolean) {
    if (locale) {
      const index = this.index;
      const ranks: number[] = [];
      for (let i = 0; i < index.length; i++) {
        ranks.push(i);
        if (i % 8192 === 8191) await yieldTurn();
      }
      await sortLocaleRuns(ranks, (a, b) => compareCatalogNames(index[a], index[b]));
      for (let offset = 0; offset < ranks.length; offset += 4096) {
        const positions = ranks.slice(offset, offset + 4096).map((id, j) => {
          const previous = ranks[offset + j - 1];
          return id * 2 + +(previous === undefined || !sameCatalogName(index[previous], index[id]));
        });
        await this.call({ action: 'locale', offset, positions });
      }
      this.hasLocale = true;
      return;
    }
    const positions = new Map<Item, number>();
    for (let i = 0; i < this.index.length; i++) {
      positions.set(this.index[i], i);
      if (i % 8192 === 8191) await yieldTurn();
    }
    for (let offset = 0; offset < this.browse.length; offset += 8192) {
      await this.call({ action: 'order', order: 'browse', offset,
        positions: this.browse.slice(offset, offset + 8192).map(item => positions.get(item)),
      });
    }
    this.hasBrowse = true;
  }

  private read<T>(order: Order, csvs: string[], request: object) {
    const operation = tail.then(async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          if (active !== this.version) await this.load();
          if (order === 'browse') {
            if (!this.hasBrowse) await this.installOrder(false);
          } else if (order && order !== 'fast' && !this.hasLocale) await this.installOrder(true);
          return await this.call<T>({ ...request, csvs, order });
        } catch (error) {
          if (attempt || !(error instanceof CoreError) || error.status !== 409) throw error;
          active = ''; // The native session was retired or interrupted.
        }
      }
    });
    tail = operation.catch(() => {});
    return operation;
  }

  async classifiers(csvs: string[], explicit: boolean) {
    if (!csvs.length) return [];
    const counts = await this.read<number[]>('', csvs, {
      action: 'counts', explicit, classifiers: DANBOORU_TAG_CLASSIFIERS.length,
    });
    return DANBOORU_TAG_CLASSIFIERS.map((entry, i) => ({ ...entry, count: counts[i] }))
      .filter(entry => entry.count && (explicit || !entry.explicit));
  }

  async search(query: string, page = 0, limit = 100, csvs: string[] = [], options: SearchOptions = {}) {
    const q = normalized(query);
    // The matching pass strips one more pair of quotes. A quoted empty
    // expression must not turn into a request to browse the entire index.
    const expression = normalized(q);
    const rules = await prepareGenerationRules();
    const sort = catalogSorts.indexOf(String(options.sort) as CatalogSort);
    const mode = rules.catalogQuery(q.length, expression.length, csvs.length, +flag(options.browse), +flag(options.fast), sort);
    if (!mode) return { results: [], total: 0, hasMore: false };
    const order = orders[mode];
    const window = rules.catalogWindow(Number.isFinite(page) ? page : 0, Number.isFinite(limit) ? limit : NaN, this.index.length);
    const card = options.scope?.trim().toLowerCase() === 'all' ? '' : options.cardType?.trim().toLowerCase() || '';
    const category = Number.parseInt(String(options.category), 10);
    const reply = await this.read<Page>(order, csvs, {
      action: 'search', query: expression, start: Math.floor(window / 256), limit: window % 256,
      category: Number.isFinite(category) ? category : -1, card,
      mask: bit.get(options.classifier?.trim() || '') || 0,
      explicit: options.includeExplicit !== false && String(options.includeExplicit).trim() !== '0',
    });
    return { ...reply, results: reply.results.map(index => this.index[index]) };
  }
}
