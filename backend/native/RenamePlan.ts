import { lstat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { runBlood } from './BloodSession';

type RawItem = { oldPath?: string; path?: string; name?: string; newName?: string };
type Policy = {
  normalizeOutputPathInput(path: string): string;
  resolvePath(path: string): { fullPath: string } | null;
  isPathInsideAllowedRoots(path: string): boolean;
  authorize(path: string): Promise<string | null>;
};
type Decision = { leaf: string; target: string; error: string };
type Planned =
  | { oldPath: string; error: string }
  | { oldPath: string; resolved: { fullPath: string }; newPath: string };

// Reject unsafe leaves before resolving them and check the native reply again.
// Never send a lone UTF-16 surrogate that could invalidate the whole frame.
function safeLeaf(name: string) {
  return !!name && name !== '.' && name !== '..' && !/[\/\\\0\uD800-\uDFFF]/u.test(name)
    && !(process.platform === 'win32' && name.includes(':'));
}

// The caller performs one worker operation between yields. Candidate selection
// and reservation are batched, but publication must use fresh path authority.
export async function* planRenameBatch(raw: RawItem[], policy: Policy): AsyncGenerator<Planned> {
  const { normalizeOutputPathInput: normalize, resolvePath, isPathInsideAllowedRoots, authorize } = policy;
  const originals: Array<{ oldPath: string; fullPath: string; parent: string }> = [];
  const items = raw.map(item => {
    const oldPath = String(item?.oldPath || item?.path || '').trim();
    const name = String(item?.name || item?.newName || '').trim();
    const malformed = /[\uD800-\uDFFF]/u.test(oldPath);
    const key = malformed ? '\0' + JSON.stringify(oldPath) : normalize(oldPath);
    const fullPath = !malformed && oldPath ? resolvePath(oldPath)?.fullPath || '' : '';
    const parent = dirname(fullPath);
    originals.push({ oldPath, fullPath, parent });
    const valid = safeLeaf(name);
    const allowed = !!fullPath && valid && isPathInsideAllowedRoots(resolve(parent, name));
    return { key, source: normalize(fullPath), allowed, name: name && !valid ? '\0' : name, denied: false };
  });

  const reserved: string[] = [];
  async function plan(start: number) {
    // Never ask Blood to probe outside an authorized physical directory.
    const parents = new Map<string, boolean>();
    for (let i = start; i < items.length; i++) {
      const item = items[i];
      if (!item.allowed) continue;
      const { parent } = originals[i];
      if (!parents.has(parent)) parents.set(parent, !!(await authorize(parent)));
      item.denied = !parents.get(parent);
    }
    const rows = await runBlood<Decision[]>('rename-plan', { items, start, reserved });
    if (!Array.isArray(rows) || rows.length !== items.length - start ||
        rows.some(row => typeof row?.leaf !== 'string' || typeof row.target !== 'string' || typeof row.error !== 'string')) {
      throw new Error('Invalid native rename plan');
    }
    return rows;
  }

  let rows = await plan(0);
  let start = 0;
  for (let i = 0; i < items.length; i++) {
    const { oldPath, fullPath, parent } = originals[i];
    try {
      for (let attempt = 0; ; attempt++) {
        const { leaf, target, error } = rows[i - start];
        if (error) throw new Error(error);
        const item = items[i];
        if (!safeLeaf(leaf) || !fullPath || !item.allowed || item.denied) throw new Error('Invalid rename target');
        const newPath = resolve(parent, leaf);
        if (normalize(newPath) !== target || !isPathInsideAllowedRoots(newPath)) throw new Error('Access denied');
        // Keep prior reservations even if a source is denied or the worker
        // fails. A later replan must not silently reassign those names.
        if (target !== item.source) reserved.push(target);
        const checked = await Promise.all([authorize(fullPath), authorize(newPath)]);
        if (!checked[0] || !checked[1]) throw new Error('Access denied');
        if (target !== item.source) {
          const occupied = await lstat(newPath).catch(error => {
            if (error?.code === 'ENOENT') return null;
            throw error;
          });
          if (occupied) {
            if (attempt >= 3) throw new Error('Destination already exists; original retained');
            // A new arrival can displace the entire remaining sequence.
            rows = await plan(i);
            start = i;
            continue;
          }
          // Recheck authority after the asynchronous occupancy probe.
          const current = await Promise.all([authorize(fullPath), authorize(newPath)]);
          if (current[0] !== checked[0] || current[1] !== checked[1]) throw new Error('Access denied');
        }
        yield { oldPath, resolved: { fullPath }, newPath };
        break;
      }
    } catch (error: any) {
      yield { oldPath, error: String(error?.message || 'Failed to validate rename target') };
    }
  }
}
