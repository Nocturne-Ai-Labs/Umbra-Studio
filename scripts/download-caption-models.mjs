#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDataForgeModel } from './lib/model-bundle-files.mjs';
import { selectedModels } from './lib/model-bundle-policy.mjs';

const ROOT = process.cwd();
const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODELS_ROOT = path.join(ROOT, 'User', 'Models', 'DataForgeCaption');
const MANIFEST_PATH = path.join(APP_ROOT, 'defaults', 'DataForge', 'model-manifest.json');
const HF_BASE = process.env.HF_BASE_URL || 'https://huggingface.co';

function loadModel() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const [model] = selectedModels(manifest.models, 'DataForgeCaption');
  if (!model) throw new Error(`No DataForgeCaption model was found in ${MANIFEST_PATH}`);
  return model;
}

async function main() {
  const model = loadModel();
  const modelDir = path.join(MODELS_ROOT, model.folder);
  console.log(`[caption-models] ${model.repository}@${model.revision}`);
  console.log(`[caption-models] target: ${modelDir}`);
  await ensureDataForgeModel(model, MODELS_ROOT, HF_BASE, { caption: true });
  console.log('[caption-models] pinned natural caption model is ready.');
}

main().catch(error => {
  console.error(`[caption-models] failed: ${error?.message || error}`);
  process.exit(1);
});
