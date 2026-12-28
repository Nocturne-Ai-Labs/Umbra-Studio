import type { BigIntStats } from 'node:fs';
import * as fs from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import { datasetImageExtension } from './DatasetCatalog';
import { datasetText, datasetWindow } from './DatasetImportRules';
import { FileCheck, sameEntry } from './FileWorker';
import { generationRules } from './GenerationRules';

export const enum IntakeCheck { Batch, Upload, Folder, Source }
export const enum CommitCheck { Reservation, Folder, BeforeLink, Published, Copy, Inventory }

const invalid = 'Invalid dataset import name.';
const errors = [
  '', 'Invalid dataset import request', 'sourcePaths, dataset, and concept required',
  'Select up to 1024 images per import.', 'Invalid dataset or concept path',
  'dataset, concept, and image file required', 'Invalid concept path', 'Concept not found',
  'Dropped image must be smaller than 256 MB', 'Invalid source path',
  'Source image is outside available Gallery folders',
];

export function intakeIssue(phase: IntakeCheck, flags: number, count = 0, size = 0) {
  const code = generationRules().datasetImportBatch(phase, count, flags, size);
  return code ? { error: errors[code], status: code === 7 ? 404 : 400 } : null;
}

export function intakeStatus(cancelled: boolean, overflow: boolean, validation: boolean) {
  return generationRules().datasetImportBatch(5, 0, +cancelled | (+overflow << 1) | (+validation << 2), 0);
}

export function intakeResult(imported: number, success: boolean) {
  const summary = generationRules().datasetImportBatch(4, imported, +success, 0);
  return { imported: summary & 65535, status: summary >>> 16 };
}

export function intakeSources(input: unknown) {
  const rows: Array<{ sourcePath: string; valid: boolean }> = [];
  if (!Array.isArray(input)) return rows;
  const api = generationRules();
  let overLimit = false;
  for (const raw of input) {
    const value = String(raw || '');
    if (overLimit) continue;
    let start = -1, end = 0, valid = true;
    for (let at = 0; at < value.length; at += datasetWindow) {
      const frame = datasetText(api, value.slice(at, at + datasetWindow));
      const bounds = api.datasetImportText(frame.byteOffset, frame.length, 0);
      if (bounds === 0) continue;
      if (start < 0) start = at + (bounds & 32767);
      end = at + ((bounds >>> 15) & 32767);
      if (bounds & 1073741824) valid = false;
    }
    if (start < 0) continue;
    rows.push({ sourcePath: value.slice(start, end), valid });
    overLimit = !!api.datasetImportBatch(IntakeCheck.Batch, rows.length, 7, 0);
  }
  return rows;
}

export function sidecarCandidates(source: string, extension: string) {
  const api = generationRules();
  const text = datasetText(api, source);
  const end = api.datasetImportText(text.byteOffset, text.length, 2);
  if (!end || !datasetImageExtension(extension)) throw new Error(invalid);
  const stem = source.slice(0, end - 1);
  return (index: number, caption: boolean) => {
    switch (api.datasetImportSidecar(index, +caption)) {
      case 1: return { source: source + '.txt', suffix: '.txt' };
      case 2: return { source: stem + '.txt', suffix: '.txt' };
      case 3: return { source: stem + '.json', suffix: '.json' };
      case 4: return { source: source + '.json', suffix: extension + '.json' };
      default: return null;
    }
  };
}

const conflicts = [
  '', 'Dataset concept no longer exists', 'Dataset import reservation disappeared.',
  'Dataset import reservation changed.', 'Dataset import temporary file changed.',
  'Destination changed during dataset import.', 'Source changed during dataset import. Retry the import.',
  'Dataset changed while choosing an import name. Retry the import.',
];

export function intakeCommit(phase: CommitCheck, flags: number, planned = 0, selected = 0) {
  const decision = generationRules().datasetImportCommit(phase, flags, planned, selected);
  if (decision < 0) throw new Error(conflicts[-decision]);
  return decision === 1;
}

function matchesFolder(stat: BigIntStats | null, expected: BigIntStats) {
  return !!stat?.isDirectory() && stat.birthtimeNs === expected.birthtimeNs && sameEntry(stat, expected, FileCheck.Published);
}

export async function currentConcept(path: string, expected: BigIntStats) {
  return matchesFolder(await fs.lstat(path, { bigint: true }).catch(() => null), expected);
}

