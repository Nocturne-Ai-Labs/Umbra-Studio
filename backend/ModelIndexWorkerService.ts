import { runBlood } from './native/BloodSession';

export type ModelRootDescriptor = {
  key: 'user' | 'comfyui' | 'aitoolkit';
  label: string;
  path: string;
  fullPath: string;
};

type Folder = { path: string; fullPath: string; includeMetadata?: boolean };
type Row = { name: string; path: string };
type Summary = { path: string; folderCount: number; fileCount: number };
type Tree = { path: string; folders: (Row & { hasChildren: boolean })[] };
type ModelFile = Row & {
  size: number; modifiedMs: number; extension: string; modelType: string;
  snapshot?: Record<string, unknown>;
};
type Listing = {
  path: string; folders: (Row & Summary)[]; files: ModelFile[];
  counts: { folders: number; files: number }; complete: boolean;
};
type Recursive = { path: string; recursive: true; folders: number; files: ModelFile[]; counts: { files: number } };
type Operation = 'root' | 'tree' | 'summary' | 'list' | 'recursive' | 'repair-folders' | 'repair-inventory' | 'inpaint';

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const byName = (a: Row, b: Row) => collator.compare(a.name, b.name);
const clientPath = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '');
const cachePath = (path: string) => {
  const key = clientPath(path);
  return process.platform === 'win32' ? key.toLowerCase() : key;
};

// All scans and snapshot reads run in Blood. Preserve the user's locale for
// name sorting, and share a scan across simultaneous requests for one folder.
export class ModelIndexWorkerService {
  private disposed = false;
  private readonly cache = new Map<string, { folder: string; expires: number; result: Promise<unknown> }>();

  constructor(private readonly options: { sourceRoot: string }) {}

  private async scan<T>(operation: Operation, folder: Folder, sort?: (value: T) => void): Promise<T> {
    if (this.disposed) throw new Error('Model index worker service has been disposed');
    const path = clientPath(folder.path);
    const fullPath = folder.fullPath;
    const includeMetadata = folder.includeMetadata !== false;
    const normalized = cachePath(fullPath);
    const key = JSON.stringify([operation, normalized, path, includeMetadata]);
    const now = performance.now();
    const cached = this.cache.get(key);
    if (cached && cached.expires > now) return cached.result as Promise<T>;

    const recursive = operation === 'recursive' || operation === 'repair-folders' || operation === 'inpaint';
    const result = runBlood<T>('model-index', { operation, path, fullPath, includeMetadata }, {
      sourceRoot: this.options.sourceRoot,
      lane: recursive ? 'model-recursive' : 'model-index',
      timeoutMs: recursive ? 120_000 : 60_000,
    }).then(value => {
      if (this.disposed) throw new Error('Model index worker disposed');
      sort?.(value);
      return value;
    });
    if (recursive || operation === 'root' || operation === 'repair-inventory') return result;

    // Cache the promise before awaiting it. Invalidation removes the promise
    // itself, so an older scan cannot repopulate the cache after a mutation.
    const entry = { folder: normalized, expires: Infinity, result };
    this.cache.set(key, entry);
    for (const [id, previous] of this.cache) {
      if (previous.expires <= now || this.cache.size > 256) this.cache.delete(id);
    }
    try {
      const value = await result;
      entry.expires = performance.now() + 7_500;
      return value;
    } catch (error) {
      if (this.cache.get(key) === entry) this.cache.delete(key);
      throw error;
    }
  }

  async getRoots(roots: ModelRootDescriptor[]) {
    const rows = await Promise.all(roots.map(async root => {
      const summary = await this.scan<Summary | null>('root', root);
      return {
        ...root, path: clientPath(root.path), exists: !!summary,
        folderCount: summary?.folderCount ?? 0, fileCount: summary?.fileCount ?? 0,
      };
    }));
    return { roots: rows };
  }

  tree(folder: Folder) {
    return this.scan<Tree>('tree', folder, row => row.folders.sort(byName));
  }

  list(folder: Folder) {
    return this.scan<Listing>('list', folder, row => {
      row.folders.sort(byName);
      row.files.sort(byName);
    });
  }

  recursive(folder: Folder) {
    return this.scan<Recursive>('recursive', folder, row => row.files.sort((a, b) => collator.compare(a.path, b.path)));
  }

  repairFolders(fullPath: string) {
    return this.scan<string[]>('repair-folders', { fullPath, path: '' });
  }

  repairInventory(fullPath: string, includeMetadata: boolean) {
    return this.scan<{
      models: string[]; snapshots: string[];
      thumbnails: Array<{ owner: string; modern: boolean; leaf: string }>;
    }>('repair-inventory', { fullPath, path: '', includeMetadata });
  }

  async inpaint(fullPath: string) {
    const names = await this.scan<string[]>('inpaint', { fullPath, path: '' });
    return Array.from(new Set(names)).sort((a, b) => a.localeCompare(b));
  }

  summary(folder: Folder) {
    return this.scan<Summary>('summary', folder);
  }

  async invalidatePaths(fullPaths: string[]) {
    for (const path of fullPaths) {
      const key = cachePath(path);
      if (!key) continue;
      for (const [id, entry] of this.cache) {
        if (entry.folder === key || entry.folder.startsWith(key + '/')) this.cache.delete(id);
      }
    }
    return { success: true };
  }

  dispose() {
    this.disposed = true;
    this.cache.clear();
  }
}
