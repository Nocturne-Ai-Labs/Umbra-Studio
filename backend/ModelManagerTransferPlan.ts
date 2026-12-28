import { runBlood } from './native/BloodSession';
import { resolve } from 'node:path';
import { resolveAllowedExistingGalleryPath } from './GalleryPathAccess';

function pathKey(path: string): string {
  const normalized = resolve(path).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export async function isProtectedModelManagerRoot(path: string, roots: string[]): Promise<boolean> {
  const physicalPath = await resolveAllowedExistingGalleryPath(path, roots);
  // Fail closed if a previously authorized source cannot be rechecked.
  if (!physicalPath) return true;
  const source = pathKey(physicalPath);
  for (const root of roots) {
    const physicalRoot = await resolveAllowedExistingGalleryPath(root, [root]);
    if (!physicalRoot || source === pathKey(physicalRoot)) return true;
  }
  return false;
}

type ModelBundle = { path: string; artifacts: { oldPath: string; revision: string }[] };
type ModelTransfer = { sourceFullPath: string; targetFullPath: string; sourceStamp: string };

export function planModelManagerTransferTargets(directory: string, bundles: ModelBundle[]) {
  return runBlood<ModelTransfer[]>('model-artifacts', { action: 'transfer', directory, bundles });
}
