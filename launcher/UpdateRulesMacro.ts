import { lstatSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

// Bun substitutes this constant when building the standalone worker. In
// source tests use the same tree as the importing launcher. Never resolve
// the module against a request, workspace, working directory or payload.
export function embeddedUpdateRules(): string {
  if (basename(import.meta.path) !== 'UpdateRulesMacro.ts' || basename(import.meta.dir) !== 'launcher') {
    throw new Error('Update policy must be embedded from launcher source.');
  }
  const root = resolve(import.meta.dir, '..');
  const native = join(root, 'native');
  const bin = join(native, 'bin');
  const path = join(bin, 'umbra-rules.wasm');
  if (![root, native, bin].every(dir => lstatSync(dir).isDirectory())) throw new Error('Redirected update policy source.');
  const info = lstatSync(path);
  if (!info.isFile() || info.size > 1024 * 1024) throw new Error('Invalid update policy source.');
  const bytes = readFileSync(path);
  const module = new WebAssembly.Module(bytes);
  const names = new Set(WebAssembly.Module.exports(module).map(item => item.name));
  if (WebAssembly.Module.imports(module).length ||
    !['memory', 'blood_alloc', 'updateEntry', 'updateInventory', 'updateVersion', 'updateProtected', 'updatePreserve',
      'updateRecovery', 'updateNodeResult'].every(key => names.has(key))) {
    throw new Error('Missing Studio update rules. Rebuild the Blood runtime before packaging.');
  }
  return bytes.toString('base64');
}

// Only a source checkout before its first native build may lack the
// artifact. The setup policies separately check that layout before use.
export function optionalEmbeddedRules() {
  try { return embeddedUpdateRules(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}

// Strict clients retain a mandatory build-time check. The encoded bytes
// are emitted only by the shared loader.
export function requireUpdateRules() {
  return !!embeddedUpdateRules();
}
