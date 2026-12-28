import { lstatSync } from 'node:fs';
import { basename, dirname, join, resolve, toNamespacedPath } from 'node:path';

type Identity = { directory: boolean; link: boolean; reparse: boolean; dev: bigint; ino: bigint; birth: bigint };
function reparsePoint(path: string) {
  if (process.platform !== 'win32') return false;
  // lstat may report an unfamiliar reparse tag as an ordinary directory.
  const { dlopen, ptr } = require('bun:ffi') as typeof import('bun:ffi');
  const lib = dlopen('kernel32.dll', { GetFileAttributesW: { args: ['ptr'], returns: 'u32' } });
  try {
    const wide = Buffer.from(toNamespacedPath(path) + '\0', 'utf16le');
    const attrs = lib.symbols.GetFileAttributesW(ptr(wide));
    return attrs === 0xffffffff || !(attrs & 0x10) || !!(attrs & 0x400);
  } finally { lib.close(); }
}
export function inspectDirectory(path: string): Identity {
  const stat = lstatSync(path, { bigint: true });
  return {
    directory: stat.isDirectory(), link: stat.isSymbolicLink(), reparse: reparsePoint(path),
    dev: stat.dev, ino: stat.ino, birth: stat.birthtimeNs,
  };
}

// Capture before displaying confirmation. Recheck in the same synchronous
// turn as the operation. Never rediscover a different target from a search.
export function confirmedToolPath(root: string, path: string, inspect = inspectDirectory) {
  const base = resolve(root), tools = join(base, 'Tools'), target = resolve(path);
  const name = basename(target);
  const hold = () => new Error('The selected tool folder changed or could not be verified. Refresh the tool list.');
  if (!name || dirname(target) !== tools || target !== join(tools, name)) throw hold();
  const identity = (folder: string) => {
    const { directory, link, reparse, dev, ino, birth } = inspect(folder);
    if (!directory || link || reparse || !ino || typeof ino !== 'bigint' ||
        typeof dev !== 'bigint' || typeof birth !== 'bigint') throw hold();
    return [dev, ino, birth].join(':');
  };
  const folders = [base, tools, target];
  const before = folders.map(identity);
  return () => {
    if (folders.some((folder, i) => identity(folder) !== before[i])) throw hold();
    return target;
  };
}
