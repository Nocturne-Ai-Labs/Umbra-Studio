import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// These two standalone Node/Bun commands can run before Studio starts.
// Only a source checkout can build the core. Never choose an executable
// from --manifest, --comfy-root, the working directory or a staged update.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const native = join(root, 'native');
const bin = join(native, 'bin');
const exe = join(bin, process.platform === 'win32' ? 'umbra-core.exe' : 'umbra-core');

function ensureCore() {
  const builder = join(root, 'scripts', 'build-blood.mjs');
  if (!existsSync(exe) && existsSync(join(native, 'core', 'main.blood')) && existsSync(builder)) {
    const build = spawnSync(process.execPath, [builder, '--if-needed'], { cwd: root, windowsHide: true, stdio: 'inherit' });
    if (build.error) throw build.error;
    if (build.status !== 0) throw new Error('The Studio core could not be built.');
  }
  if (![root, native, bin].every(folder => lstatSync(folder).isDirectory()) || !lstatSync(exe).isFile()) {
    throw new Error('The managed Studio core is unavailable.');
  }
}

export function planSupportModels(manifest, action, requested = [], stateFile = 'support-models.json') {
  ensureCore();
  const profiles = manifest?.profiles;
  if (!profiles || typeof profiles !== 'object' || Array.isArray(profiles)) throw new Error('Model profiles are missing.');
  const input = JSON.stringify({
    schemaVersion: manifest.schemaVersion, ids: Object.keys(profiles), profiles: Object.values(profiles),
    models: manifest.models, action, requested, stateFile,
  });
  const result = spawnSync(exe, ['support-models'], {
    input, cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30000, windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('The Studio core could not read the model manifest.');
  const plan = JSON.parse(result.stdout);
  if (plan.error) throw new Error(plan.error);
  const group = index => {
    const model = manifest.models[index];
    return { ...model, files: model.files.map((file, i) => ({
      ...file, destination: plan.destinations[index][i], sourcePath: plan.sources[index][i],
    })) };
  };
  return {
    ...plan, automatic: plan.automatic.map(group), required: plan.required.map(group),
    manual: plan.manual.map(index => manifest.models[index].id),
  };
}
