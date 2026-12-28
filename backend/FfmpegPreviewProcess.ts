import { spawn } from 'node:child_process';
import { collectMediaOutput, mediaSpawnError } from './native/MediaWorkers';
import { resolveMediaExecutableAsync } from './MediaExecutables';

export interface PreviewProcessOptions {
  maxBytes: number;
  timeoutMs: number;
  executable?: string;
  signal?: AbortSignal;
  spawnProcess?: typeof spawn;
}

export function runFfmpegPreview(args: string[], options: PreviewProcessOptions): Promise<Buffer | null> {
  return runMediaProcess('ffmpeg', args, options);
}

export function runFfprobe(args: string[], options: PreviewProcessOptions): Promise<Buffer | null> {
  return runMediaProcess('ffprobe', args, options);
}

async function runMediaProcess(command: 'ffmpeg' | 'ffprobe', args: string[], options: PreviewProcessOptions): Promise<Buffer | null> {
  const { executable, spawnProcess, signal, timeoutMs, maxBytes } = options;
  signal?.throwIfAborted();
  const path = executable || (await resolveMediaExecutableAsync(command)).executable;
  signal?.throwIfAborted();
  let child: ReturnType<typeof spawn>;
  try {
    child = (spawnProcess ?? spawn)(path, args, {
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
  } catch (error) { throw mediaSpawnError(command, error as Error); }
  return collectMediaOutput(command, child, { timeoutMs, maxBytes, signal });
}
