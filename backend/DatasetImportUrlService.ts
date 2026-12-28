import { generationRules } from './native/GenerationRules';
import { datasetText, datasetWindow } from './native/DatasetImportRules';
import { lookup as resolveHostname } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { createGunzip, createInflate, createBrotliDecompress } from 'node:zlib';
import sharp from 'sharp';

const tooLarge = 'Dropped image exceeds the 256 MB import limit';
const networkDenied = 'Remote image import cannot access local or private network addresses';

type HostLookup = (hostname: string, options: { all: true; verbatim: true }) => Promise<Array<{ address: string }>>;
type HttpFetch = (input: URL, init: RequestInit) => Promise<Response>;

// Verify every DNS candidate before pinning the first. Canonical URL parsing
// expands dotted IPv6 tails. Interface scopes are not part of the address.
function checkHost(host: string, local: boolean, resolved: boolean, invalid = false) {
  const family = isIP(host);
  if (resolved && !family) throw new Error(networkDenied);
  const name = family === 6
    ? new URL('http://[' + host.split('%')[0] + ']/').hostname.slice(1, -1)
    : host;
  const rules = generationRules();
  const data = datasetText(rules, name.slice(-datasetWindow));
  const issue = rules.importHost(data.byteOffset, data.length, family, +local, +invalid);
  if (issue === 1) throw new Error('Only credential-free HTTP image URLs are supported');
  if (issue) throw new Error(networkDenied);
}

function responseMode(value: string, transport: boolean, status: number, redirects = 0) {
  const rules = generationRules();
  const data = datasetText(rules, value.slice(0, 64));
  return rules.importHttp(data.byteOffset, data.length, transport ? 0 : 1, status, redirects);
}

function checkSize(bytes: number) {
  const issue = generationRules().importBytes(2, bytes, 0, Infinity);
  if (issue) throw new Error(issue === 2 ? 'Dropped image was empty' : tooLarge);
}

async function validateDatasetImportUrl(
  value: string | URL,
  allowPrivateNetwork: boolean,
  lookup: HostLookup,
): Promise<{ url: URL; address: string }> {
  let url: URL;
  try {
    url = value instanceof URL ? value : new URL(value);
  } catch {
    throw new Error('Invalid image URL');
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  checkHost(hostname, allowPrivateNetwork, false,
    !['http:', 'https:'].includes(url.protocol) || !!url.username || !!url.password);
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error('Remote image host could not be resolved');
  }
  if (!addresses.length) throw new Error(networkDenied);
  for (const { address } of addresses) checkHost(address, allowPrivateNetwork, true);
  return { url, address: addresses[0].address };
}

function fetchPinnedImage(url: URL, address: string, init: RequestInit, maxBytes: number): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      method: 'GET',
      headers: init.headers as Record<string, string>,
      signal: init.signal as AbortSignal,
      lookup: (_hostname, lookupOptions, callback) => {
        const family = isIP(address) as 4 | 6;
        if (typeof lookupOptions === 'object' && lookupOptions.all) {
          (callback as (error: null, addresses: Array<{ address: string; family: 4 | 6 }>) => void)(null, [{ address, family }]);
        } else {
          callback(null, address, family);
        }
      },
    }, response => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(response.headers)) {
        if (Array.isArray(value)) value.forEach(item => headers.append(name, item));
        else if (value !== undefined) headers.set(name, value);
      }
      const status = response.statusCode || 502;
      const code = responseMode(headers.get('content-encoding')?.trim() || '', true, status);
      if (code < 0) {
        response.destroy();
        reject(new Error(`Image server returned an unsupported HTTP status: ${status}`));
        return;
      }
      let body: ReturnType<typeof Readable.toWeb> | null = null;
      if (code) {
        const decoder = code === 2 ? createGunzip()
          : code === 3 ? createInflate()
          : code === 4 ? createBrotliDecompress() : null;
        if (decoder) {
          // The pinned Node transport must match fetch's decoded-body contract.
          // Bound compressed bytes here and decoded bytes in the import reader.
          response.on('error', error => decoder.destroy(error));
          decoder.on('close', () => response.destroy());
          if (generationRules().importBytes(0, Number(headers.get('content-length') || 0), 0, maxBytes)) {
            response.destroy();
            decoder.destroy();
            reject(new Error(tooLarge));
            return;
          }
          let wireBytes = 0;
          response.on('data', (chunk: Buffer) => {
            wireBytes += chunk.length;
            if (generationRules().importBytes(0, wireBytes, 0, maxBytes)) response.destroy(new Error(tooLarge));
          });
          response.pipe(decoder);
          headers.delete('content-encoding');
          headers.delete('content-length');
          body = Readable.toWeb(decoder);
        } else {
          body = Readable.toWeb(response);
        }
      } else response.resume();
      // Node's stream/web declarations and the DOM lib disagree on BYOB
      // overloads. This boundary carries a byte stream produced by Node.
      resolve(new Response(body as unknown as Response['body'], { status, headers }));
    });
    request.on('error', reject);
    request.end();
  });
}

export class DatasetImportImageValidationError extends Error {}

