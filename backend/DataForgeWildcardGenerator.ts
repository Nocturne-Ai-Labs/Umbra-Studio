import { generationRules } from './native/GenerationRules';
import { closeBloodLane, runBlood } from './native/BloodSession';
import { CoreError } from './native/CoreError';
import { stat } from 'node:fs/promises';
import {
  DANBOORU_TAG_CLASSIFIERS,
  CLASSIFIER_RULES,
  type DanbooruTagClassifierId,
} from '../shared/danbooru/tagClassifiers';

export interface DataForgeWildcardTag {
  tag: string;
  category: number;
  postCount: number | null;
  classifiers: DanbooruTagClassifierId[];
  explicit: boolean;
  source: 'danbooru' | 'local';
}

export interface DataForgeWildcardClassifierSummary {
  id: DanbooruTagClassifierId;
  label: string;
  description: string;
  explicit: boolean;
  count: number;
}

export interface DataForgeWildcardTagRef {
  tag: string;
  postCount?: number | null;
  category?: number;
  kind?: 'tag' | 'natural' | 'auto';
}

export interface DataForgeWildcardOption {
  id?: string;
  tags?: DataForgeWildcardTagRef[] | string[] | string;
  chance?: number;
  enabled?: boolean;
}

export interface DataForgeWildcardGroup {
  id?: string;
  name?: string;
  enabled?: boolean;
  required?: boolean;
  progressive?: boolean;
  options?: DataForgeWildcardOption[];
}

export interface DataForgeWildcardGenerateRequest {
  baseTags?: DataForgeWildcardTagRef[] | string[] | string;
  groups?: DataForgeWildcardGroup[];
  forbiddenTags?: string[] | string;
  count?: number;
  seed?: number;
  maxTagsPerLine?: number;
  prioritizePostCounts?: boolean;
}

export interface DataForgeWildcardGeneratedRow {
  value: string;
  score: number;
  chance: number;
  minimumPostCount: number | null;
  knownPostCountTags: number;
}

export interface DataForgeWildcardGenerateResult {
  rows: DataForgeWildcardGeneratedRow[];
  values: string[];
  requestedCount: number;
  generatedCount: number;
  possibleCombinations: number;
  seed: number;
  warnings: string[];
  audit: {
    unique: boolean;
    maximumTagsPerLine: number;
    unknownPostCountTags: string[];
    groupsUsed: number;
  };
}

export const DATA_FORGE_WILDCARD_MAX_COUNT = 10_000;

// Preserve JS number conversion at the transport boundary. Blood chooses
// defaults, missing values and the sign of saturated non-finite limits.
let forgePointer: number | undefined;
function forgeKind(kind: unknown, namesOnly: boolean) {
  const rules = generationRules();
  forgePointer ??= rules.blood_alloc(16, 16);
  const value = typeof kind === 'string' && kind.length <= 7 ? kind : '';
  const units = new Uint16Array(rules.memory.buffer, forgePointer, 7);
  for (let i = 0; i < value.length; i++) units[i] = value.charCodeAt(i);
  return rules.forgeKind(forgePointer, value.length, +namesOnly);
}

function numberOrNull(value: unknown): number | null {
  const blank = value == null || !String(value).trim();
  const n = generationRules().forgeNumber(blank ? 0 : Number(value), NaN, 1, +blank);
  return Number.isNaN(n) ? null : n;
}

function numberOrDefault(value: unknown, fallback: number) {
  return generationRules().forgeNumber(Number(value), fallback, 0, 0);
}

function source(value: unknown, namesOnly = false) {
  if (!Array.isArray(value)) return { text: String(value || '') };
  return { items: value.map(raw => {
    if (!raw || typeof raw !== 'object') return { text: String(raw || '') };
    const mode = forgeKind(namesOnly ? '' : raw.kind, namesOnly);
    if (mode === 3) return { text: String(('tag' in raw ? raw.tag : raw) || '') };
    const kind = mode === 1 ? 'auto' : mode === 2 ? 'natural' : '';
    return { text: String((kind ? raw.tag : raw.tag ?? raw) || ''), kind, count: numberOrNull(raw.postCount) };
  }) };
}

