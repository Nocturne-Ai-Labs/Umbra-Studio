import { writePinnedDownload } from './PinnedDownload';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { disk, renameExclusive, snapshot } from './ProvisionSwap';
import { environments, runtimePaths, runtimeStatus, runtimeStep, RuntimeStep as R } from './PythonRuntimePolicy';

// Official release artifacts, including headers/libs needed by custom-node builds.
export const COMFY_PYTHON_ARTIFACTS = {
  win32: { url: 'https://github.com/astral-sh/python-build-standalone/releases/download/20261003/cpython-3.13.16%2B20261003-x86_64-pc-windows-msvc-install_only.tar.gz', bytes: 47421192, sha256: '5e100ee3d592ff500f4408a624f054d202e32d9dba8a12b2226bef81083fd778' },
  linux: { url: 'https://github.com/astral-sh/python-build-standalone/releases/download/20261003/cpython-3.13.16%2B20261003-x86_64-unknown-linux-gnu-install_only.tar.gz', bytes: 75271871, sha256: '0a0272910b10417c659a9312fb3f2d7a6d774da7bd510999be7a3ba83273dc1f' },
};
export const AITOOLKIT_PYTHON_ARTIFACTS = {
  win32: { url: 'https://github.com/astral-sh/python-build-standalone/releases/download/20261003/cpython-3.12.15%2B20261003-x86_64-pc-windows-msvc-install_only.tar.gz', bytes: 46509797, sha256: '4b6f0beebbb695a0f3ea237b8c3eaa5bd424f47a7bc25b2fbe3a43390c770f08' },
  linux: { url: 'https://github.com/astral-sh/python-build-standalone/releases/download/20261003/cpython-3.12.15%2B20261003-x86_64-unknown-linux-gnu-install_only.tar.gz', bytes: 66924371, sha256: 'f937814031eab4698ca6d07ec606ede1825768f3f3e99af76d9db3900bee03c5' },
};
export const PORTABLE_GIT_ARTIFACT = { url: 'https://github.com/git-for-windows/git/releases/download/v2.56.0.windows.2/MinGit-2.56.0.2-64-bit.zip', bytes: 39806486, sha256: 'da35e72aa21c005a5a0d298cfbae110bc1609a815730ea0dde84b01a1b3cd3be' };

export function managedPythonPatch(version: '3.12' | '3.13'): string {
  const artifacts = version === '3.13' ? COMFY_PYTHON_ARTIFACTS : AITOOLKIT_PYTHON_ARTIFACTS;
  const patch = artifacts.win32.url.match(/cpython-(\d+\.\d+\.\d+)%2B/i)?.[1];
  if (!patch || !artifacts.linux.url.includes(`cpython-${patch}%2B`)) throw new Error('Managed Python platform pins disagree.');
  return patch;
}

export function ownedPath(root: string, ...parts: string[]): string {
  const base = resolve(root), target = resolve(base, ...parts);
  if (!target.startsWith(base + sep)) throw new Error('Runtime path is outside the selected Umbra installation.');
  let current = base;
  if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('Redirected runtime roots are unsupported.');
  for (const part of target.slice(base.length + 1).split(sep)) {
    current = join(current, part);
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`Redirected runtime path: ${current}`);
  }
  return target;
}

export function inspectComfyPython(toolRoot: string) { return inspectToolPython(toolRoot, '3.13'); }
export function inspectAIToolkitPython(toolRoot: string) { return inspectToolPython(toolRoot, '3.12'); }

