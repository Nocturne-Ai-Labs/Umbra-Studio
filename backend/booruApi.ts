import { generationRules } from './native/GenerationRules';
import { datasetText, datasetWindow } from './native/DatasetImportRules';
import { dirname, basename, join } from 'path';
import { type BigIntStats } from 'fs';
import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';

export interface BooruApiConfig {
  danbooru?: { username: string; apiKey: string };
  gelbooru?: { userId: string; apiKey: string };
  e621?: { username: string; apiKey: string };
  rule34?: { userId: string; apiKey: string };
  civitai?: { apiToken?: string; apiKey?: string };
}

export interface BooruImageResult {
  url: string;
  fullUrl?: string;
  id?: string;
  md5?: string;
  width?: number;
  height?: number;
  score?: number;
  tags?: string[];
  rating?: string;
  fileExt?: string;
}

export interface BooruPageInfo { hasMore: boolean; rawCount: number; unavailableCount: number }

export function parseBooruSearchPage(
  data: unknown, parser: (data: unknown) => BooruImageResult[], limit: number,
  onPageInfo?: (info: BooruPageInfo) => void,
): BooruImageResult[] {
  const page = searchPage(data, limit);
  if (!page) throw new Error('Invalid search response from source. Please retry.');
  const rawCount = page.rows.length;
  const posts = parser(data);
  // Unavailable media must not make a full upstream page look like the last page.
  onPageInfo?.({ rawCount, hasMore: page.hasMore, unavailableCount: rawCount - posts.length });
  return posts;
}

const BOORU_USER_AGENT = 'UmbraStudio (Data Forge; local application)';

export function buildBooruMediaRequestHeaders(
  targetUrl: URL,
  accept = 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
  range = '',
): Record<string, string> {
  const rules = generationRules();
  const host = datasetText(rules, targetUrl.hostname.slice(-datasetWindow));
  const isGelbooru = rules.booruMedia(host.byteOffset, host.length, 0) === 2;
  const headers: Record<string, string> = {
    'User-Agent': isGelbooru
      ? 'Mozilla/5.0 (compatible; UmbraStudio/DataForge)'
      : BOORU_USER_AGENT,
    Accept: accept,
  };
  if (isGelbooru) headers.Referer = 'https://gelbooru.com/';
  if (range.trim()) headers.Range = range.trim();
  return headers;
}

function normalizeRemoteUrl(value: unknown): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.startsWith('//')) return `https:${raw}`;
  return raw;
}

// Public callers also parse cached pages synchronously. Keep WHATWG URLs
// and JS number coercion here, and share one native field selection plan.
const enum Source { Danbooru, Gelbooru, E621, Rule34 }

function splitTags(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(item => String(item || '').trim()).filter(Boolean);
  const text = String(value || '');
  const tags: string[] = [];
  const rules = generationRules();
  let start = -1;
  for (let offset = 0; offset < text.length; offset += datasetWindow) {
    const units = datasetText(rules, text.slice(offset, offset + datasetWindow));
    const count = rules.booruTags(units.byteOffset, units.length, +(start >= 0));
    for (let i = 0; i < count; i++) {
      const at = offset + units[i];
      if (start < 0) start = at;
      else {
        tags.push(text.slice(start, at));
        start = -1;
      }
    }
  }
  if (start >= 0) tags.push(text.slice(start));
  return tags;
}

function inferFileExtension(url: string) {
  let path: string;
  try { path = new URL(url).pathname; }
  catch { return 'jpg'; }
  const rules = generationRules();
  const tail = datasetText(rules, path.slice(-6));
  const n = rules.booruExtension(tail.byteOffset, tail.length);
  return n ? path.slice(-n).toLowerCase() : 'jpg';
}

function searchPage(data: any, limit = Infinity) {
  const count = (rows: unknown) => Array.isArray(rows) ? rows.length : -1;
  const empty = data?.['@attributes']?.count;
  const slot = generationRules().booruPage(
    count(data), count(data?.post), count(data?.posts), +(empty === 0 || empty === '0'), limit,
  );
  if (!slot) return null;
  const rows: any[] = [null, data, data?.post, data?.posts, []][slot & 7];
  return { rows, hasMore: !!(slot & 8) };
}

let rowPointer: number | undefined;

