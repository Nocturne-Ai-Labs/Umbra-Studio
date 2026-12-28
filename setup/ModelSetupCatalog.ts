import { classifyModel, expandSetupProfiles, ModelView } from './OnboardingPolicy';
import { readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join, resolve, relative, isAbsolute } from 'node:path';

export type ModelSetupPack = 'requirements' | 'support';
export const MODEL_MANIFESTS: Record<ModelSetupPack, string> = {
  requirements: 'model-requirements-manifest.json',
  support: 'model-manifest.json',
};
export const SHARED_VISION_PROFILES = ['canvas-reference-sdxl', 'canvas-reference-flux'];

export function sharedSupportCatalog(sourceRoot: string) {
  const support = readModelSetupManifest(sourceRoot, 'support');
  const requirements = readModelSetupManifest(sourceRoot, 'requirements');
  const dataForge = JSON.parse(readFileSync(join(sourceRoot, 'defaults', 'DataForge', 'model-manifest.json'), 'utf8')) as Manifest;
  const models = [
    ...support.models.filter(model => classifyModel(ModelView.SharedSupport, model)),
    ...requirements.models.filter(model => classifyModel(ModelView.SharedVision, model, SHARED_VISION_PROFILES)),
    ...dataForge.models,
  ];
  const files = new Map<string, number>();
  for (const model of models) for (const file of model.files) files.set(`${model.id}/${file.destination || file.path}`, file.bytes);
  return { bytes: [...files.values()].reduce((total, bytes) => total + bytes, 0), modelIds: models.map(model => model.id) };
}
type ModelFile = { destination: string; path?: string; bytes: number; sha256?: string };
type Manifest = {
  schemaVersion: number;
  profiles: Record<string, { label: string; description: string; noDownload?: boolean; requiresProfiles?: string[] }>;
  models: {
    id: string; installPolicy: string; profiles: string[]; license?: string; licenseUrl?: string;
    licenseNotice?: string; reference?: string; purpose?: string; repository?: string; revision?: string; files: ModelFile[];
  }[];
};

export function readModelSetupManifest(sourceRoot: string, pack: ModelSetupPack): Manifest {
  if (!Object.hasOwn(MODEL_MANIFESTS, pack)) throw new Error('Choose a supported model pack.');
  const manifest = JSON.parse(readFileSync(join(sourceRoot, 'defaults', 'UmbraUI', MODEL_MANIFESTS[pack]), 'utf8')) as Manifest;
  if (manifest.schemaVersion !== 1 || !manifest.profiles || !Array.isArray(manifest.models)) throw new Error('Invalid model manifest.');
  return manifest;
}

export function modelSetupSelection(sourceRoot: string, pack: ModelSetupPack, value: unknown) {
  const manifest = readModelSetupManifest(sourceRoot, pack);
  return expandSetupProfiles(manifest.profiles, value);
}

export async function modelSetupCatalog(sourceRoot: string, runtimeRoot: string) {
  const modelsRoot = join(runtimeRoot, 'Tools', 'ComfyUI', 'models');
  const packs = [];
  for (const pack of Object.keys(MODEL_MANIFESTS) as ModelSetupPack[]) {
    const manifest = readModelSetupManifest(sourceRoot, pack);
    const files = new Map<string, ModelFile & {
      present: boolean; profiles: string[];
      licenses: { label: string; url: string; notice: string }[];
    }>();
    const manualModels = [];
    for (const model of manifest.models) {
      const decision = classifyModel(ModelView.Catalog, model);
      if (decision === 2) {
        manualModels.push({ id: model.id, purpose: model.purpose || model.id, reference: model.reference,
          destinations: model.files.map(file => file.destination) });
      }
      if (decision !== 1) continue;
      for (const file of model.files) {
        const target = resolve(modelsRoot, file.destination);
        const rel = relative(modelsRoot, target);
        if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('Unsafe model destination.');
        const key = file.destination.toLowerCase();
        let entry = files.get(key);
        if (!entry) {
          const info = await stat(target).catch(() => null);
          entry = { ...file, present: !!info?.isFile() && info.size === file.bytes, profiles: [], licenses: [] };
          files.set(key, entry);
        }
        entry.profiles = [...new Set([...entry.profiles, ...model.profiles])];
        if (model.license) {
          const notice = {
            label: model.license,
            url: model.licenseUrl || (model.repository ? `https://huggingface.co/${model.repository}/tree/${model.revision || 'main'}` : ''),
            notice: model.licenseNotice || '',
          };
          if (!entry.licenses.some(item => item.label === notice.label && item.url === notice.url)) entry.licenses.push(notice);
        }
      }
    }
    packs.push({ id: pack, profiles: Object.entries(manifest.profiles).map(([id, profile]) => ({ id, ...profile })), files: [...files.values()], manualModels });
  }
  return { modelsRoot, packs };
}
