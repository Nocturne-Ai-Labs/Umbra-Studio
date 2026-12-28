import * as fs from 'fs/promises';
import { isAbsolute, join, relative, sep } from 'path';
import { datasetFolder, datasetImages, datasetLayout, newestFirst } from './native/DatasetCatalog';

function isInside(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

function isGone(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
    || (error as NodeJS.ErrnoException)?.code === 'ENOTDIR';
}

export async function mapBounded<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(items.length, Math.max(1, Math.floor(limit))) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  }));
  return results;
}

export async function listDatasetCatalog(datasetsDir: string, summaryOnly = false) {
  await fs.mkdir(datasetsDir, { recursive: true });
  const canonicalRoot = await fs.realpath(datasetsDir);
  const entries = await fs.readdir(datasetsDir, { withFileTypes: true });
  const datasets = await mapBounded(entries.filter(entry => entry.isDirectory()), 4, async (dir) => {
    const datasetPath = join(datasetsDir, dir.name);
    try {
      const canonicalDataset = await fs.realpath(datasetPath);
      if (!isInside(canonicalRoot, canonicalDataset)) return null;
      const [datasetStats, archiveStats, subEntries] = await Promise.all([
        fs.lstat(datasetPath),
        fs.lstat(join(datasetsDir, `${dir.name}.zip`)).catch(error => { if (isGone(error)) return null; throw error; }),
        fs.readdir(datasetPath, { withFileTypes: true }),
      ]);
      if (!datasetStats.isDirectory()) return null;
      const direct = datasetImages(subEntries, summaryOnly);
      const concepts = await mapBounded(subEntries.filter(entry => entry.isDirectory()), 8, async (conceptDir) => {
        const label = datasetFolder(conceptDir.name, 'nested');
        if (!label) return null;
        const conceptPath = join(datasetPath, conceptDir.name);
        try {
          const canonicalConcept = await fs.realpath(conceptPath);
          if (!isInside(canonicalRoot, canonicalConcept)) return null;
          const [conceptStats, files] = await Promise.all([
            fs.lstat(conceptPath),
            fs.readdir(conceptPath, { withFileTypes: true }),
          ]);
          if (!conceptStats.isDirectory()) return null;
          return {
            ...label, folder: conceptDir.name, modifiedMs: conceptStats.mtimeMs,
            ...datasetImages(files, summaryOnly),
          };
        } catch (error) {
          if (isGone(error)) return null;
          throw error;
        }
      });
      const nestedConcepts = concepts.filter((concept): concept is NonNullable<typeof concept> => concept !== null);
      const layout = datasetLayout(direct.imageCount, nestedConcepts.length);
      if (layout & 1) {
        nestedConcepts.unshift({
          ...datasetFolder(dir.name, 'flat')!, folder: dir.name, modifiedMs: datasetStats.mtimeMs, ...direct,
        });
      }
      return {
        name: dir.name,
        path: datasetPath,
        layout: layout === 1 ? 'flat' as const : 'legacy' as const,
        modifiedMs: datasetStats.mtimeMs,
        archive: archiveStats?.isFile() ? {
          path: join(datasetsDir, `${dir.name}.zip`),
          size: archiveStats.size,
          modifiedMs: archiveStats.mtimeMs,
        } : null,
        concepts: newestFirst(nestedConcepts),
      };
    } catch (error) {
      if (isGone(error)) return null;
      throw error;
    }
  });
  return newestFirst(datasets.filter((dataset): dataset is NonNullable<typeof dataset> => dataset !== null));
}
