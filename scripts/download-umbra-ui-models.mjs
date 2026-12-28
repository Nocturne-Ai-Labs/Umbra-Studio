#!/usr/bin/env node
import { bundleRules, bundlePlan, Plan, FileAction, installedAction } from './lib/model-bundle-policy.mjs';
import {
  formatBytes, readValues, DownloadCancelledError, downloadFile, verifyFile, writeReceipt,
} from './lib/model-bundle-files.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { planSupportModels } from './lib/support-models.mjs';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HF_BASE = String(process.env.HF_BASE_URL || 'https://huggingface.co').replace(/\/$/, '');

function readHuggingFaceToken() {
  const environmentToken = String(process.env.HF_TOKEN || process.env.HUGGING_FACE_HUB_TOKEN || '').trim();
  if (environmentToken) return environmentToken;
  const home = String(process.env.USERPROFILE || process.env.HOME || '').trim();
  const candidates = [
    process.env.HF_HOME ? path.join(process.env.HF_HOME, 'token') : '',
    home ? path.join(home, '.cache', 'huggingface', 'token') : '',
    home ? path.join(home, '.huggingface', 'token') : '',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const token = fs.readFileSync(candidate, 'utf8').trim();
      if (token) return token;
    } catch {
      // A public-model install does not require a local Hugging Face login.
    }
  }
  return '';
}

let hfToken;
const HF_ORIGIN = new URL(HF_BASE).origin;

function downloadHeaders(url, extra = {}) {
  const headers = { 'User-Agent': 'UmbraStudio-ModelBundler/2.0', ...extra };
  if (new URL(url).origin === HF_ORIGIN) {
    hfToken ??= readHuggingFaceToken();
    if (hfToken) headers.Authorization = `Bearer ${hfToken}`;
  }
  return headers;
}

function readArg(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? String(process.argv[index + 1] || '').trim() : '';
}

const manifestArgument = readArg('--manifest');
const MANIFEST_PATH = manifestArgument
  ? path.resolve(APP_ROOT, manifestArgument)
  : path.join(APP_ROOT, 'defaults', 'UmbraUI', 'model-manifest.json');
const requestedProfiles = readValues('--profile');
const requestedProfile = requestedProfiles.length > 0 ? requestedProfiles.join(',') : 'core';
const stateFileName = readArg('--state-file') || 'support-models.json';
const checkOnly = process.argv.includes('--check');
const testDownloads = process.argv.includes('--test-downloads');
const verifyTarget = process.argv.includes('--verify-target');
const manifestOnly = process.argv.includes('--manifest-only');
const listOnly = process.argv.includes('--list');
const jsonProgress = process.argv.includes('--json-progress');
function reportProgress(event) {
  if (jsonProgress) console.log(`UMBRA_MODEL_PROGRESS|${JSON.stringify(event)}`);
}
const comfyRoot = path.resolve(
  readArg('--comfy-root')
  || process.env.UMBRA_COMFYUI_ROOT
  || path.join(process.cwd(), 'Tools', 'ComfyUI'),
);
const modelsRoot = path.join(comfyRoot, 'models');
let cancellationRequested = false;
let activeDownloadController = null;
let cancelInputListener = null;
let cancelInputWasRaw = false;

const cancelled = () => cancellationRequested;

function requestCancellation() {
  cancellationRequested = true;
  process.stderr.write(checkOnly ? '\n[umbra-ui-models] Cancelling verification; installed files are preserved...\n' : '\n[umbra-ui-models] Cancelling and removing the incomplete download...\n');
  activeDownloadController?.abort();
}

process.once('SIGINT', requestCancellation);
process.once('SIGTERM', requestCancellation);

function beginCancellationInput() {
  if (!process.stdin.isTTY && !process.argv.includes('--cancel-stdin') && process.env.UMBRA_TEST_CANCEL_INPUT !== '1') return;
  cancelInputWasRaw = Boolean(process.stdin.isRaw);
  process.stdin.setRawMode?.(true);
  process.stdin.resume();
  cancelInputListener = (chunk) => {
    const bytes = Buffer.from(chunk);
    if (bytes.includes(3) || bytes.includes(0x71) || bytes.includes(0x51)) requestCancellation();
  };
  process.stdin.on('data', cancelInputListener);
  console.log('[umbra-ui-models] Press Q or Ctrl+C to cancel and discard the incomplete download.');
}

