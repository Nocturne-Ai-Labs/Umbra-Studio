import { basename } from 'node:path';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { generationRules } from './GenerationRules';
import { parseStoredJson } from './UploadJson';

type Metadata = Record<string, unknown>;
type Format = 'gguf' | 'safetensors';
const windowSize = 32768;
let fieldPtr: number | undefined;
let tagPtr: number | undefined;
let fields: string[][] | undefined;

function schema() {
  const api = generationRules();
  fieldPtr ??= api.blood_alloc(1024, 16);
  if (!fields) {
    const size = api.inspectionSchema(fieldPtr, 1024);
    if (size <= 0 || size > 1024) throw new Error('Missing model inspection fields');
    const spec = Buffer.from(api.memory.buffer, fieldPtr, size).toString('ascii').trimEnd();
    fields = spec.split('\n').map(line => line.split('|'));
    if (fields.length !== 15 || fields.some(row => row.length < 2 || row.length > 6)) throw new Error('Invalid inspection schema');
  }
  return { pointer: fieldPtr, fields };
}

function scalar(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value !== 'object') return String(value);
  try { return JSON.stringify(value); }
  catch { return String(value); }
}

function inspectFields(metadata: Metadata, format: Format) {
  const { pointer, fields } = schema();
  const api = generationRules();
  const rows = new Uint32Array(api.memory.buffer, pointer, fields.length - 1);
  const candidates: string[][] = [];
  for (let i = 0; i < rows.length; ++i) {
    const row = fields[i];
    const values = [''];
    let mask = 0;
    for (let j = 1; j < row.length; ++j) {
      const text = scalar(metadata[row[j]]);
      values.push(text);
      if (text) mask |= (text === '{}' ? 17 : 1) << (j - 1);
    }
    rows[i] = mask;
    candidates.push(values);
  }
  if (!api.inspectionFields(pointer, rows.length)) throw new Error('Invalid model inspection fields');
  const groups: Record<string, string>[] = [{ format }, {}, {}];
  const sections = [['format: ' + format], [] as string[], [] as string[]];
  for (let i = 0; i < rows.length; ++i) {
    const key = fields[i][0];
    const slot = rows[i];
    const group = ((slot >> 4) & 15) - 1;
    const value = slot & 256 ? 'metadata embedded' : candidates[i][slot & 15];
    if (!groups[group] || value === undefined) throw new Error('Invalid model inspection slot');
    groups[group][key] = value;
    if (slot & 512) sections[group].push(key + ': ' + value);
  }
  return { groups, sections, triggers: fields[rows.length].slice(1) };
}

// Scan one bounded window at a time. Never keep a view into WASM memory
// across a yield or allocate one substring for every tag in a long list.
async function legacyList(raw: string, emit: (value: unknown) => boolean) {
  const api = generationRules();
  tagPtr ??= api.blood_alloc(windowSize * 4, 16);
  const ptr = tagPtr;
  let start = 0;
  for (let at = 0; at < raw.length; at += windowSize) {
    if (at && at % (windowSize * 8) === 0) await yieldTurn();
    const n = Math.min(raw.length - at, windowSize);
    const view = new Uint16Array(api.memory.buffer, ptr, windowSize * 2);
    for (let i = 0; i < n; ++i) view[i] = raw.charCodeAt(at + i);
    const count = api.inspectionTags(ptr, n, ptr + 2 * windowSize, windowSize) - 1;
    if (count < 0 || count > n) throw new Error('Invalid model inspection tag page');
    for (let i = 0; i < count; ++i) {
      const end = at + view[windowSize + i];
      if (emit(raw.slice(start, end))) return;
      start = end + 1;
    }
  }
  emit(raw.slice(start));
}

const record = (value: unknown): Metadata =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Metadata : {};

async function decode(value: unknown) {
  if (typeof value !== 'string') return value;
  try { return await parseStoredJson(value); } catch { return undefined; }
}

async function tagSummary(metadata: Metadata, triggers: string[]) {
  const raw = metadata.ss_tag_frequency;
  const frequency = await decode(raw);
  const tagFrequencyKeys = Object.keys(record(frequency)).slice(0, 80);
  const words = new Set<string>();
  const emit = (value: unknown) => {
    const text = String(value || '').trim();
    if (text) words.add(text);
    return words.size >= 80;
  };
  // Each old source kept its first 250 distinct entries before the global
  // 80-word cut. No source can affect the output after 80 distinct words.
  for (const key of triggers) {
    if (words.size >= 80) break;
    const value = metadata[key];
    const text = typeof value === 'string' ? value.trim() : '';
    const parsed = text ? (key === 'ss_tag_frequency' && text === raw ? frequency : await decode(text)) : value;
    try {
      if (Array.isArray(parsed)) parsed.some(emit);
      else if (parsed && typeof parsed === 'object') Object.keys(parsed).some(emit);
      else if (text) await legacyList(text, emit);
    } catch (error) {
      if (!text || !Array.isArray(parsed)) throw error;
      await legacyList(text, emit);
    }
  }
  return { triggerWords: Array.from(words), tagFrequencyKeys };
}

const missing = 'none detected';
const pretty = (value: Metadata) => Object.keys(value).length ? JSON.stringify(value, null, 2) : missing;

export async function inspectModelMetadata(metadata: Metadata, format: Format) {
  const { groups: [settings, training, base], sections, triggers } = inspectFields(metadata, format);
  const { triggerWords, tagFrequencyKeys } = await tagSummary(metadata, triggers);
  const datasetDirs = record(await decode(metadata.ss_dataset_dirs));
  const bucketInfo = record(await decode(metadata.ss_bucket_info));
  const keys = Object.keys(metadata);
  const summary = { format, settings, training, base, triggerWords,
    datasetSummary: { datasetDirs, bucketInfo, tagFrequencyKeys }, rawKeyCount: keys.length };
  const report = (path: string, captured = new Date().toISOString()) => [
    'Umbra Studio Model Metadata Inspection',
    'File: ' + basename(path),
    'Path: ' + path,
    'Format: ' + format,
    'Captured: ' + captured,
    '', '[Settings]', ...sections[0],
    '', '[Training Software / Run]', ...(sections[1].length ? sections[1] : [missing]),
    '', '[Base Architecture / Source Model]', ...(sections[2].length ? sections[2] : [missing]),
    '', '[Trigger Words / Tags]', triggerWords.join(', ') || missing,
    '', '[Datasets]',
    'datasetDirs: ' + pretty(datasetDirs),
    'bucketInfo: ' + pretty(bucketInfo),
    'tagFrequencyKeys: ' + (tagFrequencyKeys.length ? tagFrequencyKeys.join(', ') : missing),
    '', '[Raw Metadata Keys]',
    ...keys.sort((a, b) => a.localeCompare(b)).map(key => key + ': ' + scalar(metadata[key]).slice(0, 4000)),
    '',
  ].join('\n');
  return { summary, report };
}
