import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { MODEL_MANIFESTS, type readModelSetupManifest } from '../setup/ModelSetupCatalog';
import { generationRules } from './native/GenerationRules';
import { runBlood } from './native/BloodSession';

export type ManagedVideoFamily = 'minimax_h3' | 'ltx25' | 'ltx23';
type Manifest = ReturnType<typeof readModelSetupManifest>;
type File = Manifest['models'][number]['files'][number];
type Selection = { profiles: string[]; indexes: number[] };
type Observer = {
  read(path: string): Promise<string>;
  size(path: string): Promise<number>;
};
const disk: Observer = {
  read: path => readFile(path, 'utf8'),
  async size(path) {
    const info = await stat(path);
    return info.isFile() ? info.size : -1;
  },
};

// No WebAssembly view is held over an async stat or manifest read.
let pointer: number | undefined;
const batch = 512;
function buffer() {
  const api = generationRules();
  pointer ??= api.blood_alloc(16 * batch, 16);
  if (!pointer) throw new Error('Invalid video readiness buffer.');
  return { api, offset: pointer };
}

function videoMode(family: string | null, reference: boolean, prompt: boolean) {
  if (!family || family.length > 32) return 0;
  const { api, offset } = buffer();
  const bytes = new Uint8Array(api.memory.buffer, offset, family.length);
  for (let i = 0; i < family.length; i++) bytes[i] = Math.min(family.charCodeAt(i), 255);
  return api.toolVideoMode(offset, family.length, +reference, +prompt);
}

function missingFiles(files: File[], observed: number[]) {
  const { api, offset } = buffer();
  const pairs = new Float64Array(api.memory.buffer, offset, batch * 2);
  const missing: string[] = [];
  for (let from = 0; from < files.length; from += batch) {
    const count = Math.min(batch, files.length - from);
    for (let i = 0; i < count; i++) {
      const expected = files[from + i].bytes;
      pairs[i * 2] = typeof expected === 'number' ? expected : NaN;
      pairs[i * 2 + 1] = observed[from + i];
    }
    const length = api.toolVideoMissing(offset, count * 2);
    if (length < 0 || length > count) throw new Error('Invalid video readiness decision.');
    for (let i = 0; i < length; i++) missing.push(files[from + pairs[i]].destination);
  }
  return missing;
}

export async function inspectManagedVideoModels(
  sourceRoot: string,
  runtimeRoot: string,
  family: string | null,
  referenceMode = false,
  promptForge = false,
  io: Observer = disk,
) {
  const mode = videoMode(family, referenceMode, promptForge);
  if (!mode) return null;
  const text = await io.read(join(sourceRoot, 'defaults', 'UmbraUI', MODEL_MANIFESTS.requirements));
  const manifest = JSON.parse(text) as Manifest;
  if (manifest.schemaVersion !== 1 || !manifest.profiles || !Array.isArray(manifest.models)) throw new Error('Invalid model manifest.');
  const modelsRoot = resolve(runtimeRoot, 'Tools', 'ComfyUI', 'models');
  const all: File[] = [];
  const unsafeModels: number[] = [];
  // Keep OS-specific path semantics and Unicode folding with the host.
  // The setup planner applies profile filters and last-declaration wins
  // deduplication before returning any ordinals for disk inspection.
  const models = manifest.models.map((model, index) => {
    if (model.installPolicy !== 'automatic') return { automatic: false, profiles: [], keys: [] };
    let unsafe = false;
    const keys = model.files.map(file => {
      all.push(file);
      const name = typeof file?.destination === 'string' ? file.destination : '';
      const rel = relative(modelsRoot, resolve(modelsRoot, name));
      if (!rel || rel.startsWith('..') || isAbsolute(rel)) unsafe = true;
      return name.toLowerCase();
    });
    if (unsafe) unsafeModels.push(index);
    return { automatic: true, profiles: model.profiles, keys };
  });
  const { profiles, indexes } = await runBlood<Selection>('tool-updates', {
    action: 'video', mode, models, unsafeModels,
  }, { lane: 'video' });
  const files = indexes.map(i => all[i]);
  const observed: number[] = [];
  let cursor = 0;
  async function inspect() {
    while (cursor < files.length) {
      const i = cursor++;
      observed[i] = await io.size(join(modelsRoot, files[i].destination)).catch(() => -1);
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, files.length) }, inspect));
  return { family: family as ManagedVideoFamily, profiles, totalFiles: files.length, missing: missingFiles(files, observed) };
}
