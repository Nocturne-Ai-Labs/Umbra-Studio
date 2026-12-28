import { execFile, spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { join, win32, posix } from 'node:path';

export type HostNodeRuntime = {
  available: boolean; version: string; major: number; executable: string; npmCli: string; env: NodeJS.ProcessEnv;
};
type Probe = (command: string, args: string[], env: NodeJS.ProcessEnv) => { status: number | null; stdout?: string; stderr?: string };
type ProbeCommand = Parameters<Probe>;
type HostOptions = {
  env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform; refreshedPath?: () => string;
  probe?: Probe; fileExists?: (path: string) => boolean; canonical?: (path: string) => string;
};

function pathCommand(env: NodeJS.ProcessEnv): ProbeCommand {
  const powershell = join(env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  return [powershell, ['-NoProfile', '-NonInteractive', '-Command',
    "[Console]::Write([Environment]::ExpandEnvironmentVariables([Environment]::GetEnvironmentVariable('Path','Machine')+';'+[Environment]::GetEnvironmentVariable('Path','User')))"],
    env];
}

const syncProbe: Probe = (command, args, env) => spawnSync(command, args,
  { env, encoding: 'utf8', windowsHide: true, timeout: 5000, shell: false });

function asyncProbe(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<ReturnType<Probe>> {
  return new Promise(resolve => {
    execFile(command, args, { env, encoding: 'utf8', windowsHide: true, timeout: 5000, shell: false },
      (error, stdout) => resolve({ status: error ? null : 0, stdout }));
  });
}

export function currentWindowsPath(env: NodeJS.ProcessEnv = process.env): string {
  const result = syncProbe(...pathCommand(env));
  return result.status === 0 ? result.stdout?.trim() || '' : '';
}

// Setup and live status use the same executable selection and npm checks.
// Yield each process invocation so the server never waits synchronously.
function* detectNode(options: HostOptions, refresh: string): Generator<ProbeCommand, HostNodeRuntime, ReturnType<Probe>> {
  const env = { ...(options.env || process.env) }, platform = options.platform || process.platform;
  const { dirname, join, resolve } = platform === 'win32' ? win32 : posix;
  const separator = platform === 'win32' ? ';' : ':';
  const inherited = String(env.PATH || env.Path || '');
  const directories = [...new Set([...inherited.split(separator), ...refresh.split(separator)]
    .map(path => path.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean))];
  const fileExists = options.fileExists || existsSync;
  const canonical = options.canonical || realpathSync;
  let unsupported = '';
  for (const directory of directories) {
    const executable = join(directory, platform === 'win32' ? 'node.exe' : 'node');
    if (!fileExists(executable)) continue;
    // The npm CLI is bound to the same installation, instead of invoking a .cmd through a shell.
    let nodeRoot: string;
    try { nodeRoot = dirname(canonical(executable)); }
    catch { continue; } // Removed during an install or PATH refresh.
    const candidates = platform === 'win32' ? [join(nodeRoot, 'node_modules/npm/bin/npm-cli.js')]
      : [join(nodeRoot, '../lib/node_modules/npm/bin/npm-cli.js'), join(nodeRoot, '../share/nodejs/npm/bin/npm-cli.js')];
    const npmCli = candidates.find(fileExists);
    if (!npmCli) continue;
    const path = [dirname(executable), ...directories].join(separator);
    const childEnv = { ...env, PATH: path, ...(platform === 'win32' ? { Path: path } : {}) };
    const node = yield [executable, ['--version'], childEnv];
    const version = String(node.stdout || '').trim();
    const major = Number(version.match(/^v?(\d+)\./)?.[1] || 0);
    if (node.status !== 0 || major < 20) { unsupported ||= version; continue; }
    const npm = yield [executable, [npmCli, '--version'], childEnv];
    if (npm.status !== 0 || !/^\d+\./.test(String(npm.stdout || '').trim())) continue;
    return { available: true, version, major, executable: resolve(executable), npmCli: resolve(npmCli), env: childEnv };
  }
  return { available: false, version: unsupported, major: Number(unsupported.match(/^v?(\d+)\./)?.[1] || 0), executable: '', npmCli: '', env };
}

export function resolveHostNodeRuntime(options: HostOptions = {}): HostNodeRuntime {
  const refresh = (options.platform || process.platform) === 'win32'
    ? (options.refreshedPath || (() => currentWindowsPath(options.env)))() : '';
  const probe = options.probe || syncProbe;
  const detection = detectNode(options, refresh);
  let next = detection.next();
  while (next.done === false) next = detection.next(probe(...next.value));
  return next.value;
}

export async function resolveHostNodeRuntimeAsync(options: HostOptions = {}): Promise<HostNodeRuntime> {
  let refresh = '';
  if ((options.platform || process.platform) === 'win32') {
    if (options.refreshedPath) refresh = options.refreshedPath();
    else {
      const result = await asyncProbe(...pathCommand(options.env || process.env));
      if (result.status === 0) refresh = result.stdout?.trim() || '';
    }
  }
  const probe = options.probe || asyncProbe;
  const detection = detectNode(options, refresh);
  let next = detection.next();
  while (next.done === false) next = detection.next(await probe(...next.value));
  return next.value;
}
