import { generationRules } from './GenerationRules';

// Normalized HTTP URL paths are ASCII. Reuse one geometrically growing
// buffer, bounded on the request path by the intake body limit.
let capacity = 0;
let address = 0;
const encoder = new TextEncoder();
export function modelIntakePath(url: URL) {
  const rules = generationRules();
  const path = url.pathname;
  if (path.length > capacity) {
    capacity = Math.max(128, 2 ** Math.ceil(Math.log2(path.length)));
    address = rules.blood_alloc(capacity, 16);
  }
  const { read, written } = encoder.encodeInto(path, new Uint8Array(rules.memory.buffer, address, path.length));
  return read === path.length && !!rules.modelIntakePath(address, written,
    +(url.origin === 'https://civitai.com'), +!!(url.username || url.password));
}

export const intakeBodyLimit = () => generationRules().modelIntakeStage(5, 0, 0, 0);
export function intakeRequest(body: Record<string, unknown> | null, valid: (url: string) => boolean) {
  const downloadUrl = String(body?.downloadUrl || '').trim();
  const reason = generationRules().modelIntakeStage(0, +!!body, +!!downloadUrl, +!!(downloadUrl && valid(downloadUrl)));
  if (reason) return { error: ['', 'Invalid download request', 'Missing download URL', 'Invalid CivitAI model download URL'][reason] };
  return { downloadUrl, fileName: String(body!.fileName || '').trim(), modelType: String(body!.modelType || '').trim(),
    requested: String(body!.destinationFolder || '').trim(), suppliedId: String(body!.jobId || '').trim(),
    snapshot: body!.snapshot };
}

type Root = { path: string; key: string; requiresPath?: string };
type Resolved = { fullPath: string } | null | undefined;
export async function intakeRoots(roots: readonly Root[], resolve: (path: string) => Resolved,
  exists: (path: string) => Promise<boolean>) {
  const available: Array<{ fullPath: string; key: string }> = [];
  for (const root of roots) {
    if (root.requiresPath) {
      const required = resolve(root.requiresPath);
      if (!required || !await exists(required.fullPath)) continue;
    }
    const location = resolve(root.path);
    if (location) available.push({ fullPath: location.fullPath, key: root.key });
  }
  return available;
}

export const intakeAllowFolder = (requested: string, scoped: boolean) =>
  !!generationRules().modelIntakeStage(1, +!!requested, +scoped, 0);
export const intakeDestination = (root: string | undefined, exact: string, inside: (root: string, path: string) => boolean) =>
  generationRules().modelIntakeStage(2, +!!root, +!!exact, +!!(root && exact && inside(root, exact)));
export const intakeFailure = (large: boolean, message?: string) =>
  generationRules().modelIntakeStage(3, +large, +!!message?.startsWith('Download job ID '), 0);
export const intakeStatus = (job: unknown) => generationRules().modelIntakeStage(4, +!!job, 0, 0);

export const catalogTimeout = (kind: 'search' | 'metadata' | 'attempt') =>
  generationRules().modelCatalogPage(0, kind === 'metadata' ? 2 : kind === 'attempt' ? 3 : 0, 0, 0, 0);
export const catalogPrefix = (kind: 'search' | 'detail') =>
  generationRules().modelCatalogPage(1, +(kind === 'detail'), 0, 0, 0);
export const catalogStatus = (status: number) => generationRules().modelCatalogPage(2, 1, status, 0, 0);
export const catalogRetryDelay = () => generationRules().modelCatalogPage(4, 0, 0, 0, 0);
export function catalogImageTarget(id: number) {
  const target = new URL('https://civitai.com/api/v1/images');
  target.searchParams.set('modelVersionId', String(id));
  target.searchParams.set('limit', String(generationRules().modelCatalogPage(3, 0, 0, 0, 0)));
  return target;
}

export async function catalogRetry(attempt: number, status: number | null, delay: number, after: number) {
  const wait = generationRules().modelCatalogRetry(attempt, status ?? -1, delay, after);
  return { retry: wait >= 0, fallback: wait === -2, delay: wait >= 0 ? wait : 0 };
}

type Page<T> = { ok: boolean; status: number; details: string; fallback?: boolean; data: T };
export async function searchCatalogPages<T>(attempts: readonly URL[], signal: AbortSignal,
  request: (url: URL, signal: AbortSignal) => Promise<Page<T>>) {
  let status = 500;
  let details = '';
  for (const [index, url] of attempts.entries()) {
    signal.throwIfAborted();
    const response = await request(url, signal);
    signal.throwIfAborted();
    if (response.ok) return response.data;
    status = generationRules().modelCatalogPage(2, 0, response.status, +!!response.fallback, attempts.length - index - 1);
    if (status) {
      details = response.details.slice(0, catalogPrefix('search'));
      break;
    }
  }
  return { items: [], metadata: { nextPage: null }, warning: 'CivitAI search unavailable (' + status + ').', details };
}