interface SearchHit {
  tag: string;
  category: number;
  count: number;
  mask: number;
  group: number;
}

interface SearchPage { rows: SearchHit[]; ties: string[][]; offset: number; ready: boolean }
interface CatalogState { totals: number[]; safe: number[]; folds: string[] }
interface Catalog {
  path: string;
  stamp: string;
  version: string;
  totals: number[];
  safe: number[];
}

const searchAction = 'tag-search';
const searchLane = 'catalog';
const classifierBits = new Map(DANBOORU_TAG_CLASSIFIERS.map(({ id }, index) => [id, 2 ** index]));
const explicitMask = DANBOORU_TAG_CLASSIFIERS.reduce((mask, entry) =>
  entry.explicit ? mask | classifierBits.get(entry.id)! : mask, 0);
let loaded: Catalog | undefined;
let searchQueue: Promise<void> = Promise.resolve();

const ids = DANBOORU_TAG_CLASSIFIERS.map(({ id }) => id);
let rules: unknown[] | undefined;

function compileRules() {
  return runBlood<unknown[]>('forge-policy', {
    action: 'compile',
    rules: CLASSIFIER_RULES.map(rule => ({
      mask: classifierBits.get(rule.id), categories: rule.categories || [0], exact: rule.exact || [],
      patterns: (rule.patterns || []).map(pattern => {
        if (pattern.flags) throw new Error('Unsupported Data Forge classifier expression ' + pattern);
        return pattern.source;
      }),
    })),
  });
}

function sendSearch<T>(payload: object) {
  return runBlood<T>(searchAction, payload, { lane: searchLane, keepAlive: true, timeoutMs: 120_000 });
}

// One private scalar per UTF-16 surrogate, even for a lone high surrogate
// left by slicing a tag at unit 180. Literal supplementary characters are
// always encoded too, so the transport is reversible.
function searchKey(value: string) {
  return value.toLowerCase().replace(/[\ud800-\udfff]/g, unit => String.fromCodePoint(0xf0000 + unit.charCodeAt(0) - 0xd800));
}

function spelling(value: string) {
  return value.replace(/[\u{f0000}-\u{f07ff}]/gu, unit => String.fromCharCode(unit.codePointAt(0)! - 0xf0000 + 0xd800));
}

let labelPointer: number | undefined;
let labels: Uint32Array | undefined;
function entry(hit: SearchHit, source: DataForgeWildcardTag['source']): DataForgeWildcardTag {
  const remote = source === 'danbooru';
  const api = generationRules();
  labelPointer ??= api.blood_alloc(32 * 4, 16);
  if (!labels || labels.buffer !== api.memory.buffer) labels = new Uint32Array(api.memory.buffer, labelPointer, ids.length);
  const flags = api.forgeLabels(labelPointer, labels.length, hit.mask, explicitMask, hit.count, hit.category, +remote, +!!hit.group);
  const classifiers = new Array<DanbooruTagClassifierId>(flags >>> 3);
  for (let i = 0; i < classifiers.length; ++i) classifiers[i] = ids[labels[i]];
  return {
    tag: spelling(hit.tag), category: flags & 4 ? Infinity : hit.category,
    postCount: flags & 2 ? null : hit.count,
    classifiers,
    explicit: !!(flags & 1), source,
  };
}

