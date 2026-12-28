import type { BigIntStats } from 'node:fs';
import { runBlood, withFileStream } from './BloodSession';
import type { FsPayload } from '../FsWorkerService';

export async function ensureWorkerParent(path: string) {
  const created = await runBlood<boolean>('file-tasks', { action: 'parent', paths: [path] });
  if (typeof created !== 'boolean') throw new Error('Invalid folder acknowledgement');
  return created;
}

// Blood owns sampling, identity comparison, pacing and the retry budget.
// Keep the continuation local to this file and check cancellation between
// observations, even if a cloud provider keeps changing the destination.
type Observation = { attempt: number; confirmations: number; expected: object };

export async function waitForWorkerFile(path: string, checkCancelled: () => void) {
  let previous: Observation | undefined;
  for (;;) {
    checkCancelled();
    const result: true | Observation = await runBlood<true | Observation>('file-tasks', {
      action: 'stability', paths: [path], attempt: previous?.attempt,
      confirmations: previous?.confirmations, expected: previous?.expected,
    }, { lane: 'cloud' });
    if (result === true) return;
    if (!result?.expected || !Number.isSafeInteger(result.attempt) || result.attempt <= (previous?.attempt ?? 0)
      || !Number.isSafeInteger(result.confirmations)) throw new Error('Invalid cloud transfer observation');
    previous = result;
  }
}

export async function renameWorkerPath(source: string, target: string, original: BigIntStats, replace: boolean) {
  const expected = {
    kind: original.isFile() ? 'file' : original.isDirectory() ? 'folder' : original.isSymbolicLink() ? 'link' : '',
    device: String(original.dev), inode: String(original.ino), bytes: String(original.size), modified: String(original.mtimeNs),
  };
  const status = await runBlood<string>('file-tasks', {
    action: 'rename', paths: [source, target], expected, replace,
    folded: process.platform === 'win32' && source.toLowerCase() === target.toLowerCase(),
  });
  if (status !== 'moved' && status !== 'copy') throw new Error('Invalid rename acknowledgement');
  return status;
}

export function publishModelInspection(fullPath: string, content: string, createOnly: boolean, validate: () => Promise<void>) {
  return writeWorkerPath({ fullPath, content, encoding: 'utf8' }, { createOnly, validate });
}

// A model inspection gets a final host authorization check after fsync.
// Ordinary worker writes complete in a single round trip for small files.
export function writeWorkerPath(payload: FsPayload<'write'>, inspection?: { createOnly: boolean; validate(): Promise<void> }) {
  // Standard base64 travels unchanged. Preserve Bun's permissive decoding
  // of URL-safe and unpadded inputs without a second image-sized allocation
  // on the common path.
  const raw = payload.content ?? '';
  const direct = payload.encoding === 'base64' && raw.length % 4 === 0
    && /^[A-Za-z0-9+/]*={0,2}$/.test(raw);
  const data = direct ? null : Buffer.from(raw, payload.encoding === 'base64' ? 'base64' : 'utf8');
  const size = data ? data.length : raw.length / 4 * 3 - (raw.endsWith('==') ? 2 : raw.endsWith('=') ? 1 : 0);
  const width = 768 * 1024;
  return withFileStream('worker-write', async lane => {
    for (let offset = 0; ; offset += width) {
      const end = Math.min(offset + width, size);
      const last = end === size;
      let result = await runBlood<number | boolean | 'staged'>('worker-write', {
        inspect: !offset && !!inspection, createOnly: !offset && !!inspection?.createOnly,
        path: offset ? undefined : payload.fullPath, offset, last,
        content: data ? data.subarray(offset, end).toString('base64') : raw.slice(offset / 3 * 4, Math.ceil(end / 3) * 4),
      }, { lane });
      if (last && inspection) {
        if (result !== 'staged') throw new Error('Invalid inspection acknowledgement');
        await inspection.validate();
        result = await runBlood<boolean>('worker-write', { publish: true }, { lane });
      }
      if (last && typeof result === 'boolean') return result;
      if (last || result !== end) throw new Error('Invalid write acknowledgement');
    }
  });
}
