import { randomUUID } from 'node:crypto';
import * as fs from 'fs/promises';
import { dirname, join } from 'path';
import { resolveMediaExecutable } from './MediaExecutables';
import { MediaExport, exportVideo, exportVideoPath } from './native/MediaExport';

export function resolveUmbraExtendedVideoFfmpeg(comfyRoot: string): string {
  return resolveMediaExecutable('ffmpeg', { comfyRoot, runtimeRoot: dirname(dirname(comfyRoot)) }).executable;
}

function quoteConcatPath(path: string): string {
  if (/[\0\r\n]/.test(path)) throw new Error('Invalid clip path in extended video.');
  return path.replace(/\\/g, '/').replace(/'/g, "'\\''");
}

export function isUmbraExtendedVideoOutputPath(path: string): boolean {
  return exportVideoPath(path, false);
}

export async function concatenateUmbraExtendedVideoClips(options: {
  comfyRoot: string;
  clipPaths: string[];
  outputPath: string;
  workDirectory: string;
  signal?: AbortSignal;
}): Promise<void> {
  options.signal?.throwIfAborted();
  if (options.clipPaths.length < 2) {
    throw new Error('An extended video needs at least two completed clips to merge.');
  }
  await fs.mkdir(options.workDirectory, { recursive: true });
  const sourcePath = join(options.workDirectory, 'clips-' + randomUUID() + '.txt');
  const list = options.clipPaths.map(path => "file '" + quoteConcatPath(path) + "'\n").join('');
  const manifest = await fs.open(sourcePath, 'wx');
  try {
    try {
      await manifest.writeFile(list, { encoding: 'utf8', signal: options.signal });
    } finally {
      await manifest.close();
    }
    await exportVideo(MediaExport.Copy, { ...options, sourcePath });
  } finally {
    await fs.rm(sourcePath, { force: true }).catch(() => undefined);
  }
}
