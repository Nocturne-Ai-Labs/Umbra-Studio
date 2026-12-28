import * as fs from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, join } from 'node:path';
import { copyFileExclusive } from './FsTransferCopy';
import { generationRules } from './native/GenerationRules';
import { FileCheck, moveRetry, sameEntry } from './native/FileWorker';
import { checkUpload, stageKind, stageKinds, uploadLeaf, UploadPhase } from './native/ComfyStaging';

export async function copyMediaIntoComfyInput(
  sourcePath: string, inputDirectory: string, expected: BigIntStats, signal: AbortSignal,
) {
  await fs.mkdir(inputDirectory, { recursive: true });
  const filename = Date.now().toString(36) + '-' + randomBytes(8).toString('hex') + '-' + basename(sourcePath);
  const destPath = join(inputDirectory, filename);
  const copied = await copyFileExclusive(sourcePath, destPath, () => signal.throwIfAborted(), undefined, expected);
  return { filename, destPath, expected: copied };
}

export async function writeAllUploadedMediaBytes(
  writer: { write(bytes: Uint8Array): Promise<{ bytesWritten: number }> },
  bytes: Uint8Array, signal?: AbortSignal,
): Promise<number> {
  let offset = 0;
  const step = generationRules().fsUploadStep;
  while (offset < bytes.byteLength) {
    signal?.throwIfAborted();
    const count = step(2, 0, bytes.byteLength - offset, 0);
    const { bytesWritten } = await writer.write(bytes.subarray(offset, offset + count));
    if (!Number.isInteger(bytesWritten) || bytesWritten <= 0 || bytesWritten > count) {
      throw new Error('Media upload file write did not complete.');
    }
    offset += bytesWritten;
  }
  return offset;
}

export async function uploadComfyMedia(req: Request, root: string, link: typeof fs.link = fs.link) {
  const kind = stageKind((req.headers.get('x-umbra-media-kind') || '').trim().toLowerCase());
  const length = req.headers.get('content-length');
  const declared = length === null ? -1 : /^\d+$/.test(length) ? Number(length) : NaN;
  const check = (phase: UploadPhase, total = 0, chunk = 0) =>
    checkUpload(phase, kind, declared, total, chunk, req.signal.aborted);
  check(UploadPhase.Headers);
  const leaf = uploadLeaf(req.headers.get('x-umbra-file-name') || '', kind);
  const body = req.body;
  if (!body) check(UploadPhase.End);

  await fs.mkdir(root, { recursive: true });
  const filename = Date.now().toString(36) + '-' + randomBytes(4).toString('hex') + '-' + leaf;
  const destPath = join(root, filename);
  const temporary = destPath + '.upload';
  const handle = await fs.open(temporary, 'wx');
  let owner: BigIntStats | undefined;
  let complete: BigIntStats | undefined;
  let size = 0;
  try {
    try {
      owner = await handle.stat({ bigint: true });
      const reader = body!.getReader();
      const cancel = () => { void reader.cancel().catch(() => undefined); };
      req.signal.addEventListener('abort', cancel, { once: true });
      try {
        req.signal.throwIfAborted();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          check(UploadPhase.Chunk, size, value.byteLength);
          size += await writeAllUploadedMediaBytes(handle, value, req.signal);
        }
        check(UploadPhase.End, size);
      } catch (error) {
        cancel();
        throw error;
      } finally {
        req.signal.removeEventListener('abort', cancel);
        reader.releaseLock();
      }
      await handle.sync();
    } finally { await handle.close(); }

    // A successful rename would overwrite a late arrival. Link exclusively,
    // or use the same exclusive-copy fallback as Gallery on unsupported drives.
    const current = await fs.lstat(temporary, { bigint: true });
    if (!sameEntry(current, owner, FileCheck.Linked) || current.size !== BigInt(size) || current.nlink !== 1n) {
      throw new Error('Media upload file changed.');
    }
    complete = current;
    req.signal.throwIfAborted();
    try {
      await link(temporary, destPath);
    } catch (error: any) {
      if (moveRetry(error?.code, 0, 0, true) !== -1) throw error;
      const copied = await copyFileExclusive(temporary, destPath, () => req.signal.throwIfAborted(), undefined, complete);
      return { filename, destPath, kind: stageKinds[kind], size, expected: copied };
    }
    const published = await fs.lstat(destPath, { bigint: true });
    if (!sameEntry(published, complete, FileCheck.Open)) throw new Error('Media upload file changed.');
    return { filename, destPath, kind: stageKinds[kind], size, expected: published };
  } finally {
    const current = await fs.lstat(temporary, { bigint: true }).catch(() => null);
    if (owner && sameEntry(current, complete || owner, complete ? FileCheck.Snapshot : FileCheck.Linked)) {
      await fs.unlink(temporary).catch(() => undefined);
    }
  }
}
