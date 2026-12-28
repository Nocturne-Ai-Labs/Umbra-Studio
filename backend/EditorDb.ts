// The HTTP and low-level adapters share Blood's Editor transaction queues.
import { readJsonObject } from './BoundedRequestBody';
import { join, resolve } from 'node:path';
import { prepareStudioDatabase } from './native/BloodCore';
import { bloodRoot, closeBloodLane, runBlood } from './native/BloodSession';
import { studioBatch } from './native/StudioBatch';
import { CoreError } from './native/CoreError';

const root = resolve(process.env.UMBRA_ROOT || bloodRoot);
const directory = join(root, 'User', 'Config');

export async function initDatabase(): Promise<void> {
  await prepareStudioDatabase(root);
}

function editorLane(write: boolean) {
  const lane = write ? 'editor-write' : 'editor-read';
  const queue = studioBatch('editor', write, async (commands, bulk, deadline) => {
    await initDatabase();
    return runBlood('editor', { directory, write, commands }, {
      lane: bulk ? 'editor-bulk-read' : lane, deadline,
    });
  });
  function request<T = unknown>(action: string, key = '', value = '', api = false): Promise<T> {
    if (typeof key !== 'string' || typeof value !== 'string' || !key.isWellFormed() || !value.isWellFormed()) {
      return Promise.reject(new CoreError('Invalid Editor request.', 400));
    }
    return queue.request<T>(api ? { action, key, value, api } : { action, key, value });
  }
  return { request, drain: queue.drain };
}

// A save waiting for an external writer cannot block the read pipe.
const reads = editorLane(false);
const writes = editorLane(true);
export const read = reads.request;
export const write = writes.request;
export const drainWrites = writes.drain;

export async function closeDatabase(): Promise<void> {
  await Promise.all([reads.drain(), writes.drain()]);
  await Promise.all(['editor-read', 'editor-bulk-read', 'editor-write'].map(lane => closeBloodLane('editor', lane)));
}

// Fixed mappings keep route selection on the HTTP host. The database worker
// validates input, performs complete edits and builds the public JSON response.
const endpoints = new Map<string, [boolean, string, string?]>([
  ['POST config', [true, 'set-config']],
  ['GET order/get', [false, 'order', 'folder']],
  ['POST order/set', [true, 'set-order']],
  ['POST order/clear', [true, 'clear-order']],
  ['POST sidecar/read', [false, 'adjustment-state']],
  ['POST sidecar/write', [true, 'set-adjustment']],
  ['POST sidecar/delete', [true, 'reset-adjustment']],
  ['GET presets', [false, 'presets']],
  ['POST presets', [true, 'upsert-preset']],
  ['GET meta', [false, 'image-tags', 'path']],
  ['POST meta', [false, 'meta']],
  ['POST meta/batch', [false, 'image-tags-batch']],
  ['GET tags', [false, 'tags']],
  ['POST tags', [true, 'create-tag']],
  ['POST image-tags', [true, 'change-tags']],
]);

export async function editorRequest(req: Request, path: string, query: URLSearchParams,
  resolveLegacy: (imagePath: string) => Promise<string | null>) {
  const name = path.slice('/api/editor/'.length);
  const { method } = req;
  if (method === 'GET' && name.startsWith('config/')) return read('config', name.slice(7), '', true);
  if (method === 'DELETE' && name.startsWith('tags/')) return write('delete-tag', name.slice(5), '', true);
  if (name.startsWith('presets/')) {
    if (method === 'DELETE') return write('delete-preset', name.slice(8), '', true);
    if (method === 'PUT') return write('update-preset', name.slice(8), JSON.stringify(await readJsonObject(req)), true);
  }
  const endpoint = endpoints.get(method + ' ' + name);
  if (!endpoint) return null;
  const [mutate, action, parameter] = endpoint;
  const key = parameter ? query.get(parameter) ?? '' : '';
  const payload = method === 'POST' ? JSON.stringify(await readJsonObject(req)) : '';
  const result = await (mutate ? write : read)<{ legacy?: string }>(action, key, payload, true);
  if (action !== 'adjustment-state' || !result.legacy) return result;
  const source = await resolveLegacy(result.legacy);
  return source ? write('import-adjustment', result.legacy, source, true) : { sidecar: null };
}

export function searchImagesUnderRoot(query: string, limit: number, root: string) {
  return read<string[]>('search-images', query.toLowerCase(), JSON.stringify([limit, root]));
}

export function searchTagNames(page: string[]) {
  // The original batch lookup trims keys. A noncanonical image path cannot
  // acquire the tags of a different file with whitespace removed.
  if (!page.length) return Promise.resolve([] as string[][]);
  return read<string[][]>('search-names', '', JSON.stringify(page.map(p => p && p === p.trim() ? p : null)));
}
