import type { BigIntStats } from 'node:fs';
import { resolve } from 'node:path';
import { lstat, realpath, stat } from 'node:fs/promises';
import { withFileStream, runBlood } from './BloodSession';
import type { CopyProgress } from '../FsTransferCopy';
import { sameEntry, FileCheck } from './FileWorker';

type Stamp = { dev: string; ino: string; size: string; mtime: string };
type Frame = { exists: true } | { missing: true } | { created: Stamp } | { bytes: string } | { ready: Stamp } | { done: true };

// Callers that publish receipts need Bun's BigIntStats for the exact file
// pinned by Blood. Never hand them a path replacement from a racing writer.
async function observed(target: string, stamp: Stamp) {
  const info = await lstat(target, { bigint: true }).catch(() => null);
  if (!info?.isFile() || String(info.dev) !== stamp.dev || String(info.ino) !== stamp.ino
    || String(info.size) !== stamp.size || String(info.mtimeNs) !== stamp.mtime) {
    throw new Error('Destination changed during transfer; source retained');
  }
  return info;
}

export async function streamCopy(source: string, target: string, before: BigIntStats, noFollow: boolean,
  progress?: CopyProgress, onCreated?: (stat: BigIntStats) => void | Promise<void>) {
  const request = {
    source: noFollow ? resolve(source) : await realpath(source), target: resolve(target),
    expected: { dev: String(before.dev), ino: String(before.ino), size: String(before.size), mtime: String(before.mtimeNs), kind: 'file' },
    accessed: String(before.atimeNs), notify: !!(progress || onCreated),
  };
  return withFileStream('copy-stream', async lane => {
    const send = (body: object) => runBlood<Frame>('copy-stream', body, { lane, timeoutMs: 120_000 });
    const total = Number(before.size);
    let frame = await send(request);
    if ('exists' in frame || 'missing' in frame) {
      const code = 'exists' in frame ? 'EEXIST' : 'ENOENT';
      throw Object.assign(new Error(code + ': cannot create ' + target), { code, path: target });
    }
    if ('created' in frame) {
      if (onCreated) await onCreated(await observed(target, frame.created));
      progress?.(0, total, source);
      frame = await send({ next: true });
    }
    while ('bytes' in frame) {
      progress?.(Number(frame.bytes), total, source);
      frame = await send({ next: true });
    }
    if (!('ready' in frame)) throw new Error('Missing copy receipt');
    progress?.(total, total, source);
    const copied = await observed(target, frame.ready);
    if (!noFollow && !sameEntry(await stat(source, { bigint: true }).catch(() => null), before, FileCheck.Snapshot)) {
      throw new Error('Source changed during transfer; original retained');
    }
    if (!('done' in await send({ next: true }))) throw new Error('Unconfirmed file copy');
    return copied;
  });
}
