import { basename } from 'node:path';
import type { BigIntStats } from 'node:fs';
import { generationRules } from './GenerationRules';

const errors = [
  '', 'At least two files are required for a zip download', 'Too many files selected for one zip download',
  'Select at least one image to download', 'Too many images selected for one zip download',
  'No files provided', 'Select between 1 and 1000 files.',
  'Select at least two files to download a zip', 'No supported images were selected',
];

const archivePhases = { queued: 0, scanning: 1, packing: 2, saving: 3, completed: 4, failed: 5 } as const;
let queueAddress: number | undefined, queueCapacity = 0;

// The service owns object identity and serial scheduling. Supply exact
// folder equality in insertion order without copying paths into the module.
// Admission and bookkeeping are synchronous with no intervening callbacks.
export function admitGalleryArchive<T extends { folder: string; phase: keyof typeof archivePhases }>(
  jobs: Map<string, T>, folder: string,
): T | undefined {
  const api = generationRules();
  if (queueAddress === undefined || jobs.size > queueCapacity) {
    const capacity = Math.max(128, queueCapacity * 2, jobs.size);
    const address = api.blood_alloc(capacity, 8);
    if (!address) throw new Error('Unable to reserve archive queue memory');
    queueAddress = address;
    queueCapacity = capacity;
  }
  const slots = new Uint8Array(api.memory.buffer, queueAddress, jobs.size);
  let i = 0;
  for (const job of jobs.values()) slots[i++] = archivePhases[job.phase] | (+(job.folder === folder) << 3);
  const action = api.galleryArchiveQueue(slots.byteOffset, slots.length);
  if (!action) return;
  i = 0;
  if (action > 0) {
    for (const job of jobs.values()) if (++i === action) return job;
    throw new Error('Archive queue changed during admission');
  }
  if (action !== -1 && action !== -2) throw new Error('Invalid archive queue decision');
  for (const id of jobs.keys()) if (slots[i++]) jobs.delete(id);
  if (action === -1) throw new Error('Archive queue is full');
}

export function galleryArchiveSelection(kind: 'originals' | 'jpeg' | 'export', count: number, filtered = false, invalid = false) {
  const code = generationRules().galleryArchiveAdmission(kind === 'originals' ? 0 : kind === 'jpeg' ? 1 : 2,
    count, +filtered | (+invalid << 1));
  return { error: errors[code], width: code };
}

const maxLeaf = 65535, header = 5, frameUnits = maxLeaf + header;
const tooLong = 'Archive entry filename is too long.';
let textAddress: number | undefined, rowsAddress: number | undefined;
function textFrame(api: ReturnType<typeof generationRules>) {
  textAddress ??= api.blood_alloc(2 * frameUnits, 16);
  if (!textAddress) throw new Error('Unable to allocate archive memory');
  return new Uint16Array(api.memory.buffer, textAddress, frameUnits);
}

export function galleryArchiveMember(ext: string, jpeg: boolean, resolved: boolean, allowed: boolean, file: boolean, media: boolean) {
  const api = generationRules();
  const value = ext.slice(0, 8).toLowerCase();
  const view = textFrame(api);
  for (let i = 0; i < value.length; i++) view[i] = value.charCodeAt(i);
  return api.galleryArchiveMember(view.byteOffset, value.length, +jpeg,
    +resolved | (+allowed << 1) | (+file << 2) | (+media << 3));
}

function intern(keys: Map<string, number>, value: string) {
  const existing = keys.get(value);
  if (existing !== undefined) return existing;
  const id = keys.size;
  keys.set(value, id);
  return id;
}

// Host-specific drive names and contextual Unicode folds are supplied by
// the runtime. Blood owns replacement, extension boundaries, recognition
// of literal suffixes and the entire ordered collision table.
export function galleryArchiveNames(names: readonly string[]) {
  const count = names.length;
  if (count > 1000) throw new Error(errors[6]);
  const api = generationRules();
  const literals = new Map<string, number>(), series = new Map<string, number>();
  const leaves = names.map(name => basename(name.replace(/\\/g, '/')));
  rowsAddress ??= api.blood_alloc((8000 + 4096) * 4, 16);
  if (!rowsAddress) throw new Error('Unable to allocate archive memory');
  const frame = textFrame(api);
  const words = new Uint32Array(api.memory.buffer, rowsAddress, 8 * count + 4096);
  const parts: { base: string; extension: string; safe: string }[] = [];
  // Cap scratch space at one maximum-size leaf even for 1000 long names.
  // Preserve reservation order across frames in a single collision table.
  for (let i = 0; i < count;) {
    let end = i, used = 0;
    while (end < count) {
      const leaf = leaves[end];
      if (leaf.length > maxLeaf) throw new Error(tooLong);
      if (used + header + leaf.length > frame.length) break;
      frame[used] = leaf.length;
      used += header;
      for (let j = 0; j < leaf.length; j++) frame[used++] = leaf.charCodeAt(j);
      end++;
    }
    if (api.galleryArchiveLeaf(frame.byteOffset, used, end - i) !== end - i) {
      throw new Error('Archive name preparation failed.');
    }
    for (let at = 0; i < end; at += header + frame[at], i++) {
      const width = frame[at + 1], index = frame[at + 3];
      const safe = width ? Buffer.from(frame.buffer, frame.byteOffset + 2 * (at + header), 2 * width).toString('utf16le') : 'umbra-media';
      const split = width ? frame[at + 2] : safe.length;
      const base = safe.slice(0, split), extension = safe.slice(split);
      const suffix = '\0' + extension.toLowerCase();
      const row = 5 * i;
      words[row] = intern(literals, safe.toLowerCase());
      words[row + 1] = intern(series, base.toLowerCase() + suffix);
      words[row + 2] = index ? intern(series, base.slice(0, frame[at + 4]).toLowerCase() + suffix) : 0;
      words[row + 3] = index;
      words[row + 4] = Buffer.byteLength(safe);
      parts.push({ base, extension, safe });
    }
  }
  const result = api.galleryArchiveReserve(words.byteOffset, words.length, count);
  if (result === -1) throw new Error(tooLong);
  if (result !== count) throw new Error('Archive name reservation failed.');
  return parts.map(({ base, extension, safe }, i) => {
    const ordinal = words[5 * i];
    return ordinal ? base + ' (' + ordinal + ')' + extension : safe;
  });
}

export function galleryArchiveRemaining(elapsed: number) {
  return generationRules().galleryArchiveLifetime(0, elapsed, 0, 0);
}

export function galleryArchiveRetry(error: NodeJS.ErrnoException, attempts: number) {
  const code = error.code || '';
  return generationRules().galleryArchiveLifetime(1, 0, attempts,
    +(code === 'ENOENT') | (+['EBUSY', 'EPERM', 'EACCES'].includes(code) << 1));
}

export function galleryArchiveOwner(expected: BigIntStats, actual: BigIntStats, sealed = true) {
  const inode = expected.ino === actual.ino && expected.dev === actual.dev;
  const stamp = expected.size === actual.size && expected.ctimeNs === actual.ctimeNs && expected.mtimeNs === actual.mtimeNs;
  return !!generationRules().galleryArchiveLifetime(2, 0, 0,
    +actual.isFile() | (+inode << 1) | (+sealed << 2) | (+stamp << 3));
}
