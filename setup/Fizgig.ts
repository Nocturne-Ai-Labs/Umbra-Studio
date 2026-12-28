import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { ensureFizgigPython, ensureSetupGit, ownedPath } from './ComfyPythonRuntime';
import { FIZGIG_REPOSITORY, FIZGIG_REVISION, fizgigPort } from '../shared/fizgig';
import { inspectLoopbackListeners } from '../shared/loopbackListener';
import { prepareFizgigNativeUpdates, restoreFizgigUpdateAdapters } from './FizgigManagedUpdates';
import { checkFizgigIdle, fizgigDiscovery, fizgigEnvironment, fizgigUpdate, Update } from './FizgigPolicy';

function fizgigPaths(root: string) {
  const path = ownedPath(root, 'Tools', 'Fizgig');
  let environment = 'venv';
  const marker = ownedPath(root, 'Tools', 'Fizgig', '.umbra-environment.json');
  if (existsSync(marker)) {
    environment = fizgigEnvironment(JSON.parse(readFileSync(marker, 'utf8'))?.environment);
  }
  return { path, marker, python: ownedPath(root, 'Tools', 'Fizgig', environment, ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python'])) };
}

const verifyScript = "import sys; sys.path.insert(0,'src'); import torch, transformers, accelerate, safetensors, PIL, psutil; import fizgig.web.server; print('UMBRA_FIZGIG_OK')";
const FIZGIG_DEPENDENCY_CHECK = "import importlib.util; assert all(importlib.util.find_spec(x) for x in ['torch','transformers','accelerate','safetensors','PIL','psutil']); print('UMBRA_FIZGIG_OK')";
function discoverFizgig(root: string, verify: boolean) {
  const paths = fizgigPaths(root);
  const files = ['fizgig.py', 'requirements.txt', 'src/fizgig/web/server.py', 'src/fizgig/web/static/index.html'];
  let sources = 0;
  for (const [i, file] of files.entries()) {
    if (!existsSync(ownedPath(root, 'Tools', 'Fizgig', file))) break;
    sources |= 1 << i;
  }
  const python = sources === 15 && existsSync(paths.python);
  const plan = (result?: boolean) => fizgigDiscovery(sources, python, verify, result);
  const state = plan();
  const finish = (result?: boolean) => {
    const installed = state !== 0;
    const ready = result !== undefined && plan(result) === 3;
    return { ...paths, installed, ready, error: ready ? '' : installed ? 'Fizgig dependencies need verification or repair in Umbra Setup.' : 'Install Fizgig in Umbra Setup.' };
  };
  const options = { cwd: paths.path, encoding: 'utf8' as const, windowsHide: true, timeout: 3000, shell: false };
  return { python: paths.python, args: ['-c', FIZGIG_DEPENDENCY_CHECK], options, probe: state === 2, finish };
}

export function inspectFizgig(root: string, verify = true) {
  const check = discoverFizgig(root, verify);
  if (!check.probe) return check.finish();
  const result = spawnSync(check.python, check.args, check.options);
  return check.finish(result.status === 0 && result.stdout.includes('UMBRA_FIZGIG_OK'));
}

// Live status must never synchronously wait for Python on the server thread.
export async function inspectFizgigLive(root: string) {
  const check = discoverFizgig(root, true);
  if (!check.probe) return check.finish();
  const verified = await new Promise<boolean>(resolve => {
    execFile(check.python, check.args, check.options, (error, stdout) => resolve(!error && stdout.includes('UMBRA_FIZGIG_OK')));
  });
  return check.finish(verified);
}

export async function assertFizgigStopped(root: string) {
  const { path } = fizgigPaths(root);
  // No Fizgig here means a separate trainer elsewhere is not ours to inspect or stop.
  if (!existsSync(path)) return;
  const listener = await inspectLoopbackListeners(fizgigPort());
  checkFizgigIdle(listener.some(item => item.state !== 'closed'));
  const target = path.replaceAll('\\', '/').toLowerCase() + '/';
  const encoded = Buffer.from(target).toString('base64');
  const result = process.platform === 'win32'
    ? spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; $target=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}')); $active=@(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and ([string]$_.CommandLine).Replace('\\','/').ToLowerInvariant().Contains($target) }).Count -gt 0; if($active){'active'}else{'stopped'}`], { encoding: 'utf8', windowsHide: true, timeout: 10000 })
    : spawnSync('ps', ['-eo', 'args='], { encoding: 'utf8', timeout: 10000 });
  const active = result.status === 0 && (process.platform === 'win32' ? result.stdout.trim() !== 'stopped' : result.stdout.split('\n').some(line => line.replaceAll('\\', '/').toLowerCase().includes(target)));
  checkFizgigIdle(false, { ok: result.status === 0, active });
}

export async function installFizgig(root: string, log: (line: string) => void) {
  await assertFizgigStopped(root);
  await ensureSetupGit(root, log);
  const basePython = await ensureFizgigPython(root, log);
  const { path, marker } = fizgigPaths(root);
  mkdirSync(ownedPath(root, 'Tools'), { recursive: true });
  const installerEnv = { ...process.env, PYTHONUNBUFFERED: '1', DISABLE_CUDA: '1' };
  // Do not inherit another managed tool's interpreter or dependency constraints.
  for (const key of ['VIRTUAL_ENV', 'PYTHONHOME', 'PYTHONPATH', 'PIP_CONSTRAINT', 'PIP_BUILD_CONSTRAINT', 'UV_CONSTRAINT', 'UV_PROJECT_ENVIRONMENT']) delete (installerEnv as NodeJS.ProcessEnv)[key];
  const run = (command: string, args: string[], cwd = path) => {
    log(`Fizgig: ${args[0]} ${args[1] || ''}`);
    const result = spawnSync(command, args, { cwd, stdio: 'inherit', windowsHide: true, env: installerEnv });
    if (result.status !== 0) throw new Error('Fizgig installation failed. Review the dependency output above; the previous environment is retained.');
  };
  if (!existsSync(path)) run('git', ['clone', '--no-checkout', FIZGIG_REPOSITORY, path], join(root, 'Tools'));
  const git = (args: string[]) => spawnSync('git', args, { cwd: path, encoding: 'utf8', windowsHide: true, timeout: 15000 });
  const origin = git(['remote', 'get-url', 'origin']);
  if (origin.status !== 0 || origin.stdout.trim().replace(/\.git$/, '') !== FIZGIG_REPOSITORY.replace(/\.git$/, '')) throw new Error('Fizgig folder has a different upstream. Keep it intact and review its origin.');
  if (existsSync(marker)) restoreFizgigUpdateAdapters(root);
  try {
    const previous = git(['rev-parse', '--verify', 'HEAD']);
    const dirty = git(['diff', '--name-only', 'HEAD']);
    // A new --no-checkout clone has no index; checkout is safe only for that fresh path.
    const hasSource = existsSync(join(path, 'fizgig.py'));
    const clean = dirty.status === 0 && !dirty.stdout.trim();
    const staged = hasSource && clean ? git(['diff', '--cached', '--name-only']) : null;
    const identified = previous.status === 0 && !!previous.stdout.trim();
    const indexClean = staged?.status === 0 && !staged.stdout.trim();
    if (!fizgigUpdate(Update.Worktree, +hasSource | +identified << 1 | +clean << 2 | +indexClean << 3)) {
      throw new Error('Fizgig has local source changes. Preserve and review them before updating.');
    }
    run('git', ['fetch', 'origin', FIZGIG_REVISION]);
    const current = hasSource && previous.stdout.trim() === FIZGIG_REVISION;
    const ancestor = hasSource && !current && git(['merge-base', '--is-ancestor', previous.stdout.trim(), FIZGIG_REVISION]).status === 0;
    const verified = current && inspectFizgig(root).ready;
    const step = fizgigUpdate(Update.Revision, +hasSource | +current << 1 | +ancestor << 2 | +verified << 3);
    if (!step) throw new Error('Installed Fizgig is newer or divergent. Umbra will not downgrade it.');
    if (step === 2) { log('Fizgig is already installed at the reviewed revision.'); return; }
    run('git', ['checkout', '--detach', FIZGIG_REVISION]);
    try {
      const environment = `venv-umbra-${randomUUID()}`;
      const envPath = ownedPath(root, 'Tools', 'Fizgig', environment);
      run(basePython, ['-m', 'venv', '--copies', envPath]);
      const python = join(envPath, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
      run(python, ['-m', 'pip', 'install', 'uv']);
      // Upstream splits torch's CUDA index from ordinary PyPI dependencies and disables HQQ's optional CUDA build.
      run(python, ['uv_install_deps.py', 'requirements.txt', envPath]);
      run(python, ['-c', verifyScript]);
      const temporary = ownedPath(root, 'Tools', 'Fizgig', '.umbra-environment.json.tmp');
      writeFileSync(temporary, JSON.stringify({ environment, revision: FIZGIG_REVISION }));
      renameSync(temporary, marker);
      log('Fizgig verified. Models are selected separately in its native UI. Previous environments and user_data are preserved.');
    } catch (error) {
      if (hasSource && previous.status === 0) run('git', ['checkout', '--detach', previous.stdout.trim()]);
      throw error;
    }
  } finally {
    prepareFizgigNativeUpdates(root);
  }
}
