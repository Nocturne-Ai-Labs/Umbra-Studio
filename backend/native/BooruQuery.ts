import { datasetText } from './DatasetImportRules';
import { generationRules } from './GenerationRules';

const sources = ['danbooru', 'gelbooru', 'e621', 'rule34'] as const;

function provider(name: string) {
  const api = generationRules();
  // One extra unit beyond the longest provider prevents prefix matches.
  const units = datasetText(api, name.slice(0, 9));
  return api.booruQuerySource(units.byteOffset, units.length);
}

export function booruSearchRequest(params: URLSearchParams) {
  const api = generationRules();
  const rawPage = params.get('page');
  const rawLimit = params.get('limit');
  const page = api.booruPagination(0, +!!rawPage, Number(rawPage));
  const limit = api.booruPagination(1, +!!rawLimit, Number(rawLimit));
  if (!page || !limit) return { error: 'Invalid search page or limit' } as const;
  const name = (params.get('source') || '').toLowerCase();
  const source = sources[provider(name)];
  if (!source) return { error: `Unsupported Data Forge source: ${name}` } as const;
  // Preserve quotes and comma-separated metatags such as id:1,2.
  return { source, tags: (params.get('tags') || '').trim(), page, limit } as const;
}

export function booruAutocompleteRequest(params: URLSearchParams) {
  const index = provider((params.get('source') || '').toLowerCase());
  const query = (params.get('query') || '').trim();
  const limit = generationRules().booruAutocomplete(index, query.length);
  if (!limit) return null;
  return { source: sources[index], query, limit };
}
