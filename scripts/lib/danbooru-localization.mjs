import { acceptAlias, collectionCsvRows, languageCode } from './danbooru-collection-progress.mjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const DANBOORU_LOCALIZATION_URL =
  'https://huggingface.co/datasets/newtextdoc1111/danbooru-tag-csv/resolve/main/danbooru_tags.csv';

const languages = ['', 'canonical', 'ja', 'zh-CN'];
function languageId(value) {
  const id = languageCode(String(value || 'canonical').trim().toLowerCase());
  if (!id) throw new Error('--output-language must be canonical, ja, or zh-CN.');
  return id;
}

export function normalizeOutputLanguage(value) {
  return languages[languageId(value)];
}

// The enrichment command needs the materialized table. Alias imports below
// consume the same scanner one row at a time.
export function parseCsvRows(content) {
  return Array.from(collectionCsvRows(content, 'standalone'));
}

const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const han = /\p{Script=Han}/u;
const hangul = /\p{Script=Hangul}/u;
function aliasesForLanguage(aliasText, language) {
  const text = String(aliasText || '');
  const selected = new Set();
  for (let start = 0; start < text.length;) {
    const end = text.indexOf(',', start);
    const value = text.slice(start, end < 0 ? text.length : end).trim();
    if (acceptAlias(language, kana.test(value), han.test(value), hangul.test(value), selected.has(value))) {
      selected.add(value);
    }
    if (end < 0) break;
    start = end + 1;
  }
  return [...selected];
}

export function selectLocalizedAliases(aliasText, outputLanguage) {
  return aliasesForLanguage(aliasText, languageId(outputLanguage));
}

function* localization(content, outputLanguage) {
  const rows = collectionCsvRows(content, 'aliases');
  const headers = (rows.next().value || []).map(value => value.toLowerCase());
  const tag = headers.indexOf('tag'), alias = headers.indexOf('alias');
  if (tag < 0 || alias < 0) throw new Error('The multilingual Danbooru alias CSV has an unsupported format.');
  const language = languageId(outputLanguage);
  const result = new Map();
  let count = 0;
  for (const row of rows) {
    if (count++ % 2048 === 0) yield;
    const key = (row[tag] || '').toLowerCase();
    if (!key) continue;
    const list = aliasesForLanguage(row[alias], language);
    if (list.length) result.set(key, list);
  }
  return result;
}

export function buildLocalizationMap(content, outputLanguage) {
  const iterator = localization(content, outputLanguage);
  let step;
  do { step = iterator.next(); } while (!step.done);
  return step.value;
}

export async function loadDanbooruLocalizationMap({
  cacheFile,
  outputLanguage,
  waitForControl = async () => {},
}) {
  const language = normalizeOutputLanguage(outputLanguage);
  if (language === 'canonical') return new Map();

  let content = '';
  try {
    content = await readFile(cacheFile, 'utf8');
  } catch {
    await waitForControl();
    console.log(`Downloading optional ${language} Danbooru search aliases...`);
    const response = await fetch(DANBOORU_LOCALIZATION_URL, {
      headers: { 'User-Agent': 'Umbra-Studio-Danbooru-CSV-Generator/1.0' },
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) {
      throw new Error(`Could not download multilingual Danbooru aliases (${response.status}).`);
    }
    content = await response.text();
    if (!content.includes('tag,category,count,alias')) {
      throw new Error('Downloaded multilingual Danbooru alias data is invalid.');
    }
    await mkdir(path.dirname(cacheFile), { recursive: true });
    await writeFile(cacheFile, content, 'utf8');
  }

  await waitForControl();
  const iterator = localization(content, language);
  let step = iterator.next();
  while (!step.done) {
    await waitForControl();
    // Give cancellation and timers the same opportunity to run as the
    // former asynchronous worker request, without a per-page IPC copy.
    await new Promise(resolve => setImmediate(resolve));
    step = iterator.next();
  }
  return step.value;
}

export function getLocalizedTag(localizationMap, tag) {
  const aliases = localizationMap.get(String(tag || '').trim().toLowerCase()) || [];
  return {
    name: aliases[0] || '',
    aliases,
  };
}
