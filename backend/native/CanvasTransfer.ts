import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { runBlood, sendCanvasSlice, withFileStream } from './BloodSession';
import { parseStoredJson } from './UploadJson';

export type CanvasBytes = Uint8Array | Blob;
export type CanvasInput = { key: string; name: string; bytes: CanvasBytes };

export function canvasSize(bytes: CanvasBytes) {
  return bytes instanceof Uint8Array ? bytes.byteLength : bytes.size;
}

// Retain immutable multipart files. Blood checks every declared size and
// projects the accepted indices before the first file slice is requested.
export async function canvasUploadForm(req: Request, workspace: boolean) {
  const form = await req.formData();
  const raw = form.get('document');
  const title = workspace ? 'Canvas' : 'inpaint';
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('The ' + title + ' project document is missing.');
  // Retain each endpoint's error order when both document and fields are invalid.
  const inpaint = workspace ? undefined : await parseStoredJson(raw);
  const assets: CanvasInput[] = [];
  const entries: Iterable<[string, string | File]> = form.entries();
  for (const [field, value] of entries) {
    if (!field.startsWith('asset:') || typeof value === 'string') continue;
    const key = decodeURIComponent(field.slice(6)).trim();
    if (!key || typeof value.arrayBuffer !== 'function') continue;
    if (assets.length >= 1024) {
      throw new Error((workspace ? 'A Canvas' : 'An inpaint') + ' project cannot contain more than 1024 uploaded assets.');
    }
    assets.push({ key, name: String(value.name || key + '.png'), bytes: value });
  }
  const thumb = workspace ? form.get('thumbnail') : null;
  const thumbnail = thumb && typeof thumb !== 'string' && typeof thumb.arrayBuffer === 'function' ? thumb : undefined;
  return { document: workspace ? await parseStoredJson(raw) : inpaint, assets, thumbnail };
}

const stride = 1024 * 1024;

// Bun's non-DOM declarations omit Blob.slice. Check that capability before
// reading any part, including when an internal caller supplies the blob.
function sliceable(file: Blob): file is Blob & Pick<import('node:buffer').Blob, 'slice'> {
  return 'slice' in file && typeof file.slice === 'function';
}

export async function* canvasSlices(bytes: CanvasBytes, size: number) {
  if (canvasSize(bytes) !== size) throw new Error('Canvas asset size changed during save.');
  if (!(bytes instanceof Uint8Array) && !sliceable(bytes)) throw new Error('Canvas upload does not support file slices.');
  for (let i = 0; i < size; i += stride) {
    const end = Math.min(size, i + stride);
    const part = bytes instanceof Uint8Array
      ? bytes.subarray(i, end)
      : new Uint8Array(await bytes.slice(i, end).arrayBuffer());
    if (part.byteLength !== end - i) throw new Error('Canvas asset size changed during save.');
    yield part;
  }
}

type Hooks = import('../CanvasPublication').CanvasReplacementHooks;

// A slot is held until native cleanup finishes, including if a Blob slice
// or the recovery drill callback throws. Bytes never enter a JSON frame.
function transfer(action: 'asset' | 'thumbnail' | 'stage' | 'replace', path: string, temporary: string,
  workspace: boolean, data?: CanvasBytes, hooks?: Hooks, publish?: () => Promise<void>) {
  return withFileStream('canvas-publication', async lane => {
    const size = data ? canvasSize(data) : 0;
    let reply = await runBlood<unknown>('canvas-publication', {
      action, path, temporary, size, workspace, backup: hooks?.forceBackupPath, observe: !!hooks?.afterBackupCreated,
    }, { lane });
    if (reply === 'exists') throw Object.assign(new Error('Canvas staging file exists.'), { code: 'EEXIST' });
    if (reply === true) return;
    if (data) {
      let offset = 0;
      for await (const part of canvasSlices(data, size)) {
        if (reply !== offset) throw new Error('Incomplete Canvas asset write.');
        reply = await sendCanvasSlice(lane, part);
        offset += part.byteLength;
      }
    }
    if (reply === true) return;
    if (typeof reply !== 'string') throw new Error('Incomplete Canvas file write.');
    try {
      if (publish && reply === 'staged') await publish();
      else if (!publish && hooks?.afterBackupCreated) {
        await hooks.afterBackupCreated({ temporaryPath: temporary, finalPath: path, backupPath: reply });
      } else throw new Error('Unexpected Canvas publication response.');
    } catch (error) {
      await runBlood('canvas-publication', { publish: false }, { lane }).catch(() => undefined);
      throw error;
    }
    if (await runBlood('canvas-publication', { publish: true }, { lane }) !== true) {
      throw new Error('Canvas publication failed.');
    }
  });
}

export function stageCanvasFile(path: string, data: CanvasBytes | string, publish: () => Promise<void>) {
  return transfer('stage', path, path, false, typeof data === 'string' ? Buffer.from(data) : data, undefined, publish);
}

export function replaceCanvasFile(temporary: string, path: string, kind: 'workspace' | 'inpaint', hooks?: Hooks) {
  return transfer('replace', path, temporary, kind === 'workspace', undefined, hooks);
}

export function publishCanvasMedia(root: string, workspace: boolean, data: CanvasBytes, filename?: string, hooks?: Hooks) {
  const folder = filename ? join(root, 'assets') : root;
  return transfer(filename ? 'asset' : 'thumbnail', join(folder, filename || 'thumbnail.png'),
    join(folder, '.' + randomUUID() + '.tmp'), workspace, data, hooks);
}