export async function detectDatasetImportImage(bytes: Buffer): Promise<{ contentType: string; extension: string }> {
  checkSize(bytes.length);
  const image = sharp(bytes, { failOn: 'warning', animated: true, limitInputPixels: 100_000_000 });
  const metadata = await image.metadata().catch((error: unknown) => {
    // Sharp reports this exact error only when its buffer loader cannot identify an image.
    // Keep decoder/resource failures as internal errors rather than guessing from their messages.
    if (error instanceof Error && error.message === 'Input buffer contains unsupported image format') {
      throw new DatasetImportImageValidationError('Uploaded file is not a supported image. Use JPEG, PNG, WebP, GIF, BMP, or AVIF.');
    }
    throw error;
  });
  const rules = generationRules();
  const data = datasetText(rules, metadata.format || '');
  const code = rules.importFormat(data.byteOffset, data.length, +(!!metadata.width && !!metadata.height), +(metadata.compression === 'av1'));
  if (!code) throw new DatasetImportImageValidationError('Dropped URL did not return an image');
  if (code === -2) throw new DatasetImportImageValidationError('Only AVIF images are supported in this image format');
  if (code < 0) throw new DatasetImportImageValidationError('Only JPEG, PNG, WebP, GIF, BMP, and AVIF images can be imported');
  const media = ['', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif'][code];
  await image.stats();
  return { contentType: 'image/' + media, extension: media === 'jpeg' ? '.jpg' : '.' + media };
}

async function readLimitedImageResponse(response: Response, signal: AbortSignal, maxBytes: number): Promise<{ bytes: Buffer; contentType: string }> {
  const declaredSize = Number(response.headers.get('content-length') || 0);
  const rules = generationRules();
  if (!response.body || rules.importBytes(0, declaredSize, 0, maxBytes)) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(tooLarge);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytesRead = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const next = await reader.read();
      if (next.done) break;
      bytesRead += next.value.byteLength;
      if (rules.importBytes(0, bytesRead, 0, maxBytes)) throw new Error(tooLarge);
      chunks.push(next.value);
    }
    const encoding = response.headers.get('content-encoding')?.trim().toLowerCase();
    const issue = rules.importBytes(!encoding || encoding === 'identity' ? 1 : 2, bytesRead, declaredSize, maxBytes);
    if (issue === 2) throw new Error('Dropped image was empty');
    if (issue) throw new Error('Dropped image download was incomplete');
    const bytes = Buffer.concat(chunks, bytesRead);
    return { bytes, contentType: (await detectDatasetImportImage(bytes)).contentType };
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function fetchDatasetImportImage(
  value: string,
  options: { allowPrivateNetwork: boolean; fetch?: HttpFetch; lookup?: HostLookup; timeoutMs?: number; maxBytes?: number; signal?: AbortSignal } = { allowPrivateNetwork: false },
): Promise<{ bytes: Buffer; contentType: string }> {
  const lookup = options.lookup || resolveHostname;
  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs ?? 120_000)])
    : AbortSignal.timeout(options.timeoutMs ?? 120_000);
  signal.throwIfAborted();
  let target = await validateDatasetImportUrl(value, options.allowPrivateNetwork, lookup);
  const maxBytes = options.maxBytes ?? Infinity;
  for (let redirects = 0; ; redirects++) {
    signal.throwIfAborted();
    const response = await (options.fetch || ((url, init) => fetchPinnedImage(url, target.address, init, maxBytes)))(target.url, {
      signal,
      redirect: 'manual',
      headers: { 'User-Agent': 'UmbraStudio/1.0 (dataset-builder)', Accept: 'image/*;q=1,*/*;q=0.1', 'Accept-Encoding': 'identity' },
    });
    const contentType = (response.headers.get('content-type') || '').split(';')[0].trim();
    const mode = responseMode(contentType, false, response.status, redirects);
    if (!mode) return readLimitedImageResponse(response, signal, maxBytes);
    await response.body?.cancel().catch(() => undefined);
    if (mode === -1) throw new Error('Failed to download image: ' + response.status);
    if (mode === -2) throw new Error('Dropped URL did not return an image');
    const location = response.headers.get('location');
    if (!location) throw new Error('Image redirect is missing its destination');
    if (mode === -3) throw new Error('Too many image redirects');
    target = await validateDatasetImportUrl(new URL(location, target.url), options.allowPrivateNetwork, lookup);
  }
}

export function decodeDatasetImportDataUrl(value: string): { bytes: Buffer; contentType: string } {
  const comma = value.indexOf(',');
  const rules = generationRules();
  if (comma <= 0) throw new Error('Invalid image data URL');
  // Keep the entire base64 marker in the final window.
  for (let offset = 0; offset < comma;) {
    const end = comma - offset <= datasetWindow ? comma : offset + datasetWindow - 8;
    const header = datasetText(rules, value.slice(offset, end));
    if (!rules.importData(header.byteOffset, header.length, +(offset === 0), +(end === comma))) {
      throw new Error('Invalid image data URL');
    }
    offset = end;
  }
  const payload = value.slice(comma + 1);
  if (!payload || /[^a-z0-9+/=\s]/i.test(payload)) throw new Error('Invalid image data URL');
  const encoded = /\s/.test(payload) ? payload.replace(/\s/g, '') : payload;
  if (rules.importBytes(3, encoded.length, 0, Infinity)) throw new Error(tooLarge);
  const bytes = Buffer.from(encoded, 'base64');
  checkSize(bytes.length);
  return { bytes, contentType: value.slice(5, comma - 7).toLowerCase() };
}
