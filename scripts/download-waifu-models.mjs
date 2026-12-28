#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureDataForgeModel } from './lib/model-bundle-files.mjs';
import { selectedModels } from './lib/model-bundle-policy.mjs';

const ROOT = process.cwd();
const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODELS_ROOT = path.join(ROOT, 'User', 'Models', 'WaifuTagger');
const MANIFEST_PATH = path.join(APP_ROOT, 'defaults', 'DataForge', 'model-manifest.json');
const HF_BASE = process.env.HF_BASE_URL || 'https://huggingface.co';

function loadModels() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const requestedId = process.argv[2] === '--only' ? process.argv[3] : '';
  if (process.argv.length > 2 && (!requestedId || process.argv.length !== 4)) {
    throw new Error('Usage: download-waifu-models.mjs [--only model-id]');
  }
  const models = selectedModels(manifest.models, 'WaifuTagger', requestedId);
  if (models.length === 0) throw new Error(`No WaifuTagger models were found in ${MANIFEST_PATH}`);
  return models;
}

async function main() {
  console.log(`[waifu-models] target: ${MODELS_ROOT}`);
  for (const model of loadModels()) {
    console.log(`\n[waifu-models] ${model.repository}@${model.revision}`);
    await ensureDataForgeModel(model, MODELS_ROOT, HF_BASE);
  }
  console.log('\n[waifu-models] all pinned models are ready.');
}

main().catch(error => {
  console.error(`\n[waifu-models] failed: ${error?.message || error}`);
  process.exit(1);
});
