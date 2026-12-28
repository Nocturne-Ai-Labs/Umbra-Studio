import { randomUUID } from 'node:crypto';
import { lstat, open, rename, unlink } from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';
import { extname } from 'node:path';
import { replacePngMetadata } from './PngTextMetadata';
import { embedJpegGenerationMetadata } from './GenerationMetadataExport';
import { generationRules } from './native/GenerationRules';

function sameFile(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino;
}

function unchanged(before: BigIntStats, after: BigIntStats) {
  return generationRules().stampRevision(
    +(before.isFile() && after.isFile()),
    +(before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs),
    +sameFile(before, after),
    Number(before.size), Number(after.size),
  ) === 1;
}

// Build the new image beside its destination. A failed transform or partial
// write must never truncate the original. Check the handle and path again
// before publication. The OS rename itself cannot compare revisions.
export async function rewriteImageFile(path: string, transform: (input: Buffer) => Buffer) {
  const expected = await lstat(path, { bigint: true });
  if (!expected.isFile()) throw new Error('Metadata destination must be a regular file.');
  const source = await open(path, 'r');
  let input: Buffer;
  try {
    if (!unchanged(expected, await source.stat({ bigint: true }))) throw new Error('Metadata source changed.');
    input = await source.readFile();
  } finally {
    await source.close();
  }
  const output = transform(input);
  const temporary = path + '.' + randomUUID() + '.metadata.tmp';
  const target = await open(temporary, 'wx', Number(expected.mode & 0o777n));
  let owned: BigIntStats | undefined;
  let published = false;
  try {
    let staged: BigIntStats;
    try {
      owned = await target.stat({ bigint: true });
      await target.writeFile(output);
      staged = await target.stat({ bigint: true });
    } finally {
      await target.close();
    }
    if (Number(staged.size) !== output.length || !unchanged(staged, await lstat(temporary, { bigint: true }))) {
      throw new Error('Staged metadata changed.');
    }
    if (!unchanged(expected, await lstat(path, { bigint: true }))) throw new Error('Metadata source changed.');
    await rename(temporary, path);
    published = true;
  } finally {
    if (!published && owned) {
      const left = await lstat(temporary, { bigint: true }).catch(() => undefined);
      if (left && sameFile(owned, left)) await unlink(temporary).catch(() => undefined);
    }
  }
}

/** Stamp output identifiers without re-encoding pixels or altering JPEG quality. */
export async function stampGeneratedImageMetadata(path: string, key: string, value: string): Promise<void> {
  const extension = extname(path).toLowerCase();
  if (extension === '.png') {
    await rewriteImageFile(path, bytes => replacePngMetadata(bytes, new Map([[key, value]])));
  } else if (extension === '.jpeg' || extension === '.jpg') {
    await rewriteImageFile(path, bytes => embedJpegGenerationMetadata(bytes, { [key]: value }));
  }
}