// Match the native portable directory walk. Reject links at any depth and
// pin the original concept identity across validation, locking and writes.
async function checkDirectory(directory: string, expected?: BigIntStats) {
  const ancestors = [directory];
  for (let path = directory; dirname(path) !== path; path = dirname(path)) ancestors.push(dirname(path));
  const entries = await Promise.all(ancestors.map(path => fs.lstat(path, { bigint: true }).catch(() => null)));
  if (entries.some(entry => !entry?.isDirectory())) throw new Error('Invalid or redirected dataset folder.');
  if (expected) intakeCommit(CommitCheck.Folder, +matchesFolder(entries[0], expected));
  return entries[0]!;
}

const slots = 10000;
const capacity = 131072;
let pointer: number | undefined;

// Only the occupancy vector crosses event-loop turns, never a shared WASM
// view. Yield while scanning large inventories, including large collision runs.
export async function scanDatasetImportSlots(names: string[], bare: string, numbered: string, extension: string, start: number,
  held: string, published: string) {
  const api = generationRules();
  if (Math.max(bare.length, numbered.length, extension.length) > 65535
    || 3 + bare.length + numbered.length + extension.length > capacity) throw new Error(invalid);
  pointer ??= api.blood_alloc(2 * (capacity + slots), 16);
  const occupied = new Uint16Array(slots);
  let found = false;
  let index = 0, selected = -1;
  do {
    const frame = new Uint16Array(api.memory.buffer, pointer, capacity);
    const busy = new Uint16Array(api.memory.buffer, pointer + capacity * 2, slots);
    busy.set(occupied);
    let used = 3;
    const append = (value: string) => {
      for (let i = 0; i < value.length; i++) frame[used++] = value.charCodeAt(i);
    };
    frame[0] = bare.length;
    frame[1] = numbered.length;
    frame[2] = extension.length;
    append(bare);
    append(numbered);
    append(extension);
    const first = index;
    const stop = Math.min(names.length, index + 2048);
    for (; index < stop; index++) {
      const name = names[index];
      if (name === held) { found = true; continue; }
      if (name === published) continue;
      const folded = name.toLowerCase();
      if (folded.length > 65535) throw new Error(invalid);
      if (used + 1 + folded.length > capacity) {
        if (index === first) throw new Error(invalid);
        break;
      }
      frame[used++] = folded.length;
      append(folded);
    }
    selected = api.datasetImportSlot(frame.byteOffset, used, busy.byteOffset, slots, start);
    frame.fill(0, 0, used);
    if (selected === -1) throw new Error(invalid);
    if (index < names.length) {
      occupied.set(busy);
      await new Promise<void>(resolve => setImmediate(resolve));
    }
  } while (index < names.length);
  if (held) intakeCommit(CommitCheck.Reservation, +found | 2);
  if (selected < 0) throw new Error('Too many images with this name are already in the concept.');
  return selected;
}

export function datasetImportPlanner(
  directory: string, base: string, extension: string, expected?: BigIntStats,
  readNames: (path: string) => Promise<string[]> = fs.readdir,
) {
  const api = generationRules();
  const data = datasetText(api, base);
  if (!api.datasetImportText(data.byteOffset, data.length, 1) || !datasetImageExtension(extension)) throw new Error(invalid);
  if (!isAbsolute(directory) || directory.includes('\0')) throw new Error('Invalid or redirected dataset folder.');
  // Contextual Unicode case mappings differ for a final sigma before a
  // dotted extension versus the underscore of a numbered suggestion.
  const bare = (base + '.png').toLowerCase().slice(0, -4);
  const numbered = (base + '_').toLowerCase();
  const ext = extension.toLowerCase();
  const lock = (n: number) => '.import-' + (n ? numbered + n : bare) + '.lock';
  return async (start: number, held = '', published = '') => {
    if (!Number.isInteger(start) || start < 0 || start > slots) throw new Error(invalid);
    if (held && held !== lock(start)) intakeCommit(CommitCheck.Reservation, 1);
    for (let attempt = 0; ; attempt++) {
      const before = await checkDirectory(directory, expected);
      expected ??= before;
      const names = held || start ? await readNames(directory) : [];
      const counter = await scanDatasetImportSlots(names, bare, numbered, ext, start, held, published);
      if (held) {
        const after = await fs.lstat(directory, { bigint: true }).catch(() => null);
        const stable = before.mtimeNs === after?.mtimeNs && before.ctimeNs === after?.ctimeNs;
        const flags = +matchesFolder(after, before) | (+stable << 1);
        if (!intakeCommit(CommitCheck.Inventory, flags, attempt)) continue;
      }
      return { counter, filename: base + (counter ? '_' + counter : '') + extension, lock: lock(counter), directory: before };
    }
  };
}
