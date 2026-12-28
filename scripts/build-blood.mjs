import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { bloodExecutable } from '../shared/bloodRuntime.mjs';

// Dev launchers need a first build, but normal starts can skip Python and
// the compiler entirely when the existing host binary is current.
function upToDate() {
  const binary = join('native', 'bin', bloodExecutable(process.platform));
  const rules = join('native', 'bin', 'umbra-rules.wasm');
  if (!existsSync(binary) || !existsSync(rules)) return false;
  const core = join('native', 'core');
  if (!existsSync(core)) return true; // Portable package.
  const built = Math.min(statSync(binary).mtimeMs, statSync(rules).mtimeMs);
  const sources = readdirSync(core).filter(name => /\.(blood|c|h)$/.test(name)).map(name => join(core, name));
  const policies = join('native', 'rules');
  sources.push(...readdirSync(policies).filter(name => name.endsWith('.blood')).map(name => join(policies, name)));
  sources.push('scripts/build-blood.py', 'scripts/blood_sdk.py');
  return sources.every(file => statSync(file).mtimeMs <= built);
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--if-needed' && upToDate()) process.exit(0);
const python = process.platform === 'win32' ? 'python' : 'python3';
const result = spawnSync(python, ['scripts/build-blood.py', ...args.filter(arg => arg !== '--if-needed')], {
  stdio: 'inherit', windowsHide: true,
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
