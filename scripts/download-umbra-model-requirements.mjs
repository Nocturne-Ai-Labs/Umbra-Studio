#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { planSupportModels } from './lib/support-models.mjs';
import { formatBytes, readValues } from './lib/model-bundle-files.mjs';
import { bundleRules, FamilySource, familySource, needConfirmation, menuFamilies } from './lib/model-bundle-policy.mjs';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNTIME_ROOT = (
  path.basename(APP_ROOT).toLowerCase() === 'app'
  && path.basename(path.dirname(APP_ROOT)).toLowerCase() === 'resources'
)
  ? path.dirname(path.dirname(APP_ROOT))
  : APP_ROOT;
const MANIFEST_PATH = path.join(APP_ROOT, 'defaults', 'UmbraUI', 'model-requirements-manifest.json');
const DOWNLOADER_PATH = path.join(APP_ROOT, 'scripts', 'download-umbra-ui-models.mjs');

const requestedFamilies = [...readValues('--family'), ...readValues('--profile')];
const installAllFamilies = process.argv.includes('--all');
const listOnly = process.argv.includes('--list');
const checkOnly = process.argv.includes('--check');
const testDownloads = process.argv.includes('--test-downloads');
const verifyTarget = process.argv.includes('--verify-target');
const assumeYes = process.argv.includes('--yes');
const comfyRootArgIndex = process.argv.indexOf('--comfy-root');
const comfyRoot = path.resolve(
  comfyRootArgIndex >= 0
    ? String(process.argv[comfyRootArgIndex + 1] || '').trim()
    : process.env.UMBRA_COMFYUI_ROOT || path.join(RUNTIME_ROOT, 'Tools', 'ComfyUI'),
);

function printFamilies(manifest, plan) {
  console.log('\nUmbra Studio model requirements');
  console.log('Choose model-family prerequisites and optional Canvas Control / Reference resources.');
  console.log('Generation weights are downloaded only for profiles that explicitly include them.\n');
  Object.entries(manifest.profiles).forEach(([id, profile], index) => {
    const { bytes } = plan.summary[index];
    const suffix = profile.noDownload ? 'no separate download' : formatBytes(bytes);
    console.log(`  ${index + 1}. ${profile.label} (${suffix})`);
    console.log(`     ${profile.description}`);
  });
  console.log('\n  A. Install every downloadable prerequisite and Canvas resource');
  console.log('  Q. Quit');
}

async function promptForFamilies(manifest) {
  printFamilies(manifest, planSupportModels(manifest, 'list'));
  const ids = Object.keys(manifest.profiles);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question('\nEnter one or more numbers (for example 1,4), A, or Q: ')).trim();
    return menuFamilies(answer, ids);
  } finally {
    rl.close();
  }
}

function runDownloader(families) {
  const args = [
    DOWNLOADER_PATH,
    '--manifest', path.relative(APP_ROOT, MANIFEST_PATH),
    '--profile', families.join(','),
    '--state-file', 'model-requirements.json',
  ];
  if (checkOnly) args.push('--check');
  if (testDownloads) args.push('--test-downloads');
  if (verifyTarget) args.push('--verify-target');
  args.push('--comfy-root', comfyRoot);

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: APP_ROOT, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`Prerequisite installer exited with code ${code ?? 'unknown'}.`)));
  });
}

async function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  bundleRules();
  if (listOnly) {
    printFamilies(manifest, planSupportModels(manifest, 'list'));
    console.log('\nUMBRA_VERIFY_OK|umbra-model-requirements-manifest');
    return;
  }

  const source = familySource(installAllFamilies, requestedFamilies.length);
  const families = source === FamilySource.All ? ['all']
    : source === FamilySource.Requested ? requestedFamilies : await promptForFamilies(manifest);
  if (families.length === 0) {
    console.log('No model requirements selected.');
    return;
  }

  const { skipped: noDownload, install: installFamilies, files, bytes: totalBytes } =
    planSupportModels(manifest, 'families', families);
  if (!noDownload.length && !installFamilies.length) {
    console.log('No model requirements selected.');
    return;
  }
  if (noDownload.length > 0) {
    console.log(`\n${noDownload.map(id => manifest.profiles[id].label).join(', ')} needs no separate prerequisite download.`);
  }
  if (installFamilies.length === 0) return;

  console.log(`\nSelected: ${installFamilies.map(id => manifest.profiles[id].label).join(', ')}`);
  console.log(`Prerequisites: ${files} file(s), ${formatBytes(totalBytes)} total`);
  console.log(`Destination: ${path.join(comfyRoot, 'models')} (the exact ComfyUI folder for each file)`);

  if (needConfirmation(checkOnly, testDownloads, verifyTarget, assumeYes, process.stdin.isTTY)) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      const answer = (await rl.question('Continue? [y/N]: ')).trim();
      if (!/^y(es)?$/i.test(answer)) {
        console.log('Cancelled.');
        return;
      }
    } finally {
      rl.close();
    }
  }

  await runDownloader(installFamilies);
  console.log('\nUmbra model requirements are ready.');
}

main().catch(error => {
  console.error(`\n[umbra-model-requirements] failed: ${error?.message || error}`);
  process.exit(1);
});