function parsePosts(data: unknown, source: Source) {
  const rules = generationRules();
  const results: BooruImageResult[] = [];
  for (const post of searchPage(data)?.rows ?? []) {
    // Keep this order aligned with dataset_post. Only presence flags enter
    // WASM. IDs, tags, paths and metadata retain their JS representation.
    const columns = [
      post.preview_file_url, post.large_file_url, post.file_url,
      post.preview_url, post.sample_url, post.preview?.url, post.sample?.url, post.file?.url,
      post.md5, post.hash, post.file?.md5,
      post.image_width, post.width, post.file?.width,
      post.image_height, post.height, post.file?.height,
      post.score, post.score?.total, post.rating, 'explicit',
      post.file_ext, post.file?.ext, post.tag_string, post.tags, 0, undefined,
    ];
    rowPointer ??= rules.blood_alloc(columns.length * 4, 16);
    const row = new Uint32Array(rules.memory.buffer, rowPointer, columns.length);
    for (let i = 0; i < row.length; i++) row[i] = +!!columns[i];
    // Unlike other optional columns, score.total falls back only when nullish.
    row[18] = +(columns[18] != null);
    if (!rules.booruPost(row.byteOffset, row.length, source)) throw new Error('Invalid booru post layout.');
    const [preview, full, digest, width, height, score, rating, ext, tagField, grouped] = row.subarray(0, 10);
    const url = normalizeRemoteUrl(columns[preview]);
    if (!url) continue;
    const fullUrl = normalizeRemoteUrl(columns[full]);
    const raw = columns[tagField];
    const tags = grouped && raw && typeof raw === 'object'
      ? Object.values(raw).flatMap(splitTags) : splitTags(raw);
    results.push({
      url, fullUrl, id: post.id?.toString(), md5: columns[digest],
      width: Number(columns[width]), height: Number(columns[height]), score: Number(columns[score]),
      tags: grouped ? Array.from(new Set(tags)) : tags, rating: columns[rating],
      fileExt: String(columns[ext] || inferFileExtension(fullUrl)).toLowerCase(),
    });
  }
  return results;
}

export function parseDanbooruPosts(data: unknown) { return parsePosts(data, Source.Danbooru); }
export function parseGelbooruPosts(data: unknown) { return parsePosts(data, Source.Gelbooru); }
export function parseE621Posts(data: unknown) { return parsePosts(data, Source.E621); }
export function parseRule34Posts(data: unknown) { return parsePosts(data, Source.Rule34); }


export async function readApiKeys(configPath: string): Promise<BooruApiConfig | null> {
  let content: string;
  try {
    content = await fs.readFile(configPath, 'utf-8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw error;
  }
  let config: unknown;
  try { config = JSON.parse(content); }
  catch { throw new Error('Invalid API-key configuration JSON'); }
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('Invalid API-key configuration object');
  }
  return config as BooruApiConfig;
}

export async function saveApiKeys(configPath: string, config: BooruApiConfig): Promise<void> {
  const configDir = dirname(configPath);
  const content = JSON.stringify(config, null, 2);
  await fs.mkdir(configDir, { recursive: true });
  const temporaryPath = join(configDir, `.${basename(configPath)}.${randomUUID()}.tmp`);
  let output: Awaited<ReturnType<typeof fs.open>> | undefined;
  let owned: BigIntStats | undefined;
  try {
    output = await fs.open(temporaryPath, 'wx', 0o600);
    owned = await output.stat({ bigint: true });
    await output.writeFile(content, 'utf-8');
    await output.sync();
    await output.close();
    output = undefined;
    await fs.rename(temporaryPath, configPath);
  } finally {
    await output?.close().catch(() => undefined);
    if (owned) {
      const current = await fs.lstat(temporaryPath, { bigint: true }).catch(() => null);
      if (current?.dev === owned.dev && current?.ino === owned.ino) {
        await fs.unlink(temporaryPath).catch(() => undefined);
      }
    }
  }
}

const providers = ['Danbooru', 'Gelbooru', 'e621', 'Rule34'];

