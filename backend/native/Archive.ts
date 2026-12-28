import { constants } from 'node:fs';
import * as fs from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { runBlood } from './BloodSession';

type ArchiveOperation = 'dataset' | 'gallery' | 'list';
export type ArchiveEntry = {
  name: string;
  directory: boolean;
  size: number;
  mtimeMs: number;
  store: boolean;
  stamp?: string;
};

type ArchiveFolder = {
  entries: ArchiveEntry[];
  mtimeMs: number;
  files: number;
  bytes: number;
  skippedLinks: number;
};

export function scanArchiveFolder(action: ArchiveOperation, directory: string, options: { label?: string; relative?: string } = {}) {
  // Listing finished exports stays responsive during a large tree scan.
  return runBlood<ArchiveFolder>('archive', { action, directory, ...options }, { lane: action, timeoutMs: 120_000 });
}

// Both services receive a server-authorized root. Check the live path again
// before descending and opening, including ancestors replaced after scanning.
export async function checkedArchivePath(root: string, path: string) {
  const real = await fs.realpath(path);
  const subpath = relative(root, real);
  if (isAbsolute(subpath) || subpath === '..' || subpath.startsWith('..' + sep) || relative(path, real)) {
    throw new Error('Source link changed or points outside the selected folder');
  }
  return real;
}

export async function openArchiveSource(root: string, path: string, entry: Pick<ArchiveEntry, 'name' | 'size' | 'mtimeMs'>) {
  const real = await checkedArchivePath(root, path);
  const handle = await fs.open(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size !== entry.size || stat.mtimeMs !== entry.mtimeMs) {
      throw new Error(`Source changed while packing: ${entry.name}`);
    }
    return handle;
  } catch (error) {
    await handle.close().catch(() => {});
    throw error;
  }
}