async function fileVersion(path: string) {
  const file = await stat(path, { bigint: true });
  return [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join(':');
}

async function openCatalog(path: string, stamp: string): Promise<Catalog> {
  const version = crypto.randomUUID();
  rules ??= await compileRules();
  let reply = await sendSearch<CatalogState>({
    action: 'open', version, path, ids, explicitMask, rules,
  });
  let offset = 0;
  while (reply.folds.length) {
    const keys = reply.folds.map(tag => searchKey(spelling(tag)));
    reply = await sendSearch<CatalogState>({ action: 'fold', version, offset, keys });
    offset += keys.length;
  }
  return { path, stamp, version, totals: reply.totals, safe: reply.safe };
}

// Serialize the full native operation, including all continuation pages.
// Never hold this queue over network I/O. A replacement during ingestion or
// a lost worker discards the entire operation and gets one fresh snapshot.
const catalogActions = ['propagate', 'reuse', 'open', 'commit', 'retry', 'conflict', 'retire', 'fail'] as const;
function withCatalog<T>(path: string, signal: AbortSignal | undefined, read: (catalog: Catalog) => Promise<T>) {
  const task = searchQueue.then(async () => {
    const api = generationRules();
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      const stamp = await fileVersion(path);
      try {
        const acquire = catalogActions[api.forgeCatalogStep(0, +(loaded?.path === path), +(loaded?.stamp !== stamp), 0, attempt)];
        const catalog = acquire === 'reuse' ? loaded! : await openCatalog(path, stamp);
        signal?.throwIfAborted();
        const result = await read(catalog);
        signal?.throwIfAborted();
        const action = catalogActions[api.forgeCatalogStep(1, 0, +(stamp !== await fileVersion(path)), 0, attempt)];
        if (action === 'commit') {
          loaded = catalog;
          return result;
        }
        if (action !== 'retry') throw new CoreError('The tag catalog is changing. Try again.', 409);
        loaded = undefined;
      } catch (error) {
        signal?.throwIfAborted();
        const status = error instanceof CoreError ? error.status : 0;
        const changed = !status && stamp !== await fileVersion(path);
        const action = catalogActions[api.forgeCatalogStep(2, 0, +changed, status, attempt)];
        if (action === 'propagate') throw error;
        loaded = undefined;
        await closeBloodLane(searchAction, searchLane);
        if (action !== 'retire') throw error;
      }
    }
  });
  searchQueue = task.then(() => {}, () => {});
  return task;
}

interface ForgeReply {
  folds: string[];
  inspections: { hit: SearchHit; key: string; query: QueryPlan }[];
  plan: object | null;
  rows: SearchHit[];
  next: number;
  issue: string;
}

// Resolve against the retained catalog without sending all catalog hits
// through JS. Capital sigma alone needs contextual casing from the host.
async function resolveForge(catalog: Catalog, signal: AbortSignal | undefined, action: string, body: object, filter: object = {}) {
  const folds: { tag: string; key: string }[] = [];
  for (;;) {
    signal?.throwIfAborted();
    const reply = await sendSearch<ForgeReply>({
      action, version: catalog.version, forge: { ...body, folds }, ...filter,
    });
    if (!reply.folds.length) {
      if (reply.issue) throw new Error(spelling(reply.issue));
      return reply;
    }
    for (const tag of reply.folds) folds.push({ tag, key: searchKey(spelling(tag)) });
  }
}

interface QueryPlan {
  params: string;
  query: string;
  local: string;
  limit: number;
  category: number | null;
  mask: number;
  batch: number;
  offline: boolean;
}

let summaryPointer: number | undefined;
function summarize(counts: number[], includeExplicit: boolean) {
  const rules = generationRules();
  if (counts.length > 32) throw new Error('Invalid Data Forge classifier count.');
  summaryPointer ??= rules.blood_alloc(32 * 8, 16);
  const data = new Float64Array(rules.memory.buffer, summaryPointer, counts.length);
  data.set(counts);
  const mask = rules.forgeSummary(data.byteOffset, data.length, explicitMask, +includeExplicit);
  return DANBOORU_TAG_CLASSIFIERS.flatMap((entry, i) => mask & (2 ** i) ? [{ ...entry, count: counts[i] }] : []);
}

// Native accounting excludes the small JSON envelope and four decimal
// values per row. Only a near-limit result needs JS decimal lengths. Never
// allocate a second serialized copy of a multi-megabyte response here.
function checkResponseSize(result: DataForgeWildcardGenerateResult, arrayBytes: number) {
  const header = { ...result, values: [], rows: [], audit: { ...result.audit, unknownPostCountTags: [] } };
  const rules = generationRules();
  let bytes = arrayBytes + Buffer.byteLength(JSON.stringify(header), 'utf8');
  const decision = rules.forgeBudget(bytes, result.rows.length);
  if (decision === 1) return;
  if (decision === 2) {
    for (const row of result.rows) {
      bytes += String(row.score).length + String(row.chance).length
        + String(row.minimumPostCount).length + String(row.knownPostCountTags).length;
    }
    if (rules.forgeBudget(bytes, 0) === 1) return;
  }
  throw new Error('Generated wildcard output exceeds 8 MiB. Reduce Output Lines or content length.');
}

