import * as fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { runBlood, sendUploadSlice, withFileStream } from './native/BloodSession';
import { generationRules } from './native/GenerationRules';
import { resolveAllowedGalleryPath } from './GalleryPathAccess';

export type GalleryUploadStrategy = 'keepBoth' | 'replace' | 'skip';
export type GalleryUploadRequest = {
  directory: string;
  name: string;
  strategy: GalleryUploadStrategy;
} & ({ contentBase64: string; stagedPath?: never } | { stagedPath: string; stagedIdentity?: string; contentBase64?: never });

type PlannedUpload = { file: File; strategy: GalleryUploadStrategy };
type UploadProbe = { index: number; size: number };

type UploadForm = {
  forEach(callback: (value: string | File, key: string) => void): void;
  getAll(key: string): (string | File)[];
};
const BATCH = 128;
export async function planGalleryUploads(form: UploadForm, signal?: AbortSignal): Promise<PlannedUpload[]> {
  signal?.throwIfAborted();
  const fields = new Map<string, string>();
  form.forEach((value, key) => {
    if (key.startsWith('strategy_') && !fields.has(key)) {
      fields.set(key, typeof value === 'string' && value.length <= 8 ? value : 'invalid');
    }
  });
  const files = form.getAll('files');
  const plans: PlannedUpload[] = [];
  let badStrategy: unknown;
  for (let offset = 0; offset < files.length; offset += BATCH) {
    signal?.throwIfAborted();
    const batch = files.slice(offset, offset + BATCH);
    const rows = batch.map(file => {
      const name = typeof file === 'string' || file.name.length > 255 ? '' : file.name;
      return { name, strategy: fields.get('strategy_' + name) ?? '' };
    });
    try {
      const choices = await runBlood<GalleryUploadStrategy[]>('fs-mutation', { action: 'uploads', files: rows }, { lane: 'upload' });
      for (let i = 0; i < batch.length; i++) plans.push({ file: batch[i] as File, strategy: choices[i] });
    } catch (error: any) {
      // Filename validation takes precedence across the entire manifest.
      if (error.message !== 'Invalid duplicate handling strategy') throw error;
      badStrategy = error;
    }
  }
  signal?.throwIfAborted();
  if (badStrategy) throw badStrategy;
  return plans;
}

export async function checkGalleryUploads(directory: string, plans: PlannedUpload[], signal?: AbortSignal) {
  signal?.throwIfAborted();
  await assertUploadDirectory(directory);
  const duplicates = [];
  for (let offset = 0; offset < plans.length; offset += BATCH) {
    signal?.throwIfAborted();
    const probes = await runBlood<UploadProbe[]>('fs-requests', {
      action: 'duplicates', path: directory,
      items: plans.slice(offset, offset + BATCH).map(({ file, strategy }) => ({ name: file.name, strategy })),
    }, { lane: 'upload' });
    for (const { index, size } of probes) {
      signal?.throwIfAborted();
      const { file } = plans[offset + index];
      try {
        const identical = size === file.size && await compareBytes(directory, file, signal);
        duplicates.push({ name: file.name, exists: true, identical, size: file.size, existingSize: size });
      } catch (error: any) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
  }
  signal?.throwIfAborted();
  return duplicates;
}

// Cancel a pending read as well as checking between disk operations. A
// mismatch or failed write stops the producer without draining the body.
async function* uploadChunks(file: File, signal?: AbortSignal) {
  const step = generationRules().fsUploadStep;
  const reader = file.stream().getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener('abort', cancel, { once: true });
  let remaining = file.size;
  let finished = false;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) { finished = true; return; }
      for (let offset = 0; offset < value.byteLength;) {
        signal?.throwIfAborted();
        const count = step(6, 0, value.byteLength - offset, remaining);
        if (!count) throw new Error('Invalid staged upload');
        yield value.subarray(offset, offset + count);
        remaining -= count;
        offset += count;
      }
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    if (!finished) cancel();
    reader.releaseLock();
  }
}

type Staged = { stagedPath: string; stagedIdentity: string };
type UploadReply = 'next' | 'missing' | boolean | Pick<Staged, 'stagedIdentity'>;

// Keep each multipart reader on its own lane until Blood has closed the
// staging file. A failed read closes stdin, so the native owner rolls back.
async function uploadBody(directory: string, file: File | Buffer, stage: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const size = Buffer.isBuffer(file) ? file.length : file.size;
  const request = stage ? { action: 'stage', directory, stage, size } :
    { action: 'compare', directory, name: (file as File).name, size };
  return withFileStream('gallery-upload', async lane => {
    let reply = await runBlood<UploadReply>('gallery-upload', request, { lane });
    if (reply !== 'next') return reply;
    signal?.throwIfAborted();
    if (Buffer.isBuffer(file)) {
      for (let i = 0; i < file.length; i += 131072) {
        reply = await sendUploadSlice<UploadReply>(lane, file.subarray(i, i + 131072));
        if (reply !== 'next') return reply;
      }
    } else {
      for await (const chunk of uploadChunks(file, signal)) {
        signal?.throwIfAborted();
        reply = await sendUploadSlice<UploadReply>(lane, chunk);
        if (reply !== 'next') return reply;
      }
    }
    signal?.throwIfAborted();
    return sendUploadSlice<UploadReply>(lane, new Uint8Array());
  });
}

