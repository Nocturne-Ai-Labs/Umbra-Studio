import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import type { MediaWorkerRules } from './native/MediaWorkerRules';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export type MediaTool = 'ffmpeg' | 'ffprobe';
export type MediaExecutable = { executable: string; source: 'configured' | 'managed' | 'bundled' | 'comfyui' | 'path' | 'missing' };
export type MediaExecutableOptions = {
  runtimeRoot?: string;
  comfyRoot?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  which?: (command: string) => string | null;
};

// Setup requires a synchronous resolver before the server has loaded.
// Both drivers walk the same lazy path probes. Runtime media jobs use
// Blood priority and await each potentially slow filesystem operation.
type Check = ['stat' | 'read' | 'real' | 'list', string];
type Result = boolean | string | string[] | undefined;
type PathPlan<T> = Generator<Check, T, Result>;

function sync<T>(plan: PathPlan<T>) {
  let step = plan.next();
  while (step.done !== true) {
    const [op, path] = step.value;
    let result: Result;
    try {
      if (op === 'stat') result = statSync(path).isFile();
      else if (op === 'read') result = readFileSync(path, 'utf8');
      else if (op === 'real') result = realpathSync(path);
      else result = readdirSync(path);
    } catch { result = undefined; }
    step = plan.next(result);
  }
  return step.value;
}

async function deferred<T>(plan: PathPlan<T>) {
  let step = plan.next();
  while (step.done !== true) {
    const [op, path] = step.value;
    let result: Result;
    try {
      if (op === 'stat') result = (await fs.stat(path)).isFile();
      else if (op === 'read') result = await fs.readFile(path, 'utf8');
      else if (op === 'real') result = await fs.realpath(path);
      else result = await fs.readdir(path);
    } catch { result = undefined; }
    step = plan.next(result);
  }
  return step.value;
}

function* manifestMediaBin(root: string): PathPlan<string> {
  const manifest = yield ['read', join(root, 'installed.json')];
  if (typeof manifest !== 'string') return '';
  let directory;
  try { directory = JSON.parse(manifest)?.binDirectory; } catch { return ''; }
  if (typeof directory !== 'string' || isAbsolute(directory)
    || directory.split(/[\\/]/).some(part => !part || part === '.' || part === '..')) return '';
  const bin = resolve(root, directory);
  const parent = yield ['real', root];
  if (typeof parent !== 'string') return '';
  const target = yield ['real', bin];
  if (typeof target !== 'string') return '';
  const inside = relative(parent, target);
  return inside && inside !== '..' && !inside.startsWith('..' + sep) && !isAbsolute(inside) ? bin : '';
}

export function managedMediaBin(runtimeRoot: string, platform: NodeJS.Platform = process.platform): string {
  return sync(manifestMediaBin(resolve(runtimeRoot, 'Tools', 'FFmpeg', platform)));
}

function* locate(tool: MediaTool, options: MediaExecutableOptions, rules?: MediaWorkerRules): PathPlan<MediaExecutable> {
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const runtimeRoot = resolve(options.runtimeRoot || env.UMBRA_ROOT || process.cwd());
  const comfyRoot = options.comfyRoot || join(runtimeRoot, 'Tools', 'ComfyUI');
  const windows = platform === 'win32';
  const name = tool + (windows ? '.exe' : '');
  const which = options.which || ((command: string) => Bun.which(command, { PATH: env.PATH || env.Path || '' }));
  const configured = String(env[tool === 'ffmpeg' ? 'FFMPEG_PATH' : 'FFPROBE_PATH'] || '').trim();
  const sibling = env.FFMPEG_PATH;
  let step = 0;
  for (;;) {
    step = rules ? rules.mediaToolPriority(+(tool === 'ffprobe'), +!!configured, +!!sibling, step) : step + 1;
    if (step === 1 && configured) {
      const path = (yield ['stat', configured]) ? resolve(configured) : which(configured);
      if (path) return { executable: path, source: 'configured' };
    } else if (step === 2 || step === 4) {
      const directory = yield* manifestMediaBin(resolve(runtimeRoot, step === 2 ? 'Tools' : 'Runtime', 'FFmpeg', platform));
      if (directory && (yield ['stat', join(directory, name)])) {
        return { executable: join(directory, name), source: step === 2 ? 'managed' : 'bundled' };
      }
    } else if (step === 3 && tool === 'ffprobe' && sibling) {
      const path = join(dirname(sibling), name);
      if (yield ['stat', path]) return { executable: path, source: 'configured' };
    } else if (step === 5 && tool === 'ffmpeg') {
      const lib = join(comfyRoot, 'venv', windows ? 'Lib' : 'lib');
      const versions = windows ? [] : yield ['list', lib];
      const libraries = windows ? [lib] : (Array.isArray(versions) ? versions : [])
        .filter(entry => /^python\d/.test(entry)).sort().reverse().map(entry => join(lib, entry));
      for (const library of libraries) {
        const bin = join(library, 'site-packages', 'imageio_ffmpeg', 'binaries');
        const entries = yield ['list', bin];
        if (!Array.isArray(entries)) continue;
        for (const entry of entries.sort()) {
          if (!entry.startsWith('ffmpeg-') || windows !== entry.endsWith('.exe')) continue;
          const path = join(bin, entry);
          if (yield ['stat', path]) return { executable: path, source: 'comfyui' };
        }
      }
    } else if (step === 6 || !step) {
      const path = which(tool);
      return path ? { executable: path, source: 'path' } : { executable: tool, source: 'missing' };
    }
  }
}

export function resolveMediaExecutable(tool: MediaTool, options: MediaExecutableOptions = {}): MediaExecutable {
  return sync(locate(tool, options));
}

export async function resolveMediaExecutableAsync(tool: MediaTool, options: MediaExecutableOptions = {}): Promise<MediaExecutable> {
  const { generationRules } = await import('./native/GenerationRules');
  return deferred(locate(tool, options, generationRules()));
}
