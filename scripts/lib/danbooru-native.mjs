import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { projectCollection } from './danbooru-collection-progress.mjs';
import { bloodRoot, closeBloodLane, runBlood } from '../../backend/native/BloodSession.ts';
import { decodeBlood } from '../../backend/native/CoreError.ts';

const action = 'character-profiles';
const lane = 'collection';

// Production is asynchronous and reuses a single bounded worker pipe.
// The standalone library's existing synchronous exports accept whole samples
// and tables. Only those compatibility entry points use one-shot requests.
export const collectionBatch = request => runBlood(action, request, { lane });
const storage = 'character-collection';
export const collectionStorage = (request, lane = 'state') => runBlood(storage, request, { lane });
export const closeCollection = async () => {
  await Promise.all([closeBloodLane(action, lane),
    ...['state', 'samples', 'corpus'].map(name => closeBloodLane(storage, name))]);
};

export const collectionSync = request => invokeSync(action, request);
export const collectionStorageSync = request => invokeSync(storage, request);
function invokeSync(action, request) {
  const exe = join(bloodRoot, 'native', 'bin', process.platform === 'win32' ? 'umbra-core.exe' : 'umbra-core');
  const input = JSON.stringify(request);
  const maxBuffer = 64 * 1024 * 1024;
  if (Buffer.byteLength(input) > maxBuffer) throw new Error('Character collection batch exceeds 64 MiB.');
  const child = spawnSync(exe, [action], { input, encoding: 'utf8', maxBuffer, timeout: 30000, windowsHide: true });
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error('Character collection worker exited before returning a result.');
  return decodeBlood(child.stdout);
}

// Collation is supplied by the same ICU as the CLI. Ranking on the core uses
// compact numeric ordinals and keeps equivalent labels stable.
export function collation(values, locale) {
  const compare = new Intl.Collator(locale).compare;
  const keys = [...new Set(values)].sort(compare);
  const indices = new Map();
  let rank = 0;
  for (let i = 0; i < keys.length; i++) {
    if (i === 0 || compare(keys[i - 1], keys[i])) rank++;
    indices.set(keys[i], rank);
  }
  return indices;
}

export function* chunks(rows, maxRows = 2048) {
  for (let i = 0; i < rows.length; i += maxRows) yield rows.slice(i, i + maxRows);
}

export async function collectRows(rows, seen, pending, batchSize, mode = 'discover') {
  if (typeof mode !== 'string') throw new Error('Invalid character collection batch.');
  return projectCollection(rows, seen, { pending, batchSize, publish: mode === 'publish' });
}

export async function publicationRows(rows) {
  return projectCollection(rows, null, { publish: true, records: true });
}

// Combine same-turn completions and cache requests into bounded groups.
// Each caller observes its own result or the same transaction failure.
export function createCollectionQueue(submit, maxSize = 64) {
  let pending = [];
  async function flush() {
    const current = pending;
    pending = [];
    for (const batch of chunks(current, maxSize)) {
      try {
        const replies = await submit(batch.map(entry => entry.request));
        if (replies != null && replies.length !== batch.length) throw new Error('Invalid collection batch reply.');
        for (const [i, entry] of batch.entries()) entry.resolve(replies?.[i]);
      } catch (error) {
        for (const entry of batch) entry.reject(error);
      }
    }
  }
  return request => new Promise((resolve, reject) => {
    pending.push({ request, resolve, reject });
    if (pending.length === 1) setImmediate(flush);
  });
}
