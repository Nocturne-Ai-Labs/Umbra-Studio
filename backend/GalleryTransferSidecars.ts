import * as fs from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';
import { dirname } from 'node:path';
import { copyFileExclusive } from './FsTransferCopy';
import { FileCheck, sameEntry } from './native/FileWorker';
import { mediaSidecarOwned, mediaSidecarPlan, type MediaPair, type MediaSidecar } from './native/MediaTransfer';

type Authorize = (path: string) => Promise<boolean>;

async function requireAllowed(authorize: Authorize | undefined, source: string, targets: string[]) {
  if (authorize && (!(await authorize(source)) || !(await Promise.all(targets.map(path => authorize(path)))).every(Boolean))) {
    throw new Error('Sidecar resolves outside allowed roots');
  }
}

async function unchanged(path: string, expected: BigIntStats) {
  const current = await fs.lstat(path, { bigint: true }).catch(() => null);
  return sameEntry(current, expected, FileCheck.Open) && current?.ctimeNs === expected.ctimeNs;
}

async function transferSidecar(group: MediaSidecar, authorize?: Authorize) {
  const { source, targets } = group;
  await requireAllowed(authorize, source, targets);
  const before = await fs.lstat(source, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!before?.isFile()) return;

  // Keep an expected identity across every copy, including a late destination.
  // Exclusive creation never overwrites a pre-existing caption or metadata.
  const copies: BigIntStats[] = [];
  for (const target of targets) {
    await fs.mkdir(dirname(target), { recursive: true });
    await requireAllowed(authorize, source, [target]);
    copies.push(await copyFileExclusive(source, target, undefined, undefined, before));
  }
  if (!group.release) return;
  await requireAllowed(authorize, source, targets);
  if (await mediaSidecarOwned(group)) return;
  // A prior destination may have been replaced while the last one copied.
  // On uncertainty leave the source and all successful transfers intact.
  for (let i = 0; i < targets.length; i++) {
    if (!await unchanged(targets[i], copies[i])) throw new Error('Destination changed during transfer; source retained');
  }
  if (!await unchanged(source, before)) throw new Error('Source changed during transfer; original retained');
  await fs.unlink(source);
}

export async function transferGalleryMediaSidecars(pairs: MediaPair[], mode: 'move' | 'copy', authorize?: Authorize): Promise<string[]> {
  const warnings: string[] = [];
  if (!pairs.length) return warnings;
  for (const group of await mediaSidecarPlan(pairs, mode)) {
    try { await transferSidecar(group, authorize); }
    catch (error) {
      warnings.push(`Sidecar for ${group.source}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return warnings;
}
