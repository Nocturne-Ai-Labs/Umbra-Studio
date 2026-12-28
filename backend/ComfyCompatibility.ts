import { randomUUID } from 'node:crypto';
import { type BigIntStats } from 'node:fs';
import { lstat, open, readdir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { patchVhsSource } from './native/SetupLaunch';

const maxBytes = 4 * 1024 * 1024;
const inspect = (path: string) => lstat(path, { bigint: true });
const same = (a: BigIntStats, b: BigIntStats) => a.dev === b.dev && a.ino === b.ino;
const current = (a: BigIntStats, b: BigIntStats) =>
  b.isFile() && b.nlink === 1n && same(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;

// Patch the exact regular file observed at discovery. Leave unknown layouts,
// linked components, concurrent changes and larger custom bundles untouched.
export async function patchVideoHelperSuite(root: string, plan = patchVhsSource): Promise<number> {
  if (!root.trim()) return 0;
  const nodes = join(root.trim(), 'custom_nodes');
  const parents = [nodes];
  const directories = [await inspect(nodes)];
  if (!directories[0].isDirectory()) return 0;
  const directory = (await readdir(nodes, { withFileTypes: true }))
    .find(entry => entry.isDirectory() && entry.name.toLowerCase() === 'comfyui-videohelpersuite');
  if (!directory) return 0;
  let dir = nodes;
  for (const component of [directory.name, 'web', 'js']) {
    dir = join(dir, component);
    const info = await inspect(dir);
    if (!info.isDirectory()) return 0;
    parents.push(dir);
    directories.push(info);
  }
  const path = join(dir, 'VHS.core.js');
  const before = await inspect(path);
  if (!before.isFile() || before.nlink !== 1n || !(before.mode & 0o222n) ||
      before.size <= 0n || before.size > BigInt(maxBytes)) return 0;

  const source = Buffer.alloc(Number(before.size));
  // Require write access to the original even though replacement uses a
  // temporary file. Never use a writable directory to bypass file access.
  const file = await open(path, 'r+');
  try {
    if (!current(before, await file.stat({ bigint: true }))) return 0;
    let pos = 0;
    while (pos < source.length) {
      const { bytesRead } = await file.read(source, pos, source.length - pos, pos);
      if (!bytesRead) return 0;
      pos += bytesRead;
    }
  } finally { await file.close(); }
  const result = await plan(source);
  if (!result.count) return 0;
  async function unchanged() {
    for (let i = 0; i < parents.length; i++) {
      const now = await inspect(parents[i]);
      if (!now.isDirectory() || !same(directories[i], now)) return false;
    }
    return current(before, await inspect(path));
  }
  if (!await unchanged()) return 0;
  const temp = path + '.' + randomUUID() + '.tmp';
  const output = await open(temp, 'wx', 0o600);
  let staged: BigIntStats | undefined;
  let published = false;
  try {
    try {
      staged = await output.stat({ bigint: true });
      await output.writeFile(result.bytes);
      await output.chmod(Number(before.mode & 0o777n));
      staged = await output.stat({ bigint: true });
    } finally { await output.close(); }
    if (!current(staged, await inspect(temp)) || !await unchanged()) return 0;
    await rename(temp, path);
    published = true;
    return result.count;
  } finally {
    if (!published && staged) {
      const pending = await inspect(temp).catch(() => null);
      if (pending?.isFile() && same(staged, pending)) await unlink(temp);
    }
  }
}

export async function applyComfyFrontendCompatibilityPatches(comfyRoot: string) {
  try {
    const applied = await patchVideoHelperSuite(comfyRoot);
    if (applied) console.log('[ComfyUI] Applied ' + applied + ' VHS compatibility patch(es) for embedded workflow stability.');
  } catch (error: any) {
    if (error?.code !== 'ENOENT') console.warn('[ComfyUI] Failed to apply VHS compatibility patch: ' + (error?.message || error));
  }
}