function localSuggestions(
  path: string, plan: QueryPlan, includeExplicit: boolean, signal?: AbortSignal,
): Promise<DataForgeWildcardTag[]> {
  const { limit, category, mask } = plan;
  const request = { query: searchKey(spelling(plan.local)), limit, category: category ?? -1, mask, includeExplicit };
  return withCatalog(path, signal, async ({ version }) => {
    let page = await sendSearch<SearchPage>({ ...request, action: 'search', version });
    // The native catalog owns all hits and cutoffs. Supply only stable ICU
    // permutations of the requested spelling groups, including duplicates.
    while (!page.ready) {
      signal?.throwIfAborted();
      const order = page.ties.map(tie => {
        const names = tie.map(spelling);
        return names.map((_, i) => i).sort((a, b) => names[a].localeCompare(names[b]));
      });
      page = await sendSearch<SearchPage>({ action: 'rank', version, offset: page.offset, order });
    }
    return page.rows.map(hit => entry(hit, 'local'));
  });
}

export async function searchDataForgeWildcardTags(options: {
  csvPath: string;
  signal?: AbortSignal;
  query: string;
  limit?: number;
  category?: number | null;
  classifier?: string | null;
  includeExplicit?: boolean;
  authorization?: string;
  fetcher?: typeof fetch;
}): Promise<DataForgeWildcardTag[]> {
  options.signal?.throwIfAborted();
  const includeExplicit = options.includeExplicit !== false;
  const plan = await runBlood<QueryPlan>('forge-policy', {
    action: 'query', query: String(options.query || ''), ids, includeExplicit,
    category: numberOrNull(options.category), classifier: String(options.classifier || ''),
    limit: numberOrDefault(options.limit, 20),
  });
  return executeQuery(options, plan, includeExplicit);
}

async function executeQuery(
  options: { csvPath: string; signal?: AbortSignal; authorization?: string; fetcher?: typeof fetch },
  plan: QueryPlan, includeExplicit: boolean,
): Promise<DataForgeWildcardTag[]> {
  options.signal?.throwIfAborted();
  if (plan.offline) return localSuggestions(options.csvPath, plan, includeExplicit, options.signal);
  const { category, limit } = plan;
  const query = spelling(plan.query);
  const request = { query: searchKey(query), category: category ?? -1, limit };
  const cached = await withCatalog(options.csvPath, options.signal, ({ version }) =>
    sendSearch<SearchPage>({ ...request, action: 'remote-cache', version }));
  if (cached.ready) return cached.rows.map(hit => entry(hit, 'danbooru'));

  const fetcher = options.fetcher || fetch;
  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'UmbraStudio/1.0 (Data Forge Wildcard Generator)',
    };
    if (options.authorization) headers.Authorization = options.authorization;
    const response = await fetcher(`https://danbooru.donmai.us/tags.json?${plan.params}`, {
      headers,
      signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`Danbooru tag lookup failed with ${response.status}.`);
    const payload = await response.json() as unknown;
    const remote = Array.isArray(payload) ? payload : [];
    if (remote.length) {
      const rows = await withCatalog(options.csvPath, options.signal, async current => {
        let offset = 0;
        for (;;) {
          const page = remote.slice(offset, offset + plan.batch).map(row => ({
            name: String(row?.name || ''), category: Number(row?.category), count: numberOrDefault(row?.post_count, 0),
          }));
          const reply = await resolveForge(current, options.signal, 'forge-remote', { remote: page }, {
            ...request, offset, total: remote.length,
          });
          if (!reply.next) return reply.rows;
          offset = reply.next;
        }
      });
      if (rows.length) return rows.map(hit => entry(hit, 'danbooru'));
    }
  } catch {
    options.signal?.throwIfAborted();
    // The local catalog remains useful when Danbooru is offline or rate limited.
  }
  return localSuggestions(options.csvPath, plan, includeExplicit, options.signal);
}