async function compareBytes(directory: string, file: File, signal?: AbortSignal) {
  const result = await uploadBody(directory, file, '', signal);
  if (result === 'missing') throw Object.assign(new Error('Missing upload target'), { code: 'ENOENT' });
  if (typeof result !== 'boolean') throw new Error('Invalid upload comparison');
  return result;
}

export async function prepareGalleryUploadDirectory(destination: string, allowedRoots: string[]): Promise<string> {
  const candidate = await resolveAllowedGalleryPath(destination, allowedRoots);
  if (!candidate) throw new Error('Upload destination resolves outside allowed roots');
  await fs.mkdir(candidate, { recursive: true });
  await assertUploadDirectory(candidate);
  return candidate;
}

async function assertUploadDirectory(directory: string): Promise<void> {
  if (relative(resolve(directory), await fs.realpath(directory)) !== '') {
    throw new Error('Upload destination changed during upload');
  }
}

async function discardStage(path: string, expected: string) {
  await runBlood('gallery-upload', {
    action: 'discard', directory: dirname(path), stage: basename(path), expected,
  }, { lane: 'cleanup' }).catch(() => undefined);
}

export async function stageGalleryUploadFile(directory: string, file: File | Buffer, signal?: AbortSignal): Promise<Staged> {
  const stage = '.umbra-upload-' + randomUUID() + '.part';
  const saved = await uploadBody(directory, file, stage, signal);
  if (typeof saved !== 'object' || !saved?.stagedIdentity) throw new Error('Invalid staged upload');
  const stagedPath = join(directory, stage);
  if (signal?.aborted) {
    await discardStage(stagedPath, saved.stagedIdentity);
    signal.throwIfAborted();
  }
  return { stagedPath, stagedIdentity: saved.stagedIdentity };
}

export async function publishGalleryUpload(input: GalleryUploadRequest): Promise<{ path?: string; skipped?: boolean }> {
  const staged = typeof input.stagedPath === 'string';
  const path = staged && input.stagedPath ? resolve(input.stagedPath) : '';
  const [strategy] = await runBlood<GalleryUploadStrategy[]>('fs-mutation', {
    action: 'publish', files: [{ name: input.name, strategy: input.strategy }],
    staged, binary: typeof input.contentBase64 === 'string',
    leaf: basename(path), sameDirectory: dirname(path) === resolve(input.directory),
  }, { lane: 'upload' });
  if (strategy === 'skip') return { skipped: true };
  const receipt = 'stagedIdentity' in input ? input.stagedIdentity : undefined;
  if (receipt !== undefined && (!receipt || typeof receipt !== 'string')) throw new Error('Invalid staged upload');
  const local = staged ? undefined : await stageGalleryUploadFile(input.directory, Buffer.from(input.contentBase64!, 'base64'));
  try {
    const result = await runBlood<{ path: string }>('gallery-upload', {
      action: 'publish', directory: input.directory, name: input.name, strategy,
      stage: basename(local?.stagedPath ?? path),
      expected: local?.stagedIdentity ?? receipt,
    }, { lane: 'publish', timeoutMs: 300_000 });
    if (!result?.path) throw new Error('Upload did not publish a file');
    return result;
  } catch (error) {
    if (local) await discardStage(local.stagedPath, local.stagedIdentity);
    throw error;
  }
}

type UploadResult = { name: string; success: boolean; skipped?: boolean; path?: string; error?: string };
export async function publishGalleryUploads(
  directory: string, display: string, plans: PlannedUpload[],
  publish: (request: GalleryUploadRequest) => Promise<{ path?: string }>, signal: AbortSignal,
) {
  const rules = generationRules();
  const results: UploadResult[] = [];
  const targets: string[] = [];
  let uploaded = 0;
  for (const { file, strategy } of plans) {
    const step = rules.fsUploadStep(1, +signal.aborted | (+(strategy === 'skip') << 1), 0, 0);
    if (!step) break;
    if (step === 1) {
      results.push({ name: file.name, success: true, skipped: true });
      continue;
    }
    let staged: Staged | undefined;
    try {
      staged = await stageGalleryUploadFile(directory, file, signal);
      signal.throwIfAborted();
      const result = await publish({ directory, name: file.name, strategy, ...staged });
      if (!result.path) throw new Error('Upload did not publish a file');
      const path = join(display, basename(result.path));
      results.push({ name: file.name, success: true, path });
      uploaded++;
      if (path.trim()) targets.push(path.trim());
      staged = undefined; // Worker consumed or discarded the stage.
    } catch (error: any) {
      results.push({ name: file.name, success: false, error: error.message });
    } finally {
      if (staged) await discardStage(staged.stagedPath, staged.stagedIdentity);
    }
  }
  return { results, targets, uploaded };
}
