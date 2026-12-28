import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { basename, dirname, extname } from 'node:path';
import { resolveMediaExecutableAsync } from '../MediaExecutables';
import { generationRules } from './GenerationRules';

const capacity = 1024;
let pointer: number;
function scratch() {
  const api = generationRules();
  pointer ??= api.blood_alloc(capacity, 16);
  if (!pointer) throw new Error('Media export rule memory unavailable.');
  return api;
}

export function exportVideoPath(path: string, watermark: boolean) {
  const extension = extname(path).toLowerCase();
  if (extension.length > 5) return false;
  const api = scratch();
  Buffer.from(api.memory.buffer, pointer, capacity).write(extension, 'utf16le');
  return api.mediaExportFormat(pointer, extension.length, +watermark) === 1;
}

export enum MediaExport { Copy = 1, Encode, Watermark, Gif }
type Output = { sourcePath: string; outputPath: string; workDirectory: string; signal?: AbortSignal };
type Fields = { width?: number; mark?: string; logo?: number; x?: string; y?: string; opacity?: string };

function argumentsFor(mode: MediaExport, options: Output, fields: Fields) {
  const api = scratch();
  const size = api.mediaExportArgs(mode, pointer, capacity);
  if (size <= 0 || size > capacity) throw new Error('Invalid media export plan.');
  const template = Buffer.from(api.memory.buffer, pointer, size).toString('ascii');
  const values = { ...fields, source: options.sourcePath, output: options.outputPath };
  return template.split(' ').map(arg => arg.replace(/@([a-z]+)/g, (_, key) => {
    if (values[key] == null) throw new Error('Missing media export field ' + key);
    return String(values[key]);
  }));
}

export async function exportVideo(mode: MediaExport, options: Output & { comfyRoot: string }, fields: Fields = {}) {
  const { comfyRoot, outputPath, signal } = options;
  signal?.throwIfAborted();
  const { executable } = await resolveMediaExecutableAsync('ffmpeg', { comfyRoot, runtimeRoot: dirname(dirname(comfyRoot)) });
  signal?.throwIfAborted();
  await mkdir(dirname(outputPath), { recursive: true });
  return runMediaExport(executable, mode, options, fields);
}

// Keep ownership of the output and manifest through close, including after
// SIGTERM. A late cancellation must also prevent the fallback from starting.
export async function runMediaExport(command: string, mode: MediaExport, options: Output, fields: Fields, launch = spawn) {
  const { signal, workDirectory: cwd } = options;
  const api = generationRules();
  while (mode) {
    signal?.throwIfAborted();
    const args = argumentsFor(mode, options, fields);
    const child = launch(command, args, { cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    const tail = mode <= MediaExport.Encode ? 24000 : 32000;
    let stderr = '';
    let failure: Error | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      if (timer) return;
      const kill = (name: NodeJS.Signals) => {
        try { child.kill(name); } catch { /* Keep ownership until close. */ }
      };
      timer = setTimeout(() => kill('SIGKILL'), 2000);
      kill('SIGTERM');
    };
    const closed = new Promise<number | null>(resolve => {
      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', chunk => { stderr = (stderr + chunk).slice(-tail); });
      child.stderr?.once('error', error => { failure ??= error; stop(); });
      child.on('error', error => { failure ??= error; if (!child.pid) resolve(null); });
      child.once('close', resolve);
    });
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
    const code = await closed;
    signal?.removeEventListener('abort', stop);
    clearTimeout(timer);
    const next = api.mediaExportExit(mode, +!!signal?.aborted, +!!failure, +(code === 0));
    if (next === -2) throw signal.reason;
    if (next < 0) throw failure ?? new Error(stderr.trim() || basename(command) + ' exited with code ' + code + '.');
    mode = next;
  }
}
