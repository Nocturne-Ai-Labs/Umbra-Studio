import * as fs from 'node:fs/promises';
import { runBlood } from './native/BloodSession';
import { BrowseCache } from './native/FsBrowse';

export function rawReadKind(path: string) {
  return runBlood<'media' | 'prompt' | 'denied'>('fs-requests', { action: 'read', path });
}

export function rawFileGuard(path: string, binary: boolean) {
  return runBlood<{ sidecar: boolean; linked: boolean }>('fs-requests', { action: 'guard', path, binary });
}

// This path has already passed the gallery and prompt scope checks. Keep
// bytes on this side of the worker boundary. Check the opened file before
// reading so a replaced path cannot redirect a pending request.
export async function readAuthorizedFile(path: string, signal?: AbortSignal): Promise<Response> {
  signal?.throwIfAborted();
  try {
    const before = await fs.lstat(path, { bigint: true });
    if (!before.isFile()) return new Response('Not a file', { status: 400 });
    const file = await fs.open(path, 'r');
    try {
      const opened = await file.stat({ bigint: true });
      if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) {
        return new Response('Invalid path', { status: 403 });
      }
      signal?.throwIfAborted();
      const bytes = await file.readFile();
      signal?.throwIfAborted();
      return new Response(bytes);
    } finally { await file.close(); }
  } catch (error: any) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return new Response('File not found', { status: 404 });
    throw error;
  }
}

export type FolderSummary = {
  path: string; signature?: string; subfolderCount: number;
  imageCount: number; videoCount: number; totalMediaCount: number;
};

type Stored = { physical: string; value: FolderSummary };
type Loading = { physical: string; promise: Promise<FolderSummary | null> };

// Install ownership before the first stat. A refresh, invalidation, or
// change of physical target retires the request even if it finishes last.
export class FsFolderSummaries {
  private readonly cache = new BrowseCache<Stored>('summary');
  private readonly pending = new Map<string, Loading>();

  invalidate(matches: (key: string) => boolean) {
    for (const key of this.cache.keys()) if (matches(key)) this.cache.delete(key);
    for (const key of this.pending.keys()) if (matches(key)) this.pending.delete(key);
  }

  async get(key: string, physical: string, load: () => Promise<FolderSummary | null>) {
    const entry = this.cache.get(key);
    if (entry?.physical === physical) return entry.value;
    if (entry) this.cache.delete(key);
    const seen = this.pending.get(key);
    if (seen?.physical === physical) return seen.promise;
    const owner = { physical, promise: Promise.resolve().then(load) };
    this.pending.set(key, owner);
    try {
      const value = await owner.promise;
      if (value && this.pending.get(key) === owner) {
        this.cache.set(key, { physical, value });
      }
      return value;
    } finally {
      if (this.pending.get(key) === owner) this.pending.delete(key);
    }
  }
}