export function inspectToolPython(toolRoot: string, target: '3.12' | '3.13') {
  const found = environments.reduce((mask, name, index) => existsSync(join(toolRoot, name)) ? mask | (1 << index) : mask, 0);
  const { environment } = runtimeStatus(found);
  const python = join(toolRoot, environment, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const probe = existsSync(python) ? spawnSync(python, ['-I', '-c', 'import sys,ssl,venv,pip,json; print(json.dumps({"version":sys.version.split()[0],"prefix":sys.prefix,"base":sys.base_prefix}))'], { encoding: 'utf8', windowsHide: true, timeout: 5000 }) : null;
  let version = '';
  try {
    if (probe?.status === 0) {
      const value = JSON.parse(probe.stdout.trim());
      const canonical = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
      if (canonical(value.prefix) === canonical(join(toolRoot, environment))) version = typeof value.version === 'string' ? value.version : '';
    }
  } catch { /* Unverified interpreter. */ }
  const targetVersion = managedPythonPatch(target);
  const { healthy, upgradeAvailable, multipleEnvironments } = runtimeStatus(found, !!version, version === targetVersion);
  return { python, environment, version, targetVersion, healthy, target, upgradeAvailable, multipleEnvironments };
}

export function comfyPackageRoots(root: string): string[] {
  const comfy = ownedPath(root, 'Tools', 'ComfyUI');
  if (process.platform === 'win32') return [ownedPath(comfy, 'venv', 'Lib', 'site-packages')];
  const lib = ownedPath(comfy, 'venv', 'lib');
  return existsSync(lib) ? readdirSync(lib).filter(name => /^python3\.[0-9]+$/.test(name))
    .map(name => ownedPath(comfy, 'venv', 'lib', name, 'site-packages')).filter(existsSync) : [];
}

export function managedGitForTool(toolRoot: string): string {
  let path = resolve(toolRoot);
  for (let depth = 0; depth < 6; depth++, path = dirname(path)) {
    if (basename(path).toLowerCase() !== 'tools') continue;
    const git = ownedPath(dirname(path), 'Runtime', 'Git', 'cmd', 'git.exe');
    if (process.platform === 'win32' && existsSync(git)) return git;
    break;
  }
  return 'git';
}

export async function downloadPinnedRuntime(artifact: { url: string; bytes: number; sha256: string }, destination: string, log: (line: string) => void) {
  const response = await fetch(artifact.url, { signal: AbortSignal.timeout(15 * 60_000) });
  if (!response.ok || !response.body) throw new Error(`Runtime download failed: HTTP ${response.status}`);
  let lastProgress = -1;
  await writePinnedDownload(response.body, destination, artifact, 'Runtime', bytes => {
    const progress = Math.floor(bytes / artifact.bytes * 10) * 10;
    if (progress !== lastProgress) { log(`Runtime download: ${progress}% (${bytes}/${artifact.bytes} bytes)`); lastProgress = progress; }
  });
}

function checkedCommand(command: string, args: string[], cwd?: string) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 180_000 });
  if (result.status !== 0 || result.error) throw new Error(`${command} failed: ${result.error?.message || result.stderr || result.stdout}`);
  return result.stdout;
}

export function ensureComfyPython(root: string, log: (line: string) => void) { return ensureManagedPython(root, '3.13', 'ComfyUI', log); }
export function ensureAIToolkitPython(root: string, log: (line: string) => void) { return ensureManagedPython(root, '3.12', 'AI Toolkit', log); }
export function ensureFizgigPython(root: string, log: (line: string) => void) { return ensureManagedPython(root, '3.12', 'Fizgig', log); }
export function ensureFrameForgePython(root: string, log: (line: string) => void) { return ensureManagedPython(root, '3.12', 'Frame Forge', log); }

async function installRuntime(root: string, home: string, options: {
  kind: 'python' | 'git'; stem: string; artifact: { url: string; bytes: number; sha256: string };
  executable: string; verify(path: string): void; log(line: string): void; message: string;
}) {
  const { kind, stem, artifact, executable, verify, log, message } = options;
  const python = kind === 'python', runtime = ownedPath(root, 'Runtime');
  mkdirSync(runtime, { recursive: true });
  const checkRuntime = snapshot(disk, runtime);
  const stage = ownedPath(root, 'Runtime', '.' + stem + '-' + randomUUID());
  mkdirSync(stage);
  const checkStage = snapshot(disk, stage);
  const archive = join(stage, python ? 'python.tar.gz' : 'MinGit.zip');
  log(message);
  await downloadPinnedRuntime(artifact, archive, log);
  checkRuntime();
  checkStage();
  const entries = checkedCommand('tar', [python ? '-tzf' : '-tf', archive]).split(/\r?\n/).filter(Boolean);
  if (!runtimePaths(kind, entries)) throw new Error((python ? 'Python' : 'Git') + ' archive has an unsafe member path.');
  // Retain Python archives/licenses and publish each patch to a separate
  // base directory. Backup environments can still refer to older patches.
  const extracted = python ? stage : join(stage, 'extracted');
  if (!python) mkdirSync(extracted);
  const checkSource = snapshot(disk, extracted);
  checkedCommand('tar', [python ? '-xzf' : '-xf', archive, '-C', extracted]);
  checkSource();
  verify(ownedPath(root, extracted, executable));
  checkRuntime();
  checkStage();
  checkSource();
  writeFileSync(join(extracted, 'umbra-runtime.json'), JSON.stringify(artifact), { flag: 'wx' });
  if (python) mkdirSync(ownedPath(root, dirname(home)), { recursive: true });
  renameExclusive(extracted, ownedPath(root, home));
}

