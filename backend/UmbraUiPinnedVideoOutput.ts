import { lstat, mkdir } from 'node:fs/promises';
import { join, basename, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createGalleryPathAuthorizer, currentGalleryPathPolicy } from './GalleryPathAccess';
import { runBlood, withFileStream } from './native/BloodSession';
import { pinnedHistory, pinnedLabel } from './native/PinnedVideo';

// ComfyUI history usually returns filename/subfolder/type without a full path.
// Resolve those entries against the configured Comfy install, which can live
// outside the Umbra runtime root.
export function resolvePinnedVideoSourcePath(
  output: Record<string, unknown>,
  runtimeRoot: string,
  configuredComfyRoot: string,
): string {
  const direct = String(output.fullpath || output.fullPath || output.path || '').trim();
  const filename = direct ? '' : basename(String(output.filename || output.name || '').trim());
  const { route, subfolder } = pinnedHistory(filename ? String(output.subfolder || '').trim() : '',
    filename ? String(output.type || '').trim().toLowerCase() : '', !!direct, !!filename);
  if (route === 'direct') return isAbsolute(direct) ? resolve(direct) : resolve(runtimeRoot, direct);
  if (route === 'empty') return '';
  const base = join(configuredComfyRoot || join(runtimeRoot, 'Tools', 'ComfyUI'), route);
  const source = resolve(base, subfolder, filename);
  const child = relative(base, source);
  if (!child || child === '..' || child.startsWith(`..${sep}`) || isAbsolute(child)) {
    throw new Error('ComfyUI history returned an invalid video output path.');
  }
  return source;
}

const outside = () => new Error('The dated video output folder is outside the selected pinned folder.');

type Checkpoint = {
  phase: 'create' | 'readback' | 'commit' | 'reuse' | 'published';
  path: string;
  target: string;
};
type Observer = (checkpoint: Checkpoint) => Promise<void>;

// Keep the in-flight map per publisher. Identical calls coalesce, but an
// error never poisons a later retry. No media bytes travel over IPC.
export function createPinnedVideoPublisher(observe?: Observer) {
  const publications = new Map<string, Promise<string>>();
  return async (source: string, directory: string, promptId: string, pinnedTaskRoot: string, allowStillImage = false): Promise<string> => {
    const id = pinnedLabel(source, promptId, allowStillImage);
    if (id === null) return source;
    // A remote request must not inherit an in-flight local authorization.
    if (currentGalleryPathPolicy()) throw outside();
    const key = JSON.stringify([source, directory, promptId, pinnedTaskRoot]);
    const active = publications.get(key);
    if (active) return active;
    const publication = publishVerifiedVideo(observe, source, directory, id, pinnedTaskRoot)
      .finally(() => { if (publications.get(key) === publication) publications.delete(key); });
    publications.set(key, publication);
    return publication;
  };
}

export const publishPinnedVideoOutput = createPinnedVideoPublisher();

async function publishVerifiedVideo(observe: Observer | undefined, source: string, directory: string, id: string, pinnedTaskRoot: string) {
  const authorize = await createGalleryPathAuthorizer([pinnedTaskRoot]);
  // Another publisher can create the directory between realpath and lstat.
  // Reauthorize once under the same captured root. Existence alone grants nothing.
  const folder = await authorize(directory) ?? await authorize(directory);
  if (!folder) throw outside();
  await mkdir(folder, { recursive: true });
  const anchor = await lstat(folder, { bigint: true });

  const guard = async () => {
    if (await authorize(directory) !== folder) throw outside();
    const current = await lstat(folder, { bigint: true });
    if (!current.isDirectory() || !anchor.isDirectory() || !anchor.ino || anchor.dev !== current.dev
        || anchor.ino !== current.ino || anchor.birthtimeNs !== current.birthtimeNs) throw outside();
  };
  await guard();
  if (!id) throw new Error('Cannot route video output without its job ID.');
  const extension = extname(source);
  return withFileStream('pinned-video', async lane => {
    const send = (frame: object) => runBlood<Checkpoint | string>('pinned-video', frame, { lane, timeoutMs: 3_600_000 });
    let reply = await send({
      source: resolve(source), original: source, folder, stem: basename(source, extension) + '_' + id,
      extension, nonce: randomUUID(), device: String(anchor.dev), inode: String(anchor.ino),
    });
    while (typeof reply !== 'string') {
      await observe?.(reply);
      await guard();
      reply = await send({ next: true });
    }
    return reply;
  });
}
