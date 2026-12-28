import { join } from 'node:path';
import { setupRules as api } from './DependencyPolicy';

type Identity = { directory: boolean; link: boolean; reparse: boolean; dev: bigint; ino: bigint; birth: bigint };
type File = { file: boolean; link: boolean; empty: boolean; stamp: string };
type Entry = { name: string; isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean };
type Scan = {
  directory(path: string): Identity;
  entries(path: string): Entry[];
  file(path: string): File;
  git(root: string): { names: string; current(): boolean } | undefined;
  remove(path: string): void;
};
let pointer = 0;

function decide(stage: number, a: boolean, b: boolean, c: boolean, d: boolean, name = '') {
  if (name.length > 512) return 0;
  if (!api) {
    if (stage === 0) {
      if (c || !name || /[\0/\\\uFFFD]/.test(name)) return 0;
      if (a) return name === '.' || name === '..' ? 0 : 1;
      return b && /^put_.*_here$/i.test(name) ? 2 : 0;
    }
    if (stage === 1) return +(a && b && c && d);
    if (stage === 2) return !a ? -1 : +(!b && c && d);
    return +(a && !b && !c && d);
  }
  if (!pointer) pointer = api.blood_alloc(1024, 16);
  if (!pointer) throw new Error('Missing setup rule buffer.');
  if (name) {
    const field = new Uint16Array(api.memory.buffer, pointer, name.length);
    for (let i = 0; i < name.length; i++) field[i] = name.charCodeAt(i);
  }
  return api.comfySetupPlaceholder(pointer, name.length, stage, +a, +b, +c, +d);
}

// This cleanup is optional. A failed inspection or stale snapshot must
// leave the file alone and allow the normal checkout to report collisions.
export function clearComfyPlaceholders(root: string, io: Scan, windows = process.platform === 'win32') {
  type Guard = { path: string; stamp: string; key: string };
  type Candidate = { path: string; key: string; stamp: string; parents: Guard[] };
  const candidates: Candidate[] = [];
  const key = (path: string) => windows ? path.toLowerCase() : path;
  function folder(path: string) {
    try {
      const { directory, link, reparse, dev, ino, birth } = io.directory(path);
      if (decide(3, directory, link, reparse, !!ino) === 1) return [dev, ino, birth].join(':');
    } catch { /* unavailable */ }
  }
  function file(path: string) {
    try {
      const { file, link, empty, stamp } = io.file(path);
      if (decide(1, file, !link, empty, !!stamp) === 1) return stamp;
    } catch { /* unavailable */ }
  }
  const rootStamp = folder(root);
  if (!rootStamp) return 0;
  const frames = [{ path: join(root, 'models'), prefix: 'models', parents: [{ path: root, stamp: rootStamp, key: '' }] }];
  while (frames.length) {
    const { path, prefix, parents } = frames.pop()!;
    const stamp = folder(path);
    if (!stamp) continue;
    let entries: Entry[];
    try { entries = io.entries(path); } catch { continue; }
    if (entries.some(entry => entry.name.toLowerCase() === '.git')) continue;
    const chain = [...parents, { path, stamp, key: key(prefix) }];
    for (const entry of entries) {
      const kind = decide(0, entry.isDirectory(), entry.isFile(), entry.isSymbolicLink(), false, entry.name);
      if (!kind) continue;
      const child = join(path, entry.name), name = prefix + '/' + entry.name;
      if (kind === 1) frames.push({ path: child, prefix: name, parents: chain });
      if (kind === 2) {
        const current = file(child);
        if (current) candidates.push({ path: child, key: key(name), stamp: current, parents: chain });
      }
    }
  }
  if (!candidates.length || folder(root) !== rootStamp) return 0;
  let inventory: ReturnType<Scan['git']>;
  try { inventory = io.git(root); } catch { return 0; }
  const raw = inventory?.names;
  const ok = typeof raw === 'string' && (!raw || raw.endsWith('\0')) && !raw.includes('\uFFFD');
  const tracked = new Set(ok ? raw!.split('\0').slice(0, -1).map(key) : []);
  let removed = 0;
  for (const item of candidates) {
    const owned = tracked.has(item.key) || item.parents.some(parent => tracked.has(parent.key));
    const ready = decide(2, ok, owned, true, true);
    if (ready < 0) return 0;
    if (ready !== 1) continue;
    try { if (!inventory?.current()) break; } catch { break; }
    const current = item.parents.every(parent => folder(parent.path) === parent.stamp);
    const same = current && file(item.path) === item.stamp;
    if (decide(2, ok, owned, current, same) !== 1) continue;
    try { io.remove(item.path); removed++; } catch { /* checkout handles the collision */ }
  }
  return removed;
}
