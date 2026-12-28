import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { setImmediate as yieldToHost } from 'node:timers/promises';
import { runBlood } from './native/BloodSession';
import { galleryMediaType } from './native/GalleryRuntime';
import { generationRules } from './native/GenerationRules';

const WINDOWS = process.platform === 'win32';
type FolderActivity = { key: string; path: string; count: number; updatedAt: number };
type Badge = { id: string; count: number; direct: boolean };
type ActivityResult = { folders: Badge[][]; recent: number[] };

// Counts are updated only by successful output publishers, never by directory scans.
export class GeneratedMediaActivity {
  private readonly instance = randomUUID();
  private tail = Promise.resolve();
  private burst?: { paths: string[]; at: number }[];
  private readonly startedAt: number;

  constructor(private root: string, private statePath?: string, private now = Date.now) {
    this.startedAt = now();
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    this.burst = undefined;
    const result = this.tail.then(work);
    this.tail = result.then(() => {}, () => {});
    return result;
  }

  private async ledger(op: 'view' | 'publish' | 'drop' | 'flush', now: number, payload: object = {}) {
    const run = (keys?: string[]) => runBlood<{ resolve?: string[]; rows?: FolderActivity[]; epoch?: string }>(
      'activity-ledger', { op, now, started: this.startedAt, state: this.statePath ?? '', epoch: this.instance,
        windows: WINDOWS, ...payload, keys }, { lane: this.instance, keepAlive: true },
    );
    const result = await run();
    if (!result.resolve) return result;
    // A cold worker needs host-compatible path folding for legacy folder aliases.
    const restored = await run(await this.keys(result.resolve.map(path => this.resolvePath(path))));
    if (restored.resolve) throw new Error('Activity cache changed during restore.');
    return restored;
  }

  private resolvePath(path: string): string {
    const portable = path.replace(/\\/g, '/');
    const mapped = !isAbsolute(path) && (portable === 'User/Outputs' || portable.startsWith('User/Outputs/'))
      ? 'Tools/ComfyUI/output' + portable.slice('User/Outputs'.length)
      : path;
    return resolve(this.root, mapped);
  }

  private async keys(paths: string[], lane?: string): Promise<string[]> {
    const keys: string[] = [];
    for (let i = 0; i < paths.length; i += 512) {
      const batch = await runBlood<string[]>('media-activity', { action: 'resolve', paths: paths.slice(i, i + 512) }, { lane });
      // Full Unicode lowercasing must match the existing browser read IDs.
      for (const key of batch) keys.push(WINDOWS ? key.toLowerCase() : key);
    }
    return keys;
  }

  record(paths: string[]): void {
    if (!paths.length) return;
    // Coalesce queued notifications without delaying the first one. A read,
    // explicit flush or folder removal closes the current batch immediately.
    const item = { paths: paths.slice(), at: this.now() };
    if (this.burst && this.burst.length < 32) {
      this.burst.push(item);
      return;
    }
    const batch = [item];
    void this.enqueue(async () => {
      if (this.burst === batch) this.burst = undefined;
      const files: string[] = [];
      const ranges: { at: number; end: number }[] = [];
      for (const { paths, at } of batch) {
        const start = files.length;
        for (const path of paths) if (path && galleryMediaType(path)) files.push(this.resolvePath(path));
        if (files.length > start) ranges.push({ at, end: files.length });
      }
      if (!files.length) return;
      const folders = files.map(file => dirname(file));
      const unique = [...new Set(folders)];
      const keys = await this.keys([...files, ...unique]);
      const lookup = new Map(unique.map((path, i) => [path, keys[files.length + i]]));
      await this.ledger('publish', ranges[0].at, { ranges,
        files: keys.slice(0, files.length), paths: folders, directories: folders.map(path => lookup.get(path)!),
      });
    }).catch(error => console.warn('[GeneratedMediaActivity] Could not record notifications', error));
    this.burst = batch;
  }

