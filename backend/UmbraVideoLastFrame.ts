import { spawn } from 'node:child_process';
import { access, copyFile, link, lstat, mkdir, mkdtemp, open, rm, rmdir, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { currentGalleryPathPolicy, resolveAllowedGalleryPath } from './GalleryPathAccess';
import { runFfmpegPreview } from './FfmpegPreviewProcess';
import { resolveUmbraExtendedVideoFfmpeg } from './UmbraUiExtendedVideoService';
import { generationRules } from './native/GenerationRules';
import { createLastFrameExporter } from './native/LastFrame';

export { isLastFrameVideoOutput } from './native/LastFrame';

const LOCAL_VIDEO_FORMATS = 'mov,matroska,webm,avi,gif,webp,avif,m4v';

export const saveUmbraVideoLastFrame = createLastFrameExporter({
  scope: currentGalleryPathPolicy,
  authorize: resolveAllowedGalleryPath,
  inspect: path => lstat(path, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  }),
  mkdir: path => mkdir(path, { recursive: true }),
  staging: prefix => mkdtemp(prefix),
  remove: path => rm(path, { force: true }),
  clear: path => rmdir(path),
  link,
  copyExclusive: (from, to) => copyFile(from, to, constants.COPYFILE_EXCL),
  fast: (video, temporary, comfyRoot, signal) => runFfmpegPreview([
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-protocol_whitelist', 'file', '-format_whitelist', LOCAL_VIDEO_FORMATS,
    '-sseof', '-1', '-i', video,
    '-map', '0:v:0', '-an', '-sn', '-fps_mode', 'passthrough', '-threads', '1',
    '-compression_level', '1', '-update', '1', '-f', 'image2', temporary,
  ], { executable: resolveUmbraExtendedVideoFfmpeg(comfyRoot), maxBytes: 1024, timeoutMs: 60_000, signal }),
  managed: runPyavLastFrame,
  async readHeader(path) {
    const file = await open(path, 'r');
    try {
      const header = Buffer.alloc(24);
      const { bytesRead } = await file.read(header, 0, header.length, 0);
      return { header: header.subarray(0, bytesRead), stat: await file.stat({ bigint: true }) };
    } finally { await file.close(); }
  },
  warn: error => console.warn('[VideoLastFrame] Staging cleanup failed:', error),
});

async function firstAvailable(paths: string[]) {
  for (const path of paths) {
    try { await access(path); return path; } catch { /* Try the next managed location. */ }
  }
}

async function managedPython(comfyRoot: string): Promise<string> {
  const candidates = process.platform === 'win32'
    ? ['venv', '.venv'].map(folder => join(comfyRoot, folder, 'Scripts', 'python.exe'))
    : ['venv', '.venv'].flatMap(folder => ['python3', 'python'].map(name => join(comfyRoot, folder, 'bin', name)));
  const python = await firstAvailable(candidates);
  if (!python) throw new Error("Umbra's managed ComfyUI Python environment is missing; install PyAV there to decode this video.");
  return python;
}

async function runPyavLastFrame(video: string, output: string, cancelFile: string, comfyRoot: string, signal: AbortSignal,
  check: () => Promise<void>, beforeSpawn: () => Promise<void>): Promise<void> {
  signal.throwIfAborted();
  const python = await managedPython(comfyRoot);
  const script = await firstAvailable([
    join(import.meta.dir, 'python', 'video_last_frame.py'),
    join(import.meta.dir, 'backend', 'python', 'video_last_frame.py'),
    join(import.meta.dir, '..', 'backend', 'python', 'video_last_frame.py'),
  ]);
  if (!script) throw new Error('The local PyAV last-frame helper is missing from Umbra source.');
  // The source, grant or staging directory could change during discovery.
  await beforeSpawn();
  signal.throwIfAborted();
  const child = spawn(python, [script, '--input', video, '--output', output, '--cancel-file', cancelFile], {
    cwd: comfyRoot, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', CUDA_VISIBLE_DEVICES: '-1', HF_HUB_OFFLINE: '1', PIP_NO_INDEX: '1' },
  });
  let stderr = '';
  let spawnError: Error | null = null;
  let cancellationFailure: Error | null = null;
  let cancellationWrite: Promise<void> | null = null;
  let timedOut = false;
  const stop = () => {
    // The venv launcher may own a second Python process on Windows. Its
    // worker observes this file and exits before the launcher closes.
    cancellationWrite ??= check().then(() => writeFile(cancelFile, '', { flag: 'wx' }))
      .catch(error => { cancellationFailure = error; });
  };
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop();
  const timer = setTimeout(() => { timedOut = true; stop(); }, 90_000);
  child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-8192); });
  child.once('error', error => { spawnError = error; });
  const code = await new Promise<number | null>(resolve => child.once('close', resolve));
  clearTimeout(timer);
  signal.removeEventListener('abort', stop);
  await cancellationWrite;
  switch (generationRules().lastFrameExit(code ?? -1, +!!cancellationFailure, +signal.aborted, +timedOut, +!!spawnError)) {
    case 0: return;
    case 1: throw new Error('The managed PyAV worker could not be signaled to stop.');
    case 2: throw new DOMException('Last-frame export canceled.', 'AbortError');
    case 3: throw new Error('Timed out decoding the final video frame; the managed worker has exited.');
    case 4: throw spawnError;
    case 5: throw new Error('Managed PyAV watchdog timed out decoding the final video frame. Use a shorter or repaired video.');
    default: {
      let message = stderr.trim() || `Managed PyAV exited with code ${code ?? 'unknown'}`;
      try { message = String(JSON.parse(message).error || message); } catch { /* Preserve a bounded native diagnostic. */ }
      throw new Error(message);
    }
  }
}
