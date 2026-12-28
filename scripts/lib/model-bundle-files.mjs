import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  bundleRules, installedAction, FileAction, partialAllowed, transferResponse, ResponseAction,
} from './model-bundle-policy.mjs';

export function readValues(name, argv = process.argv) {
  const values = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== name) continue;
    const value = String(argv[i + 1] || '').trim();
    if (value) values.push(...value.split(',').map(entry => entry.trim()).filter(Boolean));
  }
  return values;
}

export function formatBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)}KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)}MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)}GB`;
}

export class DownloadCancelledError extends Error {
  constructor(checkOnly = false) {
    super(checkOnly ? 'Verification cancelled. Installed files were preserved.' : 'Download cancelled. The incomplete file was removed.');
    this.name = 'DownloadCancelledError';
  }
}

export async function verifyFile(filePath, expected, { progress, cancelled, checkOnly } = {}) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size !== expected.bytes) return false;
  const rules = bundleRules();
  const hash = crypto.createHash('sha256');
  let bytes = 0, last = 0;
  for await (const chunk of fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 })) {
    const now = Date.now();
    bytes += chunk.length;
    const action = rules.modelBundleProgress(1, +!!cancelled?.(), bytes, expected.bytes, now - last);
    if (action === 3) throw new DownloadCancelledError(checkOnly);
    if (action === 2) return false;
    hash.update(chunk);
    if (action === 1) { progress?.(bytes); last = now; }
  }
  return bytes === expected.bytes && hash.digest('hex') === expected.sha256.toLowerCase();
}

function partialInfo(file) {
  let info;
  try { info = fs.lstatSync(file, { bigint: true }); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (!info.isFile() || info.nlink !== 1n) throw new Error('Expected a private model download checkpoint.');
  return info;
}

function unchanged(before, current) {
  return !!before && !!current && ['dev', 'ino', 'size', 'mtimeNs'].every(key => before[key] === current[key]);
}

async function network(operation, controller) {
  let timer;
  const deadline = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error('Model download stalled for two minutes. Retry when the connection is available.');
      controller.abort(error);
      reject(error);
    }, 120_000);
  });
  try { return await Promise.race([operation(), deadline]); }
  finally { clearTimeout(timer); }
}

// The host alone handles streams, credentials, hashes and filesystem I/O.
// Keep deadlines off disk writes. A caption checkpoint is claimed only
// after a valid Content-Range. A full response starts again at byte zero.
export async function downloadFile(url, outputPath, expected, options = {}) {
  const { caption = false, request = globalThis.fetch, cancelled, onController, progress,
    jsonProgress, httpError, headers = { 'User-Agent': 'UmbraStudio-ModelBundler/2.0' } } = options;
  if (cancelled?.()) throw new DownloadCancelledError();
  const rules = bundleRules();
  const label = expected.destination || expected.path;
  const partial = caption ? outputPath + '.part' : `${outputPath}.${crypto.randomUUID()}.part`;
  const before = caption ? partialInfo(partial) : null;
  const size = Number(before?.size || 0);
  const offset = partialAllowed(caption, size, expected.bytes) ? size : 0;
  const controller = new AbortController();
  let reader, output, opened;
  onController?.(controller);
  try {
    const response = await network(() => request(url, {
      headers: offset ? { ...headers, Range: `bytes=${offset}-` } : headers,
      redirect: 'follow', signal: controller.signal,
    }), controller);
    const action = transferResponse(response, offset, expected.bytes);
    if (action === ResponseAction.HttpError || action === ResponseAction.InvalidRange) {
      await response.body?.cancel().catch(() => {});
      if (action === ResponseAction.InvalidRange) throw new Error(`Unexpected download range for ${label}`);
      throw httpError ? httpError(response, url) : new Error(`HTTP ${response.status} for ${url}`);
    }
    reader = response.body.getReader();
    let downloaded = 0, last = 0;
    // Keep caption checkpoints discoverable across abrupt process exit.
    // Opening an existing checkpoint never truncates it before checking
    // that the handle still refers to the original private file.
    output = await fs.promises.open(partial, before ? 'r+' : 'wx');
    const info = await output.stat({ bigint: true });
    if (!info.isFile() || info.nlink !== 1n || (before && !unchanged(before, info))) {
      throw new Error(`Download checkpoint changed for ${label}`);
    }
    opened = info;
    if (action === ResponseAction.Resume) downloaded = offset;
    else if (before) await output.truncate(0);
    for (;;) {
      if (cancelled?.()) throw new DownloadCancelledError();
      const chunk = await network(() => reader.read(), controller);
      if (chunk.done) break;
      const now = Date.now();
      const total = downloaded + chunk.value.length;
      const next = rules.modelBundleProgress(0, +!!cancelled?.(), total, expected.bytes, now - last);
      if (next === 3) throw new DownloadCancelledError();
      if (next === 2) throw new Error(`Download exceeds the expected size for ${label}`);
      let written = 0;
      while (written < chunk.value.length) {
        const { bytesWritten } = await output.write(chunk.value, written, chunk.value.length - written, downloaded + written);
        if (!bytesWritten) throw new Error(`Could not write ${label}`);
        written += bytesWritten;
      }
      downloaded = total;
      if (next === 1) {
        last = now;
        progress?.({ stage: 'downloading', file: label, bytes: downloaded, totalBytes: expected.bytes });
        if (!jsonProgress) process.stdout.write(`\r      ${formatBytes(downloaded)} ${((downloaded / expected.bytes) * 100).toFixed(1)}%`);
      }
    }
    await output.sync();
    const written = await output.stat({ bigint: true });
    await output.close();
    output = undefined;
    process.stdout.write('\n');
    if (cancelled?.()) throw new DownloadCancelledError();
    progress?.({ stage: 'verifying', file: label, bytes: expected.bytes, totalBytes: expected.bytes });
    const verified = await verifyFile(partial, expected, { cancelled });
    const decision = rules.modelBundleFile(2, +verified, 0, +!!cancelled?.(), +caption, downloaded, expected.bytes);
    if (decision === FileAction.Cancelled) throw new DownloadCancelledError();
    if (decision !== FileAction.Verified) throw new Error(`Integrity check failed for ${label}`);
    // Never remove an existing installation in anticipation of a transfer.
    if (!unchanged(written, partialInfo(partial))) throw new Error(`Download changed during verification: ${label}`);
    fs.renameSync(partial, outputPath);
    opened = undefined;
  } catch (error) {
    controller.abort(error);
    if (cancelled?.()) throw new DownloadCancelledError();
    throw error;
  } finally {
    try {
      try { await output?.close(); }
      finally {
        try {
          await reader?.cancel().catch(() => {});
          reader?.releaseLock();
        } finally {
          if (opened) {
            const file = partialInfo(partial);
            if (file && file.dev === opened.dev && file.ino === opened.ino
              && !partialAllowed(caption, Number(file.size), expected.bytes)) fs.rmSync(partial, { force: true });
          }
        }
      }
    } finally { onController?.(null); }
  }
}

export function writeReceipt(file, record) {
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  const fd = fs.openSync(temporary, 'wx');
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(record, null, 2) + '\n');
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(temporary, file);
  } finally { try { fs.unlinkSync(temporary); } catch { /* Already published. */ } }
}

function modelSegment(value) {
  if (typeof value !== 'string' || !value || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value) || /[\\/:*?"<>|\x00-\x1f]|[. ]$/.test(value)) {
    throw new Error('Unsafe Data Forge model path.');
  }
  return value;
}

/** @param {{ caption?: boolean, request?: (url: string, init: object) => Promise<Response> }} [options] */
export async function ensureDataForgeModel(model, root, base, options = {}) {
  const { caption = false, request } = options;
  const folder = path.join(root, modelSegment(model.folder));
  const targets = new Set(['umbra-model.json']);
  if (!Array.isArray(model.files) || !model.files.length) throw new Error('Empty Data Forge model manifest.');
  for (const expected of model.files) {
    const name = modelSegment(expected.path).toLowerCase();
    if (targets.has(name) || !Number.isSafeInteger(expected.bytes) || expected.bytes <= 0
      || typeof expected.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(expected.sha256)) {
      throw new Error(`Invalid pinned model file: ${expected.path}`);
    }
    if (caption && (targets.has(name + '.part') || (name.endsWith('.part') && targets.has(name.slice(0, -5))))) {
      throw new Error(`Conflicting model checkpoint: ${expected.path}`);
    }
    targets.add(name);
  }
  fs.mkdirSync(folder, { recursive: true });
  for (const expected of model.files) {
    const destination = path.join(folder, expected.path);
    const action = installedAction(await verifyFile(destination, expected));
    if (action === FileAction.Transfer) {
      const url = `${base}/${model.repository}/resolve/${model.revision}/${expected.path}`;
      console.log(`  download ${expected.path}`);
      await downloadFile(url, destination, expected, { caption, request });
    } else if (action !== FileAction.Verified) throw new Error('Invalid Data Forge file action.');
    console.log(`  verified ${expected.path} (${formatBytes(expected.bytes)})`);
  }
  const { repository, revision, purpose, license } = model;
  writeReceipt(path.join(folder, 'umbra-model.json'), caption
    ? { repository, revision, purpose, license } : { repository, revision, license, purpose });
}
