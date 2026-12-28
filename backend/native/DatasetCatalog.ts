import type { Dirent } from 'node:fs';
import { datasetText } from './DatasetImportRules';
import { timeOrder } from './TimeOrder';
import { generationRules } from './GenerationRules';

// All views are consumed synchronously and reacquired after any allocation.
const folderModes = { nested: 0, flat: 1, route: 2 } as const;
let repeatPointer: number | undefined;
export function datasetFolder(folder: string, mode: keyof typeof folderModes) {
  const rules = generationRules();
  repeatPointer ??= rules.blood_alloc(8, 16);
  const text = datasetText(rules, folder);
  const result = rules.datasetFolder(text.byteOffset, text.length, folderModes[mode], repeatPointer, 1);
  if (!result && mode !== 'flat') return null;
  return {
    name: folder.slice(result & 65535),
    repeats: new Float64Array(rules.memory.buffer, repeatPointer, 1)[0],
    isReg: !!(result & 65536),
  };
}

const fileBatch = 2048;
let filesPointer: number | undefined;
export function datasetImages(entries: Dirent[], summary: boolean) {
  const rules = generationRules();
  filesPointer ??= rules.blood_alloc(fileBatch * 5 * 2, 16);
  const suffixes = new Uint16Array(rules.memory.buffer, filesPointer, fileBatch * 5);
  const images: Array<{ filename: string }> = [];
  let imageCount = 0;
  for (let offset = 0; offset < entries.length; offset += fileBatch) {
    const size = Math.min(fileBatch, entries.length - offset);
    for (let i = 0; i < size; i++) {
      const entry = entries[offset + i];
      const name = entry.isFile() ? entry.name : '';
      // Out-of-range charCodeAt values become zeroes in the typed array.
      for (let j = 0; j < 5; j++) suffixes[i * 5 + j] = name.charCodeAt(name.length - 5 + j);
    }
    const count = rules.datasetFiles(filesPointer, size * 5);
    imageCount += count;
    if (!summary) {
      for (let i = 0; i < count; i++) images.push({ filename: entries[offset + suffixes[i]].name });
    }
  }
  return { imageCount, ...(summary ? {} : { images }) };
}

export function datasetLayout(images: number, nested: number) {
  return generationRules().datasetLayout(images, nested);
}

export function newestFirst<T extends { modifiedMs: number }>(rows: T[]): T[] {
  return timeOrder(rows, 'modifiedMs').ordered;
}

export function datasetImageExtension(extension: string, source?: { isFile(): boolean; size: bigint }, detected?: number) {
  const rules = generationRules();
  const text = datasetText(rules, extension.slice(0, 6));
  return rules.datasetSource(text.byteOffset, text.length, detected !== undefined ? 2 : source ? 1 : 0,
    +!!source?.isFile(), Number(source?.size), detected ?? 0);
}
