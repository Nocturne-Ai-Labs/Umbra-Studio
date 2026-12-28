import { join, sep } from 'node:path';
import { existsSync, readFileSync, writeFileSync, symlinkSync, lstatSync, realpathSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { managedGitForTool, ownedPath } from './ComfyPythonRuntime';
import { fizgigEnvironment, fizgigUpdate, legacyFizgigEdit, reconcileFizgigBranch, Update } from './FizgigPolicy';

// Only these eight historical edits are candidates for restoration.
// The Blood recognizer never constructs a modified upstream source.
const files = [
  ['update_fizgig.bat', 1], ['update_fizgig_rocm.bat', 1], ['update_fizgig.sh', 2],
  ['update_fizgig.py', 3], ['install_fizgig_rocm.sh', 2], ['install_fizgig_rocm.bat', 1],
  ['src/fizgig/web/server.py', 4], ['src/fizgig/web/app_window.py', 5],
] as const;
const normalize = (text: string) => text.replaceAll('\r\n', '\n');

/** Restore only exact legacy Umbra modifications; leave all unrelated upstream/user edits intact. */
export function restoreFizgigUpdateAdapters(root: string) {
  const path = ownedPath(root, 'Tools', 'Fizgig');
  const git = managedGitForTool(path);
  const entries: { file: string; original: string; matched: Buffer }[] = [];
  for (const [file, kind] of files) {
    const target = ownedPath(root, 'Tools', 'Fizgig', file);
    if (!existsSync(target)) continue;
    const result = spawnSync(git, ['show', `HEAD:${file}`], { cwd: path, encoding: 'utf8', windowsHide: true, timeout: 10000 });
    if (result.status !== 0) continue;
    const original = normalize(result.stdout);
    const matched = readFileSync(target);
    const text = matched.toString('utf8');
    if (!legacyFizgigEdit(kind, original, normalize(text)) || !Buffer.from(text).equals(matched)) continue;
    entries.push({ file, original: result.stdout, matched });
  }
  // Other Git probes can run for seconds. Recheck the index, ownership
  // and exact local bytes immediately before each restoration.
  for (const { file, original, matched } of entries) {
    const staged = spawnSync(git, ['diff', '--cached', '--quiet', '--', file], { cwd: path, windowsHide: true, timeout: 10000 });
    if (staged.status !== 0) continue;
    const target = ownedPath(root, 'Tools', 'Fizgig', file);
    if (existsSync(target) && matched.equals(readFileSync(target))) writeFileSync(target, original);
  }
}

/** Upstream launchers/updaters expect venv. Adapt the installation, not upstream source. */
export function prepareFizgigNativeUpdates(root: string) {
  restoreFizgigUpdateAdapters(root);
  const path = ownedPath(root, 'Tools', 'Fizgig');
  const marker = ownedPath(root, 'Tools', 'Fizgig', '.umbra-environment.json');
  if (!existsSync(marker)) return;
  const environment = fizgigEnvironment(JSON.parse(readFileSync(marker, 'utf8'))?.environment);
  const target = ownedPath(root, 'Tools', 'Fizgig', environment);
  const alias = join(path, 'venv');
  const managed = environment !== 'venv';
  const present = managed && existsSync(target);
  const found = present && existsSync(alias);
  const old = found ? realpathSync(alias) : '';
  const same = found && old === realpathSync(target);
  const link = found && !same && lstatSync(alias).isSymbolicLink();
  const action = fizgigUpdate(Update.Alias, +managed | +present << 1 | +found << 2 | +same << 3 |
    +link << 4 | +old.startsWith(path + sep) << 5);
  if (action === 3) throw new Error('Fizgig already has a different native venv; preserve it before reconciling environments.');
  if (action === 4) throw new Error('Fizgig venv points outside its installation.');
  if (action === 2) unlinkSync(alias);
  if ((action === 1 || action === 2) && !existsSync(alias)) symlinkSync(target, alias, process.platform === 'win32' ? 'junction' : 'dir');
  // A tracking branch lets the official updater use git pull, while retaining this exact revision.
  const git = managedGitForTool(path);
  const run = (args: string[]) => spawnSync(git, args, { cwd: path, encoding: 'utf8', windowsHide: true, timeout: 10000 });
  reconcileFizgigBranch(run);
}
