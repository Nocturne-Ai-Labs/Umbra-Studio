import type { UmbraPromptWildcardChoice } from '../shared/promptWildcards';
import { runBlood } from './native/BloodSession';
import { CoreError } from './native/CoreError';

type CatalogEntry = { name: string; folder: string; path: string; file: string };
type Wildcard = Omit<CatalogEntry, 'file'> & {
  values: string[];
  source: 'umbra' | 'legacy';
  choices?: UmbraPromptWildcardChoice[];
  structured: boolean;
  generatorDefinition?: Record<string, unknown>;
};

export class PowerPrompterWildcardFiles {
  constructor(private readonly directory: string, private readonly bundled: string) {}

  private call<T>(request: object) {
    return runBlood<T>('wildcard-files', { directory: this.directory, ...request }, { lane: 'wildcards', timeoutMs: 60_000 });
  }

  put(body: object) {
    return this.call<{ path: string; savedAsNewWildcard: boolean }>({ action: 'put', body });
  }

  erase(path: string, byName = false) {
    return this.call<boolean>({ action: byName ? 'erase-name' : 'erase', path });
  }

  async catalog() {
    // ICU ordering determines which legacy alias wins. The native service
    // reads bounded pages and retains the actual filesystem spelling.
    const entries = await this.call<CatalogEntry[]>({ action: 'prepare', bundled: this.bundled });
    entries.sort((a, b) => a.path.localeCompare(b.path));
    const found = new Map<string, Wildcard>();
    for (let index = 0; index < entries.length;) {
      const files = entries.slice(index, index + 128).map(entry => entry.file);
      const page = await this.call<{ consumed: number; rows: Wildcard[] }>({ action: 'page', files });
      if (!Number.isInteger(page.consumed) || page.consumed < 1 || page.consumed > files.length) {
        throw new CoreError('Invalid wildcard catalog page.');
      }
      for (const row of page.rows) if (!found.has(row.name)) found.set(row.name, row);
      index += page.consumed;
    }
    return [...found.values()].sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name));
  }
}
