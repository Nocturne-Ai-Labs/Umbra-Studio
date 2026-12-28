import { runBlood } from './BloodSession';
import { generationRules } from './GenerationRules';

// Keep the sidebar hot path in-process. Only the desktop summary accepts
// truthy refresh aliases. A tree scan requires the exact force=1 token.
export function fsNavigation(params: URLSearchParams, tree: boolean, normalize: (path: string) => string,
  cacheKey: (path: string) => string, trash: string, output: () => string) {
  const raw = (params.get('path') || '').trim();
  const path = raw ? normalize(raw) : '';
  const key = tree ? path.replace(/\\/g, '/') : cacheKey(path);
  const force = params.get('force');
  const alias = (force || params.get('refresh') || '').trim().toLowerCase();
  const token = force === '1' ? 1 : ['1', 'yes', 'true'].includes(alias) ? 2 : 0;
  const flags = generationRules().fsNavigation(+tree, +!!raw, +(key === trash || key.startsWith(trash + '/')),
    token, Number.parseInt(params.get('maxDepth') || '0', 10));
  const target = flags & 8 ? output() : path;
  return {
    path: target, key: flags & 8 ? target.replace(/\\/g, '/') : key, missing: !!(flags & 1),
    flat: !!(flags & 2), force: !!(flags & 4), maxDepth: flags >>> 4,
  };
}

type Authorizer = (path: string) => Promise<string | null>;

// The physical authorizer belongs to this request only. Batch candidates
// so remote scopes share an IPC frame and a long URL cannot flood fs.realpath.
// Preserve input order regardless of the order in which probes finish.
export async function fsTagFolders(params: URLSearchParams, legacy: string, output: string,
  resolve: (path: string) => { fullPath: string } | null,
  authorizer: () => Promise<Authorizer>) {
  const limit = generationRules().galleryIndexNumber(6, Number(params.get('limit')));
  const groups = params.getAll('folder').concat(params.getAll('path'));
  const folders: string[] = [];
  if (groups.length) {
    const paths = await runBlood<string[]>('fs-metadata', { action: 'folders', groups, legacy, output });
    const selected: string[] = [];
    let authorize: Authorizer | undefined;
    for (let start = 0; start < paths.length; start += 24) {
      const batch = paths.slice(start, start + 24);
      authorize ??= await authorizer();
      const allow = authorize;
      const accepted = await Promise.all(batch.map(async folder => {
        const resolved = resolve(folder);
        return resolved && await allow(resolved.fullPath) ? folder.toLowerCase() : '';
      }));
      const take = await runBlood<number[]>('fs-metadata', { action: 'select', selected, accepted });
      for (const index of take) {
        if (!accepted[index]) throw new Error('Invalid tag folder selection.');
        folders.push(batch[index]);
        selected.push(accepted[index]);
      }
      if (folders.length === 240) break;
    }
  }
  return { folders, limit };
}

// Preserve the route's historical JavaScript coercion for mixed JSON arrays.
// Blood normalizes the strings and selects IDs within the checked snapshot.
export async function fsOrderValues(input: unknown) {
  if (!Array.isArray(input)) return [];
  const values: string[] = [];
  for (let i = 0; i < input.length; ++i) {
    if (i && i % 4096 === 0) await new Promise<void>(done => setImmediate(done));
    const text = String(input[i] || '');
    if (!/[\uD800-\uDFFF]/u.test(text)) values.push(text);
  }
  return values;
}

export function fsSummaryCounts(value: unknown, key: string, normalize: (path: string) => string) {
  const row = value as Record<string, unknown> | undefined;
  const api = generationRules();
  const count = (field: string) => api.fsBrowseNumber(3, Number(row?.[field]), 0, 0);
  return {
    path: normalize(String(row?.path || key)),
    signature: String(row?.signature || ''),
    subfolderCount: count('subfolderCount'), imageCount: count('imageCount'),
    videoCount: count('videoCount'), totalMediaCount: count('totalMediaCount'),
  };
}
