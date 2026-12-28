import { extname } from 'node:path';
export { replaceCanvasFile } from './native/CanvasTransfer';

// Each service owns its own queue. Failure releases just that operation,
// while a failed startup recovery continues to block every mutation.
export function projectQueue(root: (id: string) => string, recovered: () => Promise<void>) {
  const operations = new Map<string, Promise<unknown>>();
  return async function locked<T>(id: string, action: () => Promise<T>): Promise<T> {
    const path = root(id);
    const key = process.platform === 'win32' ? path.toLowerCase() : path;
    const previous = operations.get(key) || Promise.resolve();
    const operation = previous.catch(() => undefined).then(recovered).then(action);
    operations.set(key, operation);
    try { return await operation; }
    finally { if (operations.get(key) === operation) operations.delete(key); }
  };
}

const IMAGE_EXTENSIONS = new Set(['.avif', '.bmp', '.gif', '.jpeg', '.jpg', '.png', '.tif', '.tiff', '.webp']);

export interface CanvasReplacementHooks {
  forceBackupPath?: boolean;
  afterBackupCreated?: (paths: {
    temporaryPath: string;
    finalPath: string;
    backupPath: string;
  }) => void | Promise<void>;
}

export function safeStoredFilename(value: unknown): string {
  const filename = String(value || '').trim().replace(/\\/g, '/').split('/').pop() || '';
  if (!/^[a-z0-9._-]+$/i.test(filename) || !IMAGE_EXTENSIONS.has(extname(filename).toLowerCase())) return '';
  return filename;
}
