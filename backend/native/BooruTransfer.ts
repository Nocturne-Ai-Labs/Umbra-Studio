import { datasetText, datasetWindow } from './DatasetImportRules';
import { generationRules } from './GenerationRules';

export type BooruTransferKind = 'preview' | 'original';

export function normalizeBooruMediaUrl(value: unknown): URL | null {
  let url: URL;
  try { url = new URL(String(value || '').trim()); }
  catch { return null; }
  const api = generationRules();
  const host = datasetText(api, url.hostname.slice(-datasetWindow));
  return api.booruTarget(host.byteOffset, host.length, +(url.protocol === 'http:' || url.protocol === 'https:'),
    +!!(url.username || url.password), +!!url.port) ? url : null;
}

export function booruTransferSignal(kind: BooruTransferKind, client?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(generationRules().booruDeadline(+(kind === 'original')));
  return client ? AbortSignal.any([client, timeout]) : timeout;
}

export const enum BooruExchange {
  Accept = 0, InspectLocation = 1, Follow = 2, Failed = -1, Exhausted = -3, Unavailable = -4,
  Outside = -5, Aborted = -6,
}

// Undefined means unparsed, null means rejected. Never pass a URL to the module.
export function booruExchange(kind: BooruTransferKind, status: number, hop: number, signal: AbortSignal, next?: URL | null) {
  return generationRules().booruExchange(+(kind === 'original'), status, hop,
    next === undefined ? 0 : next === null ? 1 : 2, +signal.aborted);
}

const enum Field { PreviewType, Forward, OriginalType }
function headerRule(value: string, field: Field) {
  const api = generationRules();
  const units = datasetText(api, value);
  return api.booruHeader(units.byteOffset, units.length, field);
}

function acceptedType(kind: BooruTransferKind, header: string) {
  if (kind === 'preview') {
    const mime = header.split(';', 1)[0].trim().toLowerCase();
    // Retain at least one trailing unit beyond the longest exact match.
    return headerRule(mime.slice(0, 32), Field.PreviewType);
  }
  // Long original MIME values are scanned for error markers. Four units
  // of overlap keep even the longest marker intact at every split.
  for (let i = 0; ; i += datasetWindow - 4) {
    if (!headerRule(header.slice(i, i + datasetWindow), Field.OriginalType)) return 0;
    if (i + datasetWindow >= header.length) return 1;
  }
}

export function booruPreviewHeaders(source: Headers) {
  const result = new Headers();
  for (const key of source.keys()) {
    if (!headerRule(key.slice(0, 32), Field.Forward)) continue;
    const value = source.get(key);
    if (value) result.set(key, value);
  }
  result.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
  result.set('X-Content-Type-Options', 'nosniff');
  result.set('X-Umbra-Booru-Proxy', '1');
  return result;
}

export const enum BooruStream {
  Relay = 1, Open = 2, Write = 3, Complete = 4, Empty = 5,
  Rejected = -1, TooLarge = -2, Incomplete = -3, Aborted = -4,
}

export function booruAdmission(kind: BooruTransferKind, response: Response, signal: AbortSignal) {
  const accepted = acceptedType(kind, response.headers.get('content-type') || '');
  const declared = Number(response.headers.get('content-length') || 0);
  const encoding = response.headers.get('content-encoding')?.trim().toLowerCase();
  const encoded = !!encoding && encoding !== 'identity';
  const action = generationRules().booruStream(+(kind === 'original'), accepted, +!!response.body,
    +encoded, 0, declared, +signal.aborted);
  return { action, declared, encoded };
}

export function booruReadStep(bytes: number, done: boolean, declared: number, encoded: boolean, aborted: boolean) {
  return generationRules().booruStream(done ? 3 : 2, 1, 1, +encoded, bytes, declared, +aborted);
}