export async function listDataForgeWildcardClassifiers(options: {
  csvPath: string;
  signal?: AbortSignal;
  includeExplicit?: boolean;
}): Promise<DataForgeWildcardClassifierSummary[]> {
  options.signal?.throwIfAborted();
  const includeExplicit = options.includeExplicit !== false;
  const counts = await withCatalog(options.csvPath, options.signal, async catalog => includeExplicit ? catalog.totals : catalog.safe);
  return summarize(counts, includeExplicit);
}

export async function generateDataForgeWildcard(options: {
  csvPath: string;
  signal?: AbortSignal;
  request: DataForgeWildcardGenerateRequest;
}): Promise<DataForgeWildcardGenerateResult> {
  options.signal?.throwIfAborted();
  const request = options.request || {};
  const groups = Array.isArray(request.groups) ? request.groups : [];
  const fit = await runBlood<{ count: number; groups: number[]; maxOptions: number }>('forge-policy', {
    action: 'fit', count: Number(request.count), enabled: groups.map(group => group?.enabled !== false),
  });
  if (!fit.count) {
    throw new Error(`Output Lines cannot exceed ${DATA_FORGE_WILDCARD_MAX_COUNT.toLocaleString()}.`);
  }
  // Only hand the resolved plan to the sampling lane after the file
  // version has been verified. Sampling never monopolizes the catalog.
  const { plan } = await withCatalog(options.csvPath, options.signal, catalog =>
    resolveForge(catalog, options.signal, 'forge-input', {
      count: fit.count, seed: numberOrDefault(request.seed, 1), maxTagsPerLine: numberOrDefault(request.maxTagsPerLine, 12),
      prioritizePostCounts: request.prioritizePostCounts !== false,
      base: source(request.baseTags), forbidden: source(request.forbiddenTags, true),
      groups: fit.groups.map(index => {
        const group = groups[index];
        return {
          name: String(group.name || ''), required: group.required !== false,
          progressive: group.progressive === true,
          options: (Array.isArray(group.options) ? group.options.slice(0, fit.maxOptions) : []).map(option => ({
            source: source(option?.tags), enabled: option?.enabled !== false, chance: Number(option?.chance),
          })),
        };
      }),
    }));
  options.signal?.throwIfAborted();
  if (!plan) throw new Error('Invalid Data Forge sampling plan.');
  const { result, arrayBytes } = await runBlood<{ result: DataForgeWildcardGenerateResult; arrayBytes: number }>(
    'wildcards', plan, { lane: 'wildcards', timeoutMs: 120_000 },
  );
  options.signal?.throwIfAborted();
  checkResponseSize(result, arrayBytes);
  return result;
}

export async function inspectDataForgeWildcardTags(options: {
  csvPath: string;
  signal?: AbortSignal;
  tags: unknown;
  authorization?: string;
}): Promise<DataForgeWildcardTag[]> {
  const { inspections } = await withCatalog(options.csvPath, options.signal, catalog =>
    resolveForge(catalog, options.signal, 'forge-inspect', { base: source(options.tags, true) }));
  if (!inspections.length) return [];

  // Preserve sequential HTTP and cancellation. No catalog lease is held
  // across fetch. Only folded keys cross back for the batch selection.
  const pages: DataForgeWildcardTag[][] = [];
  const matches: { key: string; candidates: string[] }[] = [];
  for (const { hit, key, query } of inspections) {
    const page = await executeQuery(options, query, true);
    matches.push({ key, candidates: page.map(row => searchKey(row.tag)) });
    page.push(entry(hit, 'local'));
    pages.push(page);
  }
  options.signal?.throwIfAborted();
  const picks = await runBlood<number[]>('forge-policy', { action: 'inspect-select', matches });
  options.signal?.throwIfAborted();
  return picks.map((index, i) => pages[i][index]);
}
