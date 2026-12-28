import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import type { HostNodeRuntime } from '../shared/hostNodeRuntime';
import { ownedPath } from './ComfyPythonRuntime';
import { prepareToolkitSqlite } from './ToolkitPolicy';

export function ensureAIToolkitSqlite(runtimeRoot: string, ui: string, runtime: HostNodeRuntime, log: (line: string) => void): void {
  const packageRoot = join(ui, 'node_modules', 'sqlite3');
  const probe = (cwd: string) => spawnSync(runtime.executable, ['-e', "const s=require('sqlite3');const db=new s.Database(':memory:');db.get('SELECT 1 AS value',(error,row)=>{if(error||row.value!==1)process.exitCode=1;db.close();});"],
    { cwd, env: runtime.env, encoding: 'utf8', timeout: 30000 });
  // node-gyp cannot safely build under a path containing spaces. Keep
  // the scratch build separate until its own in-memory SELECT succeeds.
  let temporaryRoot = '';
  const addon = (root: string) => join(root, 'build', 'Release', 'node_sqlite3.node');
  const builtAddon = (scratch: string) => addon(join(scratch, 'node_modules', 'sqlite3'));
  prepareToolkitSqlite({
    installed: () => existsSync(join(packageRoot, 'package.json')),
    initial: () => {
      const result = probe(ui);
      return { ok: result.status === 0, stderr: String(result.stderr || ''),
        fallback: String(result.error?.message || 'SQLite native probe failed.') };
    },
    binding: () => existsSync(addon(packageRoot)),
    version: () => JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).version,
    scratch: () => {
      temporaryRoot = realpathSync(tmpdir());
      return mkdtempSync(join(temporaryRoot, 'umbra-sqlite-'));
    },
    build: (version, scratch) => {
      writeFileSync(join(scratch, 'package.json'), JSON.stringify({
        name: 'umbra-sqlite-native-build', version: '1.0.0', private: true, dependencies: { sqlite3: version },
      }));
      log(`Rebuilding SQLite ${version} for this Linux system in ${scratch}.`);
      return spawnSync(runtime.executable, [runtime.npmCli, 'install', '--build-from-source', '--no-audit', '--no-fund'],
        { cwd: scratch, env: runtime.env, stdio: 'inherit', timeout: 15 * 60_000 }).status === 0;
    },
    probe: scratch => probe(scratch).status === 0,
    binary: scratch => lstatSync(builtAddon(scratch)),
    promote: scratch => {
      const destination = ownedPath(runtimeRoot, relative(runtimeRoot, packageRoot), 'build', 'Release', 'node_sqlite3.node');
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(builtAddon(scratch), destination);
      return probe(ui).status === 0;
    },
    verified: () => log('SQLite native binding rebuilt and its in-memory query verified.'),
    directChild: scratch => dirname(scratch) === temporaryRoot,
    linked: scratch => lstatSync(scratch).isSymbolicLink(),
    cleanup: scratch => rmSync(scratch, { recursive: true, force: true }),
  });
}