async function ensureManagedPython(root: string, version: '3.12' | '3.13', tool: string, log: (line: string) => void): Promise<string> {
  const folder = 'Python' + version.replace('.', '');
  let action = runtimeStep('python', R.Start, process.arch === 'x64' && ['win32', 'linux'].includes(process.platform));
  if (action === R.Unsupported) throw new Error(`Managed ${tool} Python supports Windows/Linux x64.`);
  const artifact = (version === '3.13' ? COMFY_PYTHON_ARTIFACTS : AITOOLKIT_PYTHON_ARTIFACTS)[process.platform as 'win32' | 'linux'];
  const targetVersion = managedPythonPatch(version);
  const executable = join('python', process.platform === 'win32' ? 'python.exe' : `bin/python${version}`);
  const verify = (path: string) => {
    const installed = checkedCommand(path, ['-I', '-c', 'import sys,ssl,pip,venv; print(sys.version.split()[0])']).trim();
    if (installed !== targetVersion) throw new Error(`Expected Python ${targetVersion}, found ${installed}.`);
    return installed;
  };
  const legacy = ownedPath(root, 'Runtime', folder, executable);
  action = runtimeStep('python', action, existsSync(legacy));
  const retained = () => log('Existing base interpreter retained; installing a verified versioned runtime.');
  if (action === R.Receipt) {
    let matches = false;
    try {
      const receipt = JSON.parse(readFileSync(ownedPath(root, 'Runtime', folder, 'umbra-runtime.json'), 'utf8'));
      matches = receipt.sha256 === artifact.sha256;
    } catch { retained(); }
    action = runtimeStep('python', action, matches);
  }
  if (action === R.Version) {
    let installed = '';
    try { installed = verify(legacy); } catch { retained(); }
    action = runtimeStep('python', action, !!installed);
    if (action === R.UseLegacy) { log(`Managed ${tool} Python ${installed}`); return legacy; }
  }
  const home = ownedPath(root, 'Runtime', folder, artifact.sha256.slice(0, 12));
  const python = ownedPath(root, home, executable);
  action = runtimeStep('python', action, existsSync(home));
  if (action !== R.UseManaged && action !== R.Install) throw new Error('Unexpected managed runtime decision.');
  if (action === R.Install) await installRuntime(root, home, {
    kind: 'python', stem: folder.toLowerCase(), executable, artifact, verify, log,
    message: `Downloading checksum-pinned Python ${version} for ${tool}`,
  });
  log(`Managed ${tool} Python ${verify(python)}${action === R.Install ? ' installed' : ''}`);
  return python;
}

export async function ensureSetupGit(root: string, log: (line: string) => void): Promise<void> {
  const home = ownedPath(root, 'Runtime', 'Git'), executable = join('cmd', 'git.exe');
  const git = ownedPath(root, home, executable);
  let action = runtimeStep('git', R.Start, process.platform === 'win32');
  if (action === R.Git) action = runtimeStep('git', action, existsSync(git));
  if (action === R.Host) {
    const host = spawnSync('git', ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    action = runtimeStep('git', action, host.status === 0);
  }
  if (action === R.Skip) return;
  if (action === R.Destination) action = runtimeStep('git', action, existsSync(home));
  if (action === R.Incomplete) throw new Error('Managed Git is incomplete. Retain Runtime/Git for diagnosis before retrying.');
  const verify = (path: string) => checkedCommand(path, ['--version']);
  if (action !== R.UseManaged && action !== R.Install) throw new Error('Unexpected managed runtime decision.');
  if (action === R.Install) await installRuntime(root, home, {
    kind: 'git', stem: 'git', executable, artifact: PORTABLE_GIT_ARTIFACT, verify, log,
    message: 'Downloading checksum-pinned portable Git for Setup',
  });
  verify(git);
  process.env.PATH = `${dirname(git)};${process.env.PATH || ''}`;
  log('Setup uses Umbra’s managed portable Git');
}
