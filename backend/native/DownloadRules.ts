import { generationRules } from './GenerationRules';

export type DownloadRules = {
  downloadJob(queued: number, downloading: number, controller: number, aborted: number, recovery: number): 0 | 1 | 2 | 3;
  downloadSlot(active: number, queued: number, current: number): 0 | 1 | 2;
  downloadAdmission(url: number, destination: number, absolute: number, pending: number): 0 | 1 | 2 | 3 | 4;
  downloadRetention(): number;
  downloadSnapshot(count: number, captured: number, now: number): number;
  downloadSnapshotField(ptr: number, length: number, root: number): number;
  downloadLength(total: number, encoded: number): number;
  downloadMedia(ptr: number, bytes: number, binary: number, ok: number, body: number): number;
  modelMediaOrigin(ptr: number, bytes: number, scheme: number, unsafe: number, redirect: number): number;
  modelMediaType(ptr: number, bytes: number, purpose: number): number;
  modelMediaHttp(step: number, status: number, kind: number, redirects: number,
    size: number, max: number, received: number, encoded: number): number;
  modelMediaControl(event: number, flags: number, first: number, second: number): number;
  modelMediaSelect(ptr: number, count: number, kept: number, community: number): number;
};

const admissionErrors = ['', 'Missing download URL', 'Missing destination root', 'Missing canonical model root',
  'Too many model downloads are waiting'];
const actions = ['hold', 'abort', 'dequeue', 'dismiss'] as const;
const extensions = ['', '.jpg', '.png', '.webp', '.gif', '.bmp', '.avif', '.tiff', '.heic', '.heif', '.jxl',
  '.mp4', '.webm', '.mov', '.mpeg', '.ogv'] as const;

export function assertDownloadAdmission(job: { downloadUrl: string; destinationRoot: string }, absolute: boolean, pending: number) {
  const error = generationRules().downloadAdmission(+!!job.downloadUrl, +!!job.destinationRoot, +absolute, pending);
  if (error) throw new Error(admissionErrors[error]);
}

export function downloadJobAction(status: string, controller: AbortController | undefined, recovery: boolean | undefined) {
  return actions[generationRules().downloadJob(+(status === 'queued'), +(status === 'downloading'),
    +!!controller, +!!controller?.signal.aborted, +!!recovery)];
}

// The rules only match ASCII media types. Preserve every separator and
// suffix for vendor types, including long application/*+json values.
let address = 0, capacity = 0;
export function withModelAscii(value: string, pick: (ptr: number, length: number) => number) {
  const api = generationRules();
  if (value.length > capacity) {
    capacity = Math.max(128, capacity * 2, value.length);
    address = api.blood_alloc(capacity, 8);
  }
  const bytes = new Uint8Array(api.memory.buffer, address, value.length);
  for (let i = 0; i < value.length; ++i) bytes[i] = Math.min(255, value.charCodeAt(i));
  return pick(address, bytes.length);
}

export function modelMediaOrigin(url: URL, redirect: boolean) {
  const protocol = url.protocol === 'https:' ? 2 : url.protocol === 'http:' ? 1 : 0;
  const unsafe = !!(url.username || url.password || (url.port && url.port !== '443'));
  // The rule only needs a suffix and must distinguish the exact origin.
  return withModelAscii(url.hostname.slice(-64), (p, n) => generationRules().modelMediaOrigin(p, n, protocol, +unsafe, +redirect));
}

export function modelMediaType(type: string, purpose = 0) {
  return type.length > 64 ? 0 : withModelAscii(type, (p, n) => generationRules().modelMediaType(p, n, purpose));
}
export function modelMediaExtension(type: string, repair = false) {
  return extensions[modelMediaType(type, +repair)] || '';
}
export const downloadThumbnailExtension = (type: string) => extensions[modelMediaType(type, 2)] || '';
export const downloadResponse = (type: string, binary: boolean, ok: boolean, body: boolean) =>
  withModelAscii(type, (p, n) => generationRules().downloadMedia(p, n, +binary, +ok, +body));

export function downloadLength(header: string | null, encoding: string | null) {
  const format = encoding?.trim().toLowerCase();
  return generationRules().downloadLength(Number(header), +!!(format && format !== 'identity'));
}

export function recordDownloadChunk(job: { bytesDownloaded: number; bytesTotal: number; progress: number }, size: number, elapsed: number) {
  job.bytesDownloaded += size;
  // Preserve -0 for a checkpoint on a stream with no declared length.
  const progress = generationRules().downloadChunk(job.bytesDownloaded, job.bytesTotal, elapsed);
  job.progress = Math.abs(progress);
  return progress < 0 || Object.is(progress, -0);
}
