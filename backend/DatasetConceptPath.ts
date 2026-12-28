import { access, readdir } from 'node:fs/promises';
import { basename } from 'node:path';
import { datasetFolder, datasetImages, datasetLayout } from './native/DatasetCatalog';

export async function isFlatDatasetConcept(datasetPath: string): Promise<boolean> {
  if (datasetFolder(basename(datasetPath), 'route')) return true;
  try {
    const entries = await readdir(datasetPath, { withFileTypes: true });
    const nested = entries.some(entry => entry.isDirectory() && datasetFolder(entry.name, 'route'));
    return !!(datasetLayout(datasetImages(entries, true).imageCount, +nested) & 1);
  } catch {
    return false;
  }
}

export async function resolveDatasetConceptPath(
  datasetName: string,
  conceptFolder: string,
  resolveDatasetPathSafe: (...segments: string[]) => Promise<string | null>,
): Promise<string | null> {
  const datasetPath = await resolveDatasetPathSafe(datasetName);
  if (!datasetPath) return null;
  const nestedPath = await resolveDatasetPathSafe(datasetName, conceptFolder);
  if (!nestedPath || datasetName !== conceptFolder) return nestedPath;
  // A same-name subfolder outranks a flat root. Recheck containment
  // after the asynchronous probe before handing the path to a caller.
  const exists = await access(nestedPath).then(() => true, () => false);
  if (!exists && await isFlatDatasetConcept(datasetPath)) return resolveDatasetPathSafe(datasetName);
  return resolveDatasetPathSafe(datasetName, conceptFolder);
}

export function datasetConceptImagePath(datasetName: string, conceptFolder: string, filename: string, flat: boolean): string {
  return flat
    ? `/User/Datasets/${datasetName}/${filename}`
    : `/User/Datasets/${datasetName}/${conceptFolder}/${filename}`;
}
