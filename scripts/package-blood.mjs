import { chmodSync, copyFileSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { bloodExecutable, bloodNotices, bloodRules } from '../shared/bloodRuntime.mjs';

// Never copy the SDK, compiler cache, vendor tree or binaries for another host.
// The caller removes stale managed native/ files before staging the new runtime.
export function copyBloodRuntime(sourceRoot, packagedAppDir, platform) {
  const binary = join('bin', bloodExecutable(platform));
  // Bun inlines the package contract in the main server bundle. Do the
  // same for the unbundled TypeScript fallback in the staged app, whose
  // native directory contains only binaries and licenses.
  const relative = join('backend', 'native', 'GenerationRules.ts');
  const source = join(sourceRoot, relative);
  const staged = join(packagedAppDir, relative);
  const loader = readFileSync(source, 'utf8');
  const declaration = "import rulesPackage from '../../native/rules/package.blood' with { type: 'text' };";
  if (!loader.startsWith(declaration)) throw new Error('Missing Blood contract import');
  const contract = readFileSync(join(sourceRoot, 'native', 'rules', 'package.blood'), 'utf8');
  const embedded = 'const rulesPackage = ' + JSON.stringify(contract) + ';' + loader.slice(declaration.length);
  const entry = lstatSync(staged, { throwIfNoEntry: false });
  if (entry && (!entry.isFile() || entry.nlink !== 1 || entry.ino === lstatSync(source).ino)) {
    throw new Error('Unsafe staged rule loader');
  }
  mkdirSync(dirname(staged), { recursive: true });
  writeFileSync(staged, embedded);

  for (const file of [binary, join('bin', bloodRules), ...bloodNotices.map(name => join('licenses', name))]) {
    const source = join(sourceRoot, 'native', file);
    const target = join(packagedAppDir, 'native', file);
    if (!lstatSync(source).isFile()) throw new Error(`Invalid native source file: ${source}`);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
  }
  if (platform === 'linux') chmodSync(join(packagedAppDir, 'native', binary), 0o755);
}