  async forgetFolders(paths: string[]): Promise<void> {
    const roots = paths.filter(path => typeof path === 'string' && path.trim()).map(path => this.resolvePath(path));
    if (roots.length) await this.enqueue(async () => {
      await this.ledger('drop', this.now(), { paths: await this.keys(roots) });
    });
  }

  async snapshot(paths: string[], allowed: (path: string) => boolean, clientPath: (path: string) => string, recentLimit = 8, available = false) {
    // Snapshot the authorized rows before the native probes. A slow removable
    // drive on the polling lane must not hold up subsequent publications.
    const { rows, epoch } = await this.enqueue(() => this.ledger('view', this.now()));
    if (!rows || epoch === undefined) throw new Error('Invalid notification snapshot.');
    const entries: FolderActivity[] = [];
    for (const [i, entry] of rows.entries()) {
      if (i && i % 512 === 0) await yieldToHost();
      if (allowed(entry.path)) entries.push(entry);
    }
    if (!entries.length) {
      return { epoch, folders: paths.map(path => ({ path, entries: [] as Badge[] })), recentFolders: [] };
    }
    const keys = await this.keys(paths.map(path => this.resolvePath(path)), 'snapshot');
    const unique = [...new Set(keys)];
    const positions = new Map(unique.map((key, i) => [key, i]));
    const result = await runBlood<ActivityResult>('media-activity', {
      action: 'snapshot', paths: unique, windows: WINDOWS, available,
      folders: entries.map(entry => isAbsolute(entry.path) ? entry : { ...entry, path: this.resolvePath(entry.path) }),
    }, { lane: 'snapshot' });
    return {
      epoch,
      folders: paths.map((path, i) => ({ path, entries: result.folders[positions.get(keys[i])!] })),
      recentFolders: result.recent.slice(0, recentLimit).map(i => ({
        path: clientPath(entries[i].path), updatedAt: entries[i].updatedAt,
      })),
    };
  }

  availableSnapshot(paths: string[], allowed: (path: string) => boolean, clientPath: (path: string) => string) {
    return this.snapshot(paths, allowed, clientPath, 8, true);
  }

  async flush(): Promise<void> {
    try { await this.enqueue(() => this.ledger('flush', this.now())); }
    catch (error) { console.warn('[GeneratedMediaActivity] Could not save notification counts', error); }
  }
}

let activity: GeneratedMediaActivity | undefined;
let outputRoot: () => string = () => '';
export function configureGeneratedMediaActivity(root: string, statePath: string, getOutputRoot: () => string) {
  activity = new GeneratedMediaActivity(root, statePath);
  outputRoot = getOutputRoot;
  return activity;
}

export function recordGeneratedMediaOutputs(outputs: unknown[]) {
  if (!activity) return;
  if (!outputs.length) return;
  const rules = generationRules();
  const key = (path: string) => WINDOWS ? resolve(path).toLowerCase() : resolve(path);
  let previewRoots: string[] | undefined;
  const paths: string[] = [];
  for (const value of outputs) {
    if (!value || typeof value !== 'object') continue;
    const output = value as Record<string, unknown>;
    const path = [output.fullpath, output.fullPath, output.path].find(value => typeof value === 'string' && value.trim());
    const kind = !output.type || output.type === 'output' ? 0 : output.type === 'temp' ? 1 : 2;
    let saved = false;
    if (kind === 1 && typeof path === 'string' && isAbsolute(path)) {
      const candidate = key(path);
      previewRoots ??= ['temp', 'input'].map(name => key(resolve(outputRoot(), '..', name)));
      saved = !previewRoots.some(root => candidate === root || candidate.startsWith(root + sep));
    }
    const name = typeof output.filename === 'string' ? output.filename : '';
    const source = rules.activitySource(kind, +(typeof path === 'string'), +!!name, +saved);
    if (source === 1) paths.push(path as string);
    if (source === 2) paths.push(resolve(outputRoot(), typeof output.subfolder === 'string' ? output.subfolder : '', name));
  }
  activity.record(paths);
}
