import { basename, extname } from 'node:path';
import { generationRules } from './GenerationRules';

export const enum StageRoute { Image, Media, Ensure, Metadata }
export const enum StageKind { Auto, Image, Video, Audio, Unknown }
export const stageKinds = ['', 'image', 'video', 'audio', ''] as const;
export const stageKindRequired = 'An image, video, or audio media kind is required.';
const videoTypes = ['application/octet-stream', 'video/x-msvideo', 'video/mp4',
  'video/x-matroska', 'video/quicktime', 'video/webm'];

export class StagingError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

// One synchronous scratch area for the current leaf, extension or label.
// Never retain a view across a WASM call or an await.
let pointer = 0, capacity = 0;
function inspect(value: string, mode: number) {
  const api = generationRules();
  if (!capacity || value.length > capacity) {
    capacity = Math.max(256, capacity * 2, value.length);
    pointer = api.blood_alloc(capacity * 2, 16);
  }
  const field = new Uint16Array(api.memory.buffer, pointer, value.length);
  for (let i = 0; i < field.length; i++) field[i] = value.charCodeAt(i);
  return api.comfyStageName(pointer, field.length, mode);
}

export function stageKind(value: string): StageKind {
  return value.length > 5 ? StageKind.Unknown : inspect(value, 0);
}

function fileCode(path: string) {
  const extension = extname(path).toLowerCase();
  return extension.length > 5 ? 0 : inspect(extension, 1);
}

export const sourceKind = (path: string): StageKind => fileCode(path) & 255;
export const stagedVideoMime = (filename: string) => videoTypes[fileCode(filename) >>> 8];
export function stagedKind(filename: string): StageKind {
  return filename.length <= 255 && inspect(filename, 2) ? sourceKind(filename) : StageKind.Auto;
}

export function uploadLeaf(raw: string, kind: StageKind) {
  let value = raw.trim();
  try { value = decodeURIComponent(value); } catch { /* Accept unencoded names. */ }
  const leaf = basename(value || 'umbra-' + stageKinds[kind]);
  inspect(leaf, 3);
  const safe = Buffer.from(generationRules().memory.buffer, pointer, leaf.length * 2).toString('utf16le').trim();
  if (sourceKind(safe) !== kind) {
    throw new StagingError('Unsupported ' + stageKinds[kind] + ' file: ' + (safe || '(unnamed)'), 400);
  }
  return safe;
}

export const enum UploadPhase { Headers, Chunk, End }
export function checkUpload(phase: UploadPhase, kind: StageKind, declared: number, total: number, chunk: number, aborted: boolean) {
  const code = generationRules().comfyStageUpload(phase, kind, declared, total, chunk, +aborted);
  if (!code) return;
  if (code === 499) throw new StagingError('Media upload cancelled.', 499);
  if (code === 413) throw new StagingError('The ' + stageKinds[kind] + ' upload exceeds the size limit.', code);
  if (code === 204) throw new StagingError('The uploaded media file was empty.', 400);
  throw new StagingError(stageKinds[kind] ? 'The uploaded media length is invalid.' : stageKindRequired, 400);
}
