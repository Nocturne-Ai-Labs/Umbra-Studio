import { runBlood, withFileStream } from './native/BloodSession';
import { streamCopy } from './native/CopyStream';
import { sameEntry, FileCheck } from './native/FileWorker';
import * as fs from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

export type CopyProgress = (bytes: number, total: number, path: string) => void;
type OnFile = (path: string) => Promise<void> | void;

// Keep the identity observed before progress callbacks, retries and opening a
// descriptor. A later file at the same path is not part of this operation.
function requireSameSource(current: BigIntStats, expected?: BigIntStats) {
  if (expected && !sameEntry(current, expected, FileCheck.Open)) {
    throw new Error('Source changed during transfer; original retained');
  }
}

// Own the destination exclusively; never replace a file created by another job.
export async function copyFileExclusive(source: string, target: string, onProgress?: CopyProgress, onCreated?: (stat: BigIntStats) => void | Promise<void>, expected?: BigIntStats) {
  const before = await (expected ? fs.lstat : fs.stat)(source, { bigint: true });
  requireSameSource(before, expected);
  return streamCopy(source, target, before, !!expected, onProgress, onCreated);
}

type TreeFrame = true | { exists: true } | { missing: true } | { start: string; total: string }
  | { link: string; target: string } | { file: string } | { commit: true } | { bytes: string } | { ready: unknown } | { verifying: true };

function portableStamp(stat: BigIntStats) {
  return { kind: stat.isFile() ? 'file' : stat.isDirectory() ? 'folder' : 'link',
    device: String(stat.dev), inode: String(stat.ino), bytes: String(stat.size), modified: String(stat.mtimeNs) };
}

export type TransferStamp = {
  kind: string; device: string; inode: string; high: string; mode: string; bytes: string; modified: string;
};
type TransferSource = BigIntStats | TransferStamp;

function isTransferStamp(value?: TransferSource): value is TransferStamp {
  return !!value && 'kind' in value;
}

async function transferTree(source: string, target: string, moving: boolean, progress?: CopyProgress,
  fileDone?: OnFile, expected?: TransferSource, beforeCommit?: (copied?: boolean) => void) {
  // Planned rows carry Blood's full identity through open, including the
  // upper half of a Windows file index. Standalone callers supply Bun stats.
  let stamp: ReturnType<typeof portableStamp>;
  if (isTransferStamp(expected)) stamp = expected;
  else {
    const stat = await fs.lstat(source, { bigint: true });
    requireSameSource(stat, expected);
    stamp = portableStamp(stat);
  }
  return withFileStream('transfer-tree', async lane => {
    const send = (body: object) => runBlood<TreeFrame>('transfer-tree', body, { lane, timeoutMs: 300_000 });
    let frame = await send({
      source: resolve(source), target: resolve(target), moving, progress: !!progress, watch: !!fileDone,
      expected: stamp,
    });
    let path = source, total = 0;
    while (frame !== true) {
      if ('exists' in frame || 'missing' in frame) {
        const code = 'exists' in frame ? 'EEXIST' : 'ENOENT';
        throw Object.assign(new Error(code + ': cannot create ' + target), { code, path: target });
      }
      if ('start' in frame) {
        path = frame.start;
        total = Number(frame.total);
        progress?.(0, total, path);
      } else if ('bytes' in frame) progress?.(Number(frame.bytes), total, path);
      else if ('ready' in frame) progress?.(total, total, path);
      else if ('file' in frame) await fileDone?.(frame.file);
      else if ('commit' in frame) beforeCommit?.(true);
      else if ('link' in frame && process.platform === 'win32') {
        const link = await fs.readlink(frame.link);
        const linked = await fs.stat(frame.link).catch(error => {
          if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
          throw error;
        });
        await fs.symlink(link, frame.target, linked?.isDirectory() ? isAbsolute(link) ? 'junction' : 'dir' : undefined);
      } else if (!('verifying' in frame)) throw new Error('Unexpected folder transfer event');
      frame = await send({ next: true });
    }
  });
}

export function copyTreeExclusive(source: string, target: string, progress?: CopyProgress, fileDone?: OnFile, expected?: TransferSource) {
  return transferTree(source, target, false, progress, fileDone, expected);
}

export function moveTreeExclusive(source: string, target: string, progress?: CopyProgress, fileDone?: OnFile, expected?: TransferSource, beforeCommit?: (copied?: boolean) => void) {
  return transferTree(source, target, true, progress, fileDone, expected, beforeCommit);
}

type Retry = <T>(label: string, operation: () => Promise<T>) => Promise<T>;

export async function moveEntryExclusive(source: string, target: string, progress: CopyProgress | undefined,
  retry: Retry, before: TransferSource, beforeCommit?: (copied?: boolean) => void) {
  const expected = isTransferStamp(before) ? before : portableStamp(before);
  const item = { sourcePath: source, sourceFullPath: resolve(source), targetFullPath: resolve(target) };
  if (expected.kind === 'file') progress?.(0, Number(expected.bytes), source);
  const result = await retry('rename', async () => {
    beforeCommit?.();
    const status = await runBlood<string>('transfer-batch', { mode: 'publish', items: [item], expected });
    if (status === 'exists') throw Object.assign(new Error('Destination already exists; original retained'), { code: 'EEXIST', path: target });
    if (status === 'busy') throw Object.assign(new Error('Cannot move this path; original retained'), { code: 'EBUSY' });
    if (status !== 'copy' && status !== 'moved') throw new Error('Move was not confirmed. Check both paths before retrying.');
    return status;
  });
  if (result === 'copy') await moveTreeExclusive(source, target, progress, undefined, before, beforeCommit);
}

export async function moveFileExclusive(source: string, target: string, progress?: CopyProgress,
  retry: Retry = (_label, operation) => operation(), expected?: BigIntStats, beforeCommit?: (copied?: boolean) => void) {
  const before = await fs.lstat(source, { bigint: true });
  requireSameSource(before, expected);
  if (!before.isFile()) throw new Error('Media source changed before move; original retained');
  return moveEntryExclusive(source, target, progress, retry, before, beforeCommit);
}