function endCancellationInput() {
  if (!cancelInputListener) return;
  process.stdin.off('data', cancelInputListener);
  cancelInputListener = null;
  process.stdin.setRawMode?.(cancelInputWasRaw);
  process.stdin.pause();
}

function loadManifest() {
  return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
}

function downloadUrl(model, file) {
  if (file.url) return file.url;
  const sourcePath = file.sourcePath
    .split('/')
    .map(encodeURIComponent)
    .join('/');
  return `${HF_BASE}/${model.repository}/resolve/${model.revision}/${sourcePath}`;
}

function downloadHttpError(response, url) {
  const target = new URL(url);
  if (target.origin === HF_ORIGIN && (response.status === 401 || response.status === 403)) {
    const repository = target.pathname.split('/').filter(Boolean).slice(0, 2).join('/');
    const tokenHint = hfToken
      ? 'The configured Hugging Face token was sent, but it does not have access.'
      : 'No Hugging Face token was found.';
    return new Error(
      `HTTP ${response.status} for ${url}\n`
      + `      ${tokenHint} Accept the model terms at https://huggingface.co/${repository}, then use a Read token with gated-repository access.`,
    );
  }
  return new Error(`HTTP ${response.status} for ${url}`);
}

async function testDownload(url, expected) {
  const response = await fetch(url, {
    headers: downloadHeaders(url, { Range: 'bytes=0-0' }),
    redirect: 'follow',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw downloadHttpError(response, url);
  }

  const reader = response.body.getReader();
  try {
    const first = await reader.read();
    if (first.done || !first.value?.byteLength) {
      throw new Error(`The download returned no data for ${expected.destination}`);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  console.log(`  accessible ${expected.destination} (HTTP ${response.status})`);
}

function printManifest(manifest, plan) {
  console.log(`[umbra-ui-models] manifest: ${MANIFEST_PATH}`);
  Object.entries(manifest.profiles).forEach(([id, profile], index) => {
    const { groups, bytes } = plan.summary[index];
    console.log(`  ${id}: ${groups} model groups, ${formatBytes(bytes)} - ${profile.label}`);
  });
  if (plan.manual.length > 0) console.log(`  manual: ${plan.manual.join(', ')}`);
}

async function main() {
  const manifest = loadManifest();
  bundleRules();
  const plan = planSupportModels(manifest, manifestOnly || listOnly ? 'list' : 'models', requestedProfiles, stateFileName);
  printManifest(manifest, plan);
  if (manifestOnly || listOnly) {
    console.log('UMBRA_VERIFY_OK|umbra-ui-model-manifest');
    return;
  }

  const { automatic: models, required: manualModels } = plan;
  const missingManual = [];
  for (const model of manualModels) {
    console.log(`\n[umbra-ui-models] Manual installation: ${model.purpose}\n${model.reference}`);
    for (const file of model.files) {
      const destination = file.destination;
      const target = path.join(modelsRoot, ...destination.split('/'));
      const info = fs.existsSync(target) ? fs.statSync(target) : null;
      if (!info?.isFile() || info.size !== file.bytes) missingManual.push(target);
    }
  }
  const action = bundlePlan(models.length, manualModels.length, missingManual.length,
    verifyTarget, testDownloads, fs.existsSync(comfyRoot));
  if (action === Plan.Licensed) {
    throw new Error(`Install the licensed model files manually, then verify again. Required files: ${missingManual.join(', ')}. See the official links above.`);
  }
  if (action === Plan.NeedRoot) throw new Error(`ComfyUI is not installed at ${comfyRoot}`);
  if (action === Plan.Manual) {
    console.log(verifyTarget ? `UMBRA_VERIFY_OK|umbra-ui-model-target|${modelsRoot}`
      : 'Manual model files are present with the expected sizes. Upstream SHA-256 verification is unavailable; no download was performed.\nUMBRA_VERIFY_OK|umbra-ui-models');
    return;
  }
  if (action === Plan.Empty) throw new Error(`No automatic models belong to profile ${requestedProfile}`);
  if (action === Plan.Target) {
    console.log(`[umbra-ui-models] target: ${modelsRoot}`);
    console.log(`UMBRA_VERIFY_OK|umbra-ui-model-target|${modelsRoot}`);
    return;
  }
  if (action === Plan.Probe) {
    console.log(`[umbra-ui-models] testing download sources for profile: ${requestedProfile}`);
    for (const model of models) {
      console.log(`\n[umbra-ui-models] ${model.id}`);
      for (const expected of model.files) {
        await testDownload(downloadUrl(model, expected), expected);
      }
    }
    console.log('\nUMBRA_VERIFY_OK|umbra-ui-model-downloads');
    return;
  }
  if (action !== Plan.Install) throw new Error('Invalid support model plan.');
  fs.mkdirSync(modelsRoot, { recursive: true });
  console.log(`[umbra-ui-models] profile: ${requestedProfile}`);
  console.log(`[umbra-ui-models] target: ${modelsRoot}`);
  beginCancellationInput();

  const missing = [];
  const installed = [];
  const totalFiles = plan.files;
  for (const model of models) {
    console.log(`\n[umbra-ui-models] ${model.id}`);
    for (const expected of model.files) {
      const destination = expected.destination;
      const outputPath = path.join(modelsRoot, ...destination.split('/'));
      const checking = bytes => reportProgress({ stage: 'checking', file: destination, completedFiles: installed.length, totalFiles, bytes, totalBytes: expected.bytes });
      checking(0);
      const verified = await verifyFile(outputPath, expected, { progress: checking, cancelled, checkOnly });
      const next = installedAction(verified, checkOnly, cancellationRequested);
      if (next === FileAction.Cancelled) throw new DownloadCancelledError(checkOnly);
      if (next === FileAction.Missing) {
        console.log(`  missing or invalid ${destination}`);
        missing.push(destination);
        continue;
      }
      if (next === FileAction.Transfer) {
        fs.mkdirSync(path.dirname(outputPath), { recursive: true });
        console.log(`  download ${destination}`);
        const url = downloadUrl(model, expected);
        await downloadFile(url, outputPath, expected, {
          headers: downloadHeaders(url), httpError: downloadHttpError, cancelled, jsonProgress,
          onController: controller => { activeDownloadController = controller; }, progress: reportProgress,
        });
      } else if (next !== FileAction.Verified) throw new Error('Invalid support file action.');
      console.log(`  verified ${destination} (${formatBytes(expected.bytes)})`);
      installed.push({ modelId: model.id, destination, sha256: expected.sha256 });
      reportProgress({ stage: 'verified', file: destination, completedFiles: installed.length, totalFiles, bytes: expected.bytes, totalBytes: expected.bytes });
    }
  }

  if (missing.length > 0) throw new Error(`Missing ${missing.length} support model file(s): ${missing.join(', ')}`);
  const stateDir = path.join(modelsRoot, '.umbra');
  fs.mkdirSync(stateDir, { recursive: true });
  writeReceipt(path.join(stateDir, stateFileName), {
    schemaVersion: 1,
    manifestSchemaVersion: manifest.schemaVersion,
    profile: requestedProfile,
    verifiedAt: new Date().toISOString(),
    installed,
  });
  console.log(`\n[umbra-ui-models] ${requestedProfile} support models are ready.`);
  console.log('UMBRA_VERIFY_OK|umbra-ui-models');
}

main().catch(error => {
  if (error instanceof DownloadCancelledError) {
    console.error(`\n[umbra-ui-models] ${error.message}`);
    process.exitCode = 130;
    return;
  }
  console.error(`\n[umbra-ui-models] failed: ${error?.message || error}`);
  process.exitCode = 1;
}).finally(endCancellationInput);
