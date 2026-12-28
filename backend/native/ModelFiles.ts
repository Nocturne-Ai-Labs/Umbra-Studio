import type { BigIntStats } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { runBlood } from './BloodSession';

type Mutation = 'move' | 'copy' | 'delete';
type Item = { sourcePath: string; targetFullPath?: string };
type Settlement = {
  results: Array<{ path: string; success: boolean; error?: string; newPath?: string; isDirectory?: boolean; size?: number }>;
  confirmed: number;
  successfulPaths: number;
  message: string;
};

export function selectModelFiles(mode: Mutation, paths: string[], destination: string) {
  return runBlood<{ indices: number[]; message: string }>('model-files', { action: 'select', mode, paths, destination });
}

export function settleModelFiles(mode: Mutation, requested: string[], items: Item[], replies: unknown) {
  return runBlood<Settlement>('model-files', {
    action: 'settle', mode, requested, paths: items.map(item => item.sourcePath),
    targets: mode === 'delete' ? [] : items.map(item => item.targetFullPath ?? ''),
    replies: Array.isArray(replies) ? replies : [],
  });
}

export function repairModelFiles(inventory: { models: string[]; snapshots: string[] }, selected: string) {
  return runBlood<{ models: string[]; owners: { index: number; name: string }[] }>('model-files', {
    action: 'inventory', ...inventory, selected,
  });
}

type Candidate = { owner: number; modern: boolean; leaf: string; target: string; revision: string };
type Observation = { oldPath: string; nextPath: string; revision: string };
type Access = {
  regular: (path: string) => Promise<BigIntStats | null>;
  directory: (path: string) => Promise<boolean>;
};

export function modelFileRevision(stat: BigIntStats | null) {
  return stat ? [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':') : null;
}

export function leafIn(folder: string, name: string) {
  if (!name || basename(name) !== name || name === '.' || name === '..' || name.includes('\0')) {
    throw new Error('Invalid model artifact name');
  }
  return join(folder, name);
}

// Group by the exact authorized spelling, including case. Never cache a
// directory listing across mutations. Persist the stat from this observation
// so a replacement cannot inherit an earlier rename decision.
export async function observeModelFiles(paths: string[], access: Access, replacement = '') {
  const groups = new Map<string, string[]>();
  const observations = new Map<string, Observation[]>();
  for (const path of paths) {
    if (observations.has(path) || !await access.regular(path)) continue;
    observations.set(path, []);
    const parent = dirname(path);
    const group = groups.get(parent) ?? [];
    group.push(path);
    groups.set(parent, group);
  }
  for (const [parent, files] of groups) {
    const hidden = join(parent, '.umbra');
    const rows = await runBlood<Candidate[]>('model-files', {
      action: 'companions', directory: parent, includeHidden: await access.directory(hidden),
      models: files.map(path => basename(path)), replacement,
    });
    for (const row of rows) {
      const file = files[row.owner];
      if (!file || !Number.isInteger(row.owner)) throw new Error('Invalid model artifact owner');
      const folder = row.modern ? hidden : parent;
      const oldPath = leafIn(folder, row.leaf);
      const nextPath = leafIn(folder, row.target);
      const revision = modelFileRevision(await access.regular(oldPath));
      if (!revision || revision !== row.revision) throw new Error('Model artifact changed during selection');
      observations.get(file)!.push({ oldPath, nextPath, revision });
    }
  }
  return observations;
}
