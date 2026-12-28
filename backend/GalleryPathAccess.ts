import { canonicalCandidate, isInsidePhysicalRoot } from './CanonicalCandidate';
import { isAbsolute, relative, resolve } from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { modelPreviewName } from './ModelPreviewPathAccess';
import { runBlood } from './native/BloodSession';

type RemoteInventory = { runtime: string; grants: unknown[]; guards: unknown[]; tools: unknown[] };
export type GalleryPathPolicy = {
  runtimeRoot: string; sourceRoot: string; builtinRoots: string[]; allowedRoots: string[];
  protectedRoots: string[]; contentAncestorRoots: string[]; mediaPreviewRoots: string[]; comfyRoots: string[];
  inventory: RemoteInventory;
};
const galleryPathPolicy = new AsyncLocalStorage<GalleryPathPolicy | undefined>();
export function withGalleryPathPolicy<T>(policy: GalleryPathPolicy | undefined, operation: () => T): T {
  return galleryPathPolicy.run(policy, operation);
}
export function scopedGalleryRoots(fallback: string[]): string[] {
  return galleryPathPolicy.getStore()?.allowedRoots || fallback;
}
export function currentGalleryPathPolicy(): GalleryPathPolicy | undefined { return galleryPathPolicy.getStore(); }

export async function prepareGalleryPathPolicy(input: {
  runtimeRoot: string; sourceRoot: string; comfyRoot: string; extraRoots: string[]; mediaPreviewRoots: string[];
}): Promise<GalleryPathPolicy> {
  const { spec, inventory } = await runBlood<{
    spec: Omit<GalleryPathPolicy, 'inventory'>; inventory: RemoteInventory;
  }>('remote-paths', { initialize: input }, { lane: 'remote-inventory' });
  if (spec?.runtimeRoot !== input.runtimeRoot || spec.sourceRoot !== input.sourceRoot
    || !Array.isArray(spec.allowedRoots) || !Array.isArray(spec.builtinRoots)
    || !Array.isArray(spec.mediaPreviewRoots) || spec.mediaPreviewRoots.length !== input.mediaPreviewRoots.length
    || spec.allowedRoots.length !== spec.builtinRoots.length + input.extraRoots.length + input.mediaPreviewRoots.length
    || !inventory?.runtime || inventory.grants?.length !== spec.allowedRoots.length
    || !Array.isArray(inventory.guards) || !Array.isArray(inventory.tools)) {
    throw new Error('Invalid remote path inventory');
  }
  return { ...spec, inventory };
}

// No candidate answers survive this call. Concurrent checks on the same
// authorizer share an IPC frame, never a permission result or another scope.
export async function authorizeRemotePaths(paths: string[], roots?: string[]): Promise<(string | null)[]> {
  const policy = currentGalleryPathPolicy();
  if (!policy) return paths.map(() => null);
  const restrict = roots !== undefined && roots !== policy.allowedRoots;
  const replies: (string | null)[] = [];
  for (let offset = 0; offset < paths.length; offset += 128) {
    const batch = paths.slice(offset, offset + 128);
    try {
      const absolute = batch.map(path => path && !path.includes('\0') ? resolve(path) : '');
      const previews = policy.mediaPreviewRoots.length
        ? absolute.map(modelPreviewName)
        : absolute.map(() => '');
      const result = await runBlood<string[]>('remote-paths', {
        inventory: policy.inventory, paths: absolute, previews, restrict,
        roots: restrict ? roots.map(path => resolve(path)) : [],
      }, { lane: 'remote-check' });
      if (!Array.isArray(result) || result.length !== batch.length || result.some(path =>
        typeof path !== 'string' || path && (!isAbsolute(path) || path.includes('\0')))) {
        throw new Error('Invalid remote path decision');
      }
      // Cross-check the host spelling on Windows, where the OS can expand
      // aliases and reparse points differently from a lexical walk.
      const answers = await Promise.all(result.map(async (path, i) => {
        if (!path || !absolute[i]) return null;
        if (process.platform !== 'win32' && !previews[i]) return path;
        const physical = await canonicalCandidate(absolute[i]).catch(() => null);
        return physical && !relative(path, physical) ? physical : null;
      }));
      replies.push(...answers);
    } catch { replies.push(...batch.map(() => null)); }
  }
  return replies;
}

export async function isGalleryPathPolicyAllowed(path: string): Promise<boolean> {
  return !currentGalleryPathPolicy() || Boolean((await authorizeRemotePaths([path]))[0]);
}

function remoteAuthorizer(policy: GalleryPathPolicy, roots: string[]) {
  type Pending = { path: string; done: (value: string | null) => void };
  let pending: Pending[] = [];
  return (path: string) => new Promise<string | null>(done => {
    if (currentGalleryPathPolicy() !== policy) return done(null);
    pending.push({ path, done });
    if (pending.length !== 1) return;
    queueMicrotask(async () => {
      const group = pending;
      pending = [];
      const replies = await authorizeRemotePaths(group.map(item => item.path), roots).catch(() => []);
      for (let i = 0; i < group.length; i++) group[i].done(replies[i] ?? null);
    });
  });
}

// Canonicalize configured roots as well as the candidate so explicitly linked
// roots remain authorized while links escaping those roots do not.
export async function createGalleryPathAuthorizer(allowedRoots: string[]) {
  const scope = currentGalleryPathPolicy();
  if (scope && allowedRoots === scope.allowedRoots) return remoteAuthorizer(scope, allowedRoots);
  const physicalRoots = (await Promise.all(allowedRoots.map(root => canonicalCandidate(root).catch(() => null))))
    .filter((root): root is string => Boolean(root));
  // Narrower scopes (such as a search folder) stay bound to their original
  // physical root even if a link later switches to another permitted folder.
  if (scope) return remoteAuthorizer(scope, physicalRoots);
  return async (path: string): Promise<string | null> => {
    if (currentGalleryPathPolicy()) return null;
    const candidate = await canonicalCandidate(path).catch(() => null);
    if (!candidate) return null;
    for (const physicalRoot of physicalRoots) {
      if (isInsidePhysicalRoot(physicalRoot, candidate)) return candidate;
    }
    return null;
  };
}

export async function resolveAllowedGalleryPath(path: string, allowedRoots: string[]): Promise<string | null> {
  if (currentGalleryPathPolicy()) return (await authorizeRemotePaths([path], allowedRoots))[0] ?? null;
  const candidate = await canonicalCandidate(path).catch(() => null);
  if (!candidate) return null;
  for (const root of allowedRoots) {
    const physicalRoot = await canonicalCandidate(root).catch(() => null);
    if (physicalRoot && isInsidePhysicalRoot(physicalRoot, candidate)) return candidate;
  }
  return null;
}

// Host-only callers must never fall back to a remote grant, even when the
// remote policy allows the same directory. Missing leaves are permitted.
export async function resolveAllowedExistingGalleryPath(path: string, allowedRoots: string[]): Promise<string | null> {
  if (currentGalleryPathPolicy()) return null;
  return resolveAllowedGalleryPath(path, allowedRoots);
}
