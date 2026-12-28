import { lstat, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { generationRules } from './native/GenerationRules';

// Only a genuinely missing suffix is lexical. An unresolved existing
// entry (including a dangling junction or symlink) is never a missing leaf.
export async function canonicalCandidate(path: string): Promise<string> {
  let ancestor = resolve(path);
  const missing: string[] = [];
  while (true) {
    let physical: string;
    try {
      physical = await realpath(ancestor);
    } catch (error) {
      const parent = dirname(ancestor);
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === ancestor) throw error;
      const entry = await lstat(ancestor).catch((lookup: NodeJS.ErrnoException) => {
        if (lookup.code !== 'ENOENT') throw lookup;
        return null;
      });
      if (entry) throw new Error('Unresolved existing filesystem entry');
      missing.push(basename(ancestor));
      ancestor = parent;
      continue;
    }
    if (!missing.length) return resolve(physical);
    if (!(await stat(physical)).isDirectory()) throw new Error('Invalid filesystem ancestor');
    return resolve(physical, ...missing.reverse());
  }
}

export function isInsidePhysicalRoot(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return generationRules().runtimeScope(4, +isAbsolute(rel), rel.length, +rel.startsWith('..'), +(rel[2] === sep)) === 1;
}
