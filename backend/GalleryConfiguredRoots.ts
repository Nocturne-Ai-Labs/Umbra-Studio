import { AsyncLocalStorage } from 'node:async_hooks';
import * as fs from 'node:fs/promises';
import { join } from 'node:path';
import { createGalleryPathAuthorizer } from './GalleryPathAccess';

type Snapshot = {
  trash: string;
  authorize: () => ReturnType<typeof createGalleryPathAuthorizer>;
};

// Use the same settings revision when authorizing a request and when
// resolving its virtual Trash paths later in a queue. No filesystem
// permission decision about an individual candidate is cached.
export function createConfiguredGalleryPaths(rootDir: string, resolveLiteral: (value: string) => string) {
  const context = new AsyncLocalStorage<Snapshot>();
  const path = join(rootDir, 'User', 'Config', 'settings.json');
  let cached: { revision: string; snapshot: Promise<Snapshot> } | undefined;
  const expand = (value: string) => resolveLiteral(value.replace(/\$\{PROJECT_ROOT\}/g, rootDir));
  const valid = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && !value.includes('\0');

  function snapshot(app: Record<string, unknown>): Snapshot {
    const configured = app['library.trashStoragePath'];
    const trash = expand(valid(configured) ? configured.trim() : 'User/Trash');
    const roots = [rootDir, trash];
    const output = app['comfyui.externalOutputPath'];
    if (valid(output)) roots.push(expand(output));
    const external = app['library.externalRoots'];
    if (app['library.enableExternalRoots'] !== false && Array.isArray(external)) {
      for (const item of external) if (valid(item)) roots.push(expand(item));
    }
    let authorizer: ReturnType<typeof createGalleryPathAuthorizer> | undefined;
    return { trash, authorize() {
      return authorizer ??= createGalleryPathAuthorizer(roots).catch(error => {
        authorizer = undefined;
        throw error;
      });
    } };
  }

  async function load(): Promise<Snapshot> {
    const stat = await fs.stat(path).catch(() => null);
    if (!stat) {
      cached = undefined;
      return snapshot({});
    }
    const revision = [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
    if (cached?.revision === revision) return cached.snapshot;
    const pending = fs.readFile(path, 'utf8').then(text => {
      const app = JSON.parse(text)?.app;
      return snapshot(app && typeof app === 'object' && !Array.isArray(app) ? app : {});
    }).catch(() => {
      if (cached?.snapshot === pending) cached = undefined;
      return snapshot({});
    });
    cached = { revision, snapshot: pending };
    return pending;
  }

  function current() {
    const config = context.getStore();
    if (!config) throw new Error('Gallery request settings unavailable');
    return config;
  }
  return {
    async run<T>(work: () => Promise<T>) { return context.run(await load(), work); },
    // A queued listing can be started by another request's completion.
    bind<A extends unknown[], R>(work: (...args: A) => R) {
      const settings = current();
      return (...args: A) => context.run(settings, work, ...args);
    },
    trashRoot: () => current().trash,
    authorizer: () => current().authorize(),
  };
}
