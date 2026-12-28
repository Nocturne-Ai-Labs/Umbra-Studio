import { join } from 'node:path';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { closeBloodLane, runBlood } from './native/BloodSession';
import {
  classifyDanbooruTag,
  hasExplicitDanbooruClassifier,
  parseDanbooruTagClassifiers,
  type DanbooruTagClassifierId,
} from '../shared/danbooru/tagClassifiers';

export type PowerPrompterCsvItemType = 'tag' | 'character';

export interface PowerPrompterCsvItem {
  tag: string;
  category: number;
  count?: number;
  extra?: string;
  displayTag?: string;
  searchAliases?: string;
  classifiers: DanbooruTagClassifierId[];
  explicit: boolean;
  source: string;
  sourceId: string;
  type: PowerPrompterCsvItemType;
}

interface CsvPage {
  done: boolean;
  rows: string[][];
  items: {
    tag: string;
    character: boolean;
    category: string;
    count: number;
    classifiers: string;
    extra?: string;
    displayTag?: string;
    searchAliases?: string;
  }[];
}

// Each concurrent load owns a scanner. Never reuse a partially consumed page
// after an error or let another consumer switch the file under its cursor.
class CsvScanner {
  readonly lane = crypto.randomUUID();

  request<T>(request: object) {
    return runBlood<T>('tag-csv', request, { lane: this.lane, keepAlive: true, timeoutMs: 120_000 });
  }

  async *pages(path: string, mode: 'preview' | PowerPrompterCsvItemType) {
    let page = await this.request<CsvPage>({ action: 'open', path, mode });
    while (true) {
      yield page;
      if (page.done) return;
      page = await this.request<CsvPage>({ action: 'next' });
    }
  }
}

export async function withCsvScanner<T>(read: (scanner: CsvScanner) => Promise<T>) {
  const scanner = new CsvScanner();
  try {
    return await read(scanner);
  } finally {
    await closeBloodLane('tag-csv', scanner.lane);
  }
}

// Blood sorts by descending count and original index. Break ties with the
// platform's localeCompare. Large headerless catalogs can be one giant tie,
// so use small stable sorted runs and yield during their merge.
export async function sortLocaleRuns<T>(browse: T[], compare: (a: T, b: T) => number,
  sameGroup?: (a: T, b: T) => boolean) {
  const run = 1024;
  let yielded = 0;
  let comparisons = 0;
  for (let start = 0; start < browse.length;) {
    let end = start + 1;
    if (!sameGroup) end = browse.length;
    else while (end < browse.length && sameGroup(browse[start], browse[end])) {
      if (++end % 8192 === 0) await yieldTurn();
    }
    if (end > start + 1) {
      for (let offset = start; offset < end; offset += run) {
        const batch = browse.slice(offset, Math.min(offset + run, end)).sort(compare);
        for (let i = 0; i < batch.length; i++) browse[offset + i] = batch[i];
        if (offset + run < end) await yieldTurn();
      }
      for (let size = run; size < end - start; size *= 2) {
        for (let left = start; left + size < end; left += size * 2) {
          const mid = left + size;
          const last = Math.min(left + 2 * size, end);
          const first = browse.slice(left, mid);
          let i = 0;
          let j = mid;
          for (let at = left; i < first.length; at++) {
            browse[at] = j === last || compare(first[i], browse[j]) <= 0 ? first[i++] : browse[j++];
            if (++comparisons % 4096 === 0) await yieldTurn();
          }
        }
      }
    }
    start = end;
    if (end - yielded >= 4096) {
      await yieldTurn();
      yielded = end;
    }
  }
}

export function listPowerPrompterCsvFiles(path: string) {
  return runBlood<string[]>('tag-csv', { action: 'list', path }, { lane: 'catalog-list' });
}

export async function loadPowerPrompterCatalog(tagsDir: string, charactersDir: string) {
  const index: PowerPrompterCsvItem[] = [];
  const browse: PowerPrompterCsvItem[] = [];
  await withCsvScanner(async scanner => {
    for (const [dir, mode] of [[tagsDir, 'tag'], [charactersDir, 'character']] as const) {
      for (const source of await listPowerPrompterCsvFiles(dir)) {
        const sourceId = mode + ':' + source.trim();
        for await (const page of scanner.pages(join(dir, source), mode)) {
          for (const row of page.items) {
            const category = row.character ? 4 : Number.parseInt(row.category, 10) || 0;
            let classifiers = row.character ? [] : parseDanbooruTagClassifiers(row.classifiers);
            if (!row.character && !classifiers.length) classifiers = classifyDanbooruTag(row.tag, category);
            const item: PowerPrompterCsvItem = {
              tag: row.tag, category, classifiers, explicit: hasExplicitDanbooruClassifier(classifiers),
              source, sourceId, type: row.character ? 'character' : 'tag',
            };
            if (row.count >= 0) item.count = row.count;
            if (row.extra !== undefined) item.extra = row.extra;
            if (row.displayTag) item.displayTag = row.displayTag;
            if (row.searchAliases) item.searchAliases = row.searchAliases;
            index.push(item);
          }
        }
      }
    }
    while (browse.length < index.length) {
      const positions = await scanner.request<number[]>({ action: 'browse' });
      if (!positions.length) throw new Error('Incomplete CSV browse index.');
      for (const position of positions) browse.push(index[position]);
    }
  });
  await sortLocaleRuns(browse, (a, b) => a.tag.localeCompare(b.tag), (a, b) => a.count === b.count);
  return { index, browse };
}
