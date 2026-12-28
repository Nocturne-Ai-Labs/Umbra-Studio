import { generationRules } from './native/GenerationRules';
import { CLASSIFIER_RULES, DANBOORU_TAG_CLASSIFIERS, type DanbooruTagClassifierId } from '../shared/danbooru/tagClassifiers';

export type DanbooruRelatedSuggestion = {
  tag: string;
  cooccurrenceCount: number;
  conditionalPercent: number;
  corpusPostCount: number;
  lift: number;
  score: number;
  classifiers: DanbooruTagClassifierId[];
  explicit: boolean;
};

export type DanbooruRelatedResult = {
  tags: string[];
  corpusPostCount: number;
  matchedPostCount: number;
  sampledPostCount: number;
  truncated: boolean;
  classifier: string;
  suggestions: DanbooruRelatedSuggestion[];
};

export type DanbooruRelatedOptions = {
  tags: string[];
  classifier?: string | null;
  includeExplicit?: boolean;
  limit?: number;
  minimumSupport?: number;
  sampleLimit?: number;
};

// A new reader gets the shared catalog exactly once. Blood compiles it
// with the same matcher used for Data Forge's local tag suggestions.
export function corpusCatalog() {
  const ids = DANBOORU_TAG_CLASSIFIERS.map(entry => entry.id);
  return {
    ids,
    explicitMask: DANBOORU_TAG_CLASSIFIERS.reduce((mask, entry, i) => entry.explicit ? mask + 2 ** i : mask, 0),
    rules: CLASSIFIER_RULES.map(rule => ({
      mask: 2 ** ids.indexOf(rule.id), categories: rule.categories || [0], exact: rule.exact || [],
      patterns: (rule.patterns || []).map(pattern => {
        if (pattern.flags) throw new Error('Unsupported corpus classifier expression ' + pattern);
        return pattern.source;
      }),
    })),
  };
}

let compare: Intl.Collator['compare'] | undefined;
export function corpusLocaleOrder(page: string[]) {
  // Keep this adapter stateless. It returns a stable ICU permutation of
  // one tie, including prior survivors first for equivalent spellings.
  if (!page.length || page.length > 896) throw new Error('Invalid corpus collation page.');
  const collator = compare ??= new Intl.Collator().compare;
  return page.map((_, i) => i).sort((a, b) => collator(page[a], page[b]));
}

// These operations are synchronous. Share one bounded scratch area and
// reconstruct typed views on each use in case another rule grew memory.
const tagChunk = 8192;
let pointer: number | undefined;
function scratch() {
  return pointer ??= generationRules().blood_alloc((tagChunk + 2) * 2, 16);
}

let tagView: Uint16Array | undefined;
export function normalizeTag(value: unknown): string {
  const text = String(value || '').trim().toLowerCase();
  if (!text) return '';
  const rules = generationRules();
  const ptr = scratch();
  if (tagView?.buffer !== rules.memory.buffer) tagView = new Uint16Array(rules.memory.buffer, ptr, tagChunk + 2);
  const units = tagView;
  units[0] = 0;
  let result = '';
  let last = 0;
  for (let start = 0; start < text.length; start += tagChunk) {
    const size = Math.min(text.length - start, tagChunk);
    for (let i = 0; i < size; i++) units[i + 2] = text.charCodeAt(start + i);
    const length = rules.corpusTag(ptr, 2 + size);
    // Most catalog keys are already canonical. Skip allocating a second string.
    if (!start && size === text.length && length === size && units[0] === 1) return text.slice(0, units[1]);
    if (units[1]) last = result.length + units[1];
    result += String.fromCharCode(...units.subarray(2, 2 + length));
  }
  return result.slice(0, last);
}

export function prepareRelatedQuery(options: DanbooruRelatedOptions) {
  const tags = [...new Set((options.tags || []).map(normalizeTag).filter(Boolean))];
  const classifier = String(options.classifier || 'smart').trim().toLowerCase();
  const includeExplicit = options.includeExplicit === true;
  const numbers = [Number(options.limit), Number(options.minimumSupport), Number(options.sampleLimit)];
  const rules = generationRules();
  const ptr = scratch();
  const values = new Float64Array(rules.memory.buffer, ptr, 3);
  values.set(numbers);
  rules.corpusQuery(ptr, values.length);
  return {
    tags, classifier, includeExplicit, limit: values[0], minimumSupport: values[1], sampleLimit: values[2],
  };
}
