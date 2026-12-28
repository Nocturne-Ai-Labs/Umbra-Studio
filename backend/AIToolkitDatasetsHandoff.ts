import * as fs from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { runBlood } from './native/BloodSession';

// SQLite opens the external database read-only with normal locking. For a
// WAL-mode database it can still create -shm and -wal sidecars. They belong
// to SQLite and may be in use by AI Toolkit. Studio must leave them alone.
export async function getAIToolkitDatasetsHandoff(
  toolPath: string,
  dataForgePath: string,
  localTarget: boolean,
): Promise<{ datasetsPath: string; datasetsShared: boolean; datasetsVerification: 'shared' | 'different' | 'unverified' }> {
  if (!toolPath || !localTarget) return { datasetsPath: '', datasetsShared: false, datasetsVerification: 'unverified' };

  let datasetsPath = join(toolPath, 'datasets');
  try {
    const root = resolve(toolPath);
    const directory = process.platform === 'win32' ? root.replaceAll('\\', '/') : root;
    const { folder } = await runBlood<{ folder: string }>('aitk', { directory }, {
      timeoutMs: 3000, deadline: performance.now() + 3000,
    });
    // AI Toolkit resolves relative settings from the Next process in <tool>/ui.
    if (folder.trim()) datasetsPath = resolve(toolPath, 'ui', folder);
  } catch {
    return { datasetsPath: '', datasetsShared: false, datasetsVerification: 'unverified' };
  }

  const [dataForgeReal, toolkitReal] = await Promise.all([
    fs.realpath(dataForgePath).catch(() => ''),
    fs.realpath(datasetsPath).catch(() => ''),
  ]);
  const normalize = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
  if (!dataForgeReal || !toolkitReal) {
    return { datasetsPath, datasetsShared: false, datasetsVerification: 'unverified' };
  }
  const datasetsShared = normalize(dataForgeReal) === normalize(toolkitReal);
  return { datasetsPath, datasetsShared, datasetsVerification: datasetsShared ? 'shared' : 'different' };
}