// The transport owns cancellation and credentials. Never log query strings,
// response bodies, account identifiers or API keys.
async function search(
  source: Source, url: string, headers: Record<string, string>, limit: number,
  signal?: AbortSignal, onPageInfo?: (info: BooruPageInfo) => void,
): Promise<BooruImageResult[]> {
  const timeout = AbortSignal.timeout(20000);
  const res = await fetch(url, { headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!res.ok) await res.body?.cancel().catch(() => undefined);
  const data = res.ok ? await res.json() as any : null;
  const failure = data?.success === false ? 1
    : typeof data === 'string' ? (data.toLowerCase().includes('authentication') ? 2 : 3) : 0;
  switch (generationRules().booruProvider(source, res.status, failure, 0)) {
    case 1: throw new Error(providers[source] + ' API error: ' + res.status);
    case 2:
    case 4: throw new Error(providers[source] + ' requires a valid user ID and API key. Add them using the API keys button in Data Forge > Booru downloader.');
    case 3: throw new Error('Gelbooru search failed: ' + String(data?.message || 'unknown error'));
    case 5: throw new Error('Rule34 search failed: ' + data);
  }
  return parseBooruSearchPage(data, raw => parsePosts(raw, source), limit, onPageInfo);
}

function searchHeaders(account?: BooruApiConfig['danbooru'], agent = BOORU_USER_AGENT) {
  const headers: Record<string, string> = { 'User-Agent': agent, Accept: 'application/json' };
  if (account?.username && account.apiKey) {
    headers.Authorization = 'Basic ' + Buffer.from(account.username + ':' + account.apiKey).toString('base64');
  }
  return headers;
}

export async function fetchDanbooruPosts(tags: string, limit: number, page = 1, apiConfig?: BooruApiConfig['danbooru'], signal?: AbortSignal, onPageInfo?: (info: BooruPageInfo) => void): Promise<BooruImageResult[]> {
  const params = new URLSearchParams({ tags, limit: String(limit), page: String(page) });
  return search(Source.Danbooru, 'https://danbooru.donmai.us/posts.json?' + params, searchHeaders(apiConfig), limit, signal, onPageInfo);
}

function dapi(source: Source, host: string, tags: string, limit: number, page: number,
  config?: BooruApiConfig['gelbooru'], signal?: AbortSignal, onPageInfo?: (info: BooruPageInfo) => void) {
  const pid = generationRules().booruProvider(source, 65535, 0, page);
  let url = 'https://' + host + '/index.php?page=dapi&s=post&q=index&json=1&tags=' + encodeURIComponent(tags)
    + '&pid=' + pid + '&limit=' + limit;
  if (config?.apiKey && config.userId) {
    const key = 'api_key=' + encodeURIComponent(config.apiKey);
    const id = 'user_id=' + encodeURIComponent(config.userId);
    url += source === Source.Gelbooru ? '&' + key + '&' + id : '&' + id + '&' + key;
  }
  return search(source, url, searchHeaders(), limit, signal, onPageInfo);
}

export async function fetchGelbooruPosts(tags: string, limit: number, page = 1, apiConfig?: BooruApiConfig['gelbooru'], signal?: AbortSignal, onPageInfo?: (info: BooruPageInfo) => void): Promise<BooruImageResult[]> {
  return dapi(Source.Gelbooru, 'gelbooru.com', tags, limit, page, apiConfig, signal, onPageInfo);
}

export async function fetchE621Posts(tags: string, limit: number, page = 1, apiConfig?: BooruApiConfig['e621'], signal?: AbortSignal, onPageInfo?: (info: BooruPageInfo) => void): Promise<BooruImageResult[]> {
  const url = 'https://e621.net/posts.json?tags=' + encodeURIComponent(tags) + '&page=' + page + '&limit=' + limit;
  const identity = String(apiConfig?.username || 'local-user').replace(/[^a-zA-Z0-9_.-]/g, '') || 'local-user';
  return search(Source.E621, url, searchHeaders(apiConfig, 'UmbraStudio (Data Forge; by ' + identity + ')'), limit, signal, onPageInfo);
}

export async function fetchRule34Posts(tags: string, limit: number, page = 1, apiConfig?: BooruApiConfig['rule34'], signal?: AbortSignal, onPageInfo?: (info: BooruPageInfo) => void): Promise<BooruImageResult[]> {
  return dapi(Source.Rule34, 'api.rule34.xxx', tags, limit, page, apiConfig, signal, onPageInfo);
}
