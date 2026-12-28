import { resolve } from 'node:path';
import { runBlood } from './native/BloodSession';
import { authorizeRemotePaths, currentGalleryPathPolicy, prepareGalleryPathPolicy, withGalleryPathPolicy, type GalleryPathPolicy } from './GalleryPathAccess';

export async function createRemoteFilesystemPolicy(runtimeRoot: string, sourceRoot: string, extraRoots: string[], options: { comfyRoot?: string; mediaPreviewRoots?: string[] } = {}): Promise<GalleryPathPolicy> {
  return prepareGalleryPathPolicy({
    runtimeRoot: resolve(runtimeRoot), sourceRoot: resolve(sourceRoot),
    comfyRoot: options.comfyRoot ? resolve(options.comfyRoot) : '',
    extraRoots: extraRoots.map(path => resolve(path)),
    mediaPreviewRoots: (options.mediaPreviewRoots || []).map(path => resolve(path)),
  });
}

// A failed inventory must not turn into an unscoped (host) request.
export async function withRemoteFilesystemPolicy<T>(
  pending: Promise<GalleryPathPolicy> | undefined,
  operation: () => Promise<T>,
): Promise<T | Response> {
  if (!pending) return withGalleryPathPolicy(undefined, operation);
  let policy: GalleryPathPolicy;
  try { policy = await pending; }
  catch { return new Response('Access denied', { status: 403 }); }
  return withGalleryPathPolicy(policy, operation);
}

export function isRemoteFilesystemRoute(path: string): boolean {
  return path.startsWith('/api/fs/') || path.startsWith('/api/gallery-bridge/fs/')
    || ['/api/comfy/copy-image', '/api/comfy/copy-media', '/api/comfy/ensure-media'].includes(path);
}

type Folder = Record<string, unknown> & { hasChildren: boolean; children?: Record<string, unknown>[] };
type Branch = { parent: number; name: string; path: string; read: boolean; remaining: number };

// Ancestors are navigation-only virtual folders, never writable/exportable roots.
export async function remoteFilesystemNavigation(url: URL, resolveInput: (path: string) => string, toClientPath: (path: string) => string, readContentTree?: (url: URL) => Promise<Response>): Promise<Response | null> {
  const policy = currentGalleryPathPolicy();
  const endpoint = url.pathname.replace('/api/gallery-bridge/fs/', '/api/fs/');
  if (!policy || !['/api/fs/list', '/api/fs/list-progressive', '/api/fs/tree', '/api/fs/folder-summary'].includes(endpoint)) return null;
  // Empty list/tree paths mean the configured output folder in the real
  // handlers, not the runtime root. Folder-summary requires an explicit path.
  const input = (url.searchParams.get('path') || '').trim();
  if (!input) return null;
  const folder = resolveInput(input);
  const checked = await authorizeRemotePaths(policy.allowedRoots);
  const roots = policy.allowedRoots.filter((_, i) => checked[i]);
  if (!roots.length) return null;
  const tree = endpoint === '/api/fs/tree';
  const depth = tree ? Number.parseInt(url.searchParams.get('maxDepth') || '0', 10) : 0;
  const plan = await runBlood<Branch[] | null>('remote-paths', {
    navigation: { folder, roots, tree, depth: Number.isFinite(depth) ? depth : 0 },
  }, { lane: 'remote-check' });
  if (!plan) return null;
  if (endpoint === '/api/fs/folder-summary') {
    return Response.json({ path: input, subfolderCount: plan.length, imageCount: 0, videoCount: 0, totalMediaCount: 0 });
  }

  const folders: Folder[] = [];
  const nodes: Folder[] = [];
  const pending: number[] = [];
  for (const branch of plan) {
    const path = toClientPath(branch.path);
    const row: Folder = { name: branch.name, path, relativePath: path, hasChildren: !branch.read,
      ...(tree ? {} : { created: 0, modified: 0 }) };
    if (branch.parent) (nodes[branch.parent - 1].children ??= []).push(row);
    else folders.push(row);
    if (branch.read && readContentTree) pending.push(nodes.length);
    nodes.push(row);
  }

  // Only invoke the ordinary authorized handler on real content branches.
  // Limit concurrent reads while keeping the initial root order stable.
  if (tree) {
    let next = 0;
    const read = async () => {
      while (next < pending.length) {
        const index = pending[next++];
        const branch = plan[index];
        const child = new URL(url);
        child.searchParams.set('path', branch.path);
        child.searchParams.set('maxDepth', String(branch.remaining));
        const response = await readContentTree!(child);
        if (!response.ok) throw new Error('Could not load an authorized content tree');
        const payload: unknown = await response.json();
        if (payload && typeof payload === 'object' && !Array.isArray(payload)
          && 'folders' in payload && Array.isArray(payload.folders) && payload.folders.length) {
          nodes[index].children = payload.folders;
          nodes[index].hasChildren = true;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(8, pending.length) }, read));
    return Response.json({ folders });
  }
  const filter = url.searchParams.get('filter');
  return Response.json({
    path: input, folders, files: [], total: 0,
    ...(endpoint === '/api/fs/list-progressive' ? { done: true, nextCursor: null, sortBy: url.searchParams.get('sortBy') || 'created', sortOrder: url.searchParams.get('sortOrder') === 'desc' ? 'desc' : 'asc' } : {}),
    ...(['text', 'font', 'all'].includes(filter || '') ? {} : { counts: { media: 0, image: 0, gif: 0, video: 0 } }),
  });
}
