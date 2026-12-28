import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBlood, closeBloodLane } from '../../backend/native/BloodSession.ts';

// OS paths, Unicode folding and JS numeric prefixes belong at the input
// boundary. The worker decides which representations an option permits.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const csv = path.join(root, 'User', 'PowerPrompter', 'CSV');
export const DEFAULT_TAG_LIST_OUT_FILE = path.join(csv, 'tags', 'danbooru-tags.csv');
const paths = [
  path.join(root, 'User', 'DanbooruTags', 'danbooru-character-tags.csv'),
  path.join(csv, 'character tags', 'danbooru-character-attributes.csv'),
  DEFAULT_TAG_LIST_OUT_FILE,
  path.join(csv, 'tags', 'danbooru-catalog.csv'),
];
const request = data => runBlood('character-cli', data, { lane: 'cli' });
export const closeCli = () => closeBloodLane('character-cli', 'cli');

function lexeme(text) {
  return { text, lower: text.trim().toLowerCase(), absolute: path.resolve(text),
    integer: Number.parseInt(text, 10), decimal: Number.parseFloat(text) };
}

export async function parseArgs(args, prompt = false) {
  const argv = args.map(text => {
    const equals = text.indexOf('=');
    return { whole: lexeme(text), assigned: equals < 0 ? undefined : lexeme(text.slice(equals + 1)) };
  });
  const options = await request({ action: 'parse', argv, paths, prompt });
  if (options.limit === 0) options.limit = Infinity;
  if (options.seriesPostSample === 0) options.seriesPostSample = Infinity;
  if (options.tagCategory !== 'all') options.tagCategory = Number(options.tagCategory);
  if (!options.help) delete options.help;
  if (!options.interactive) delete options.interactive;
  return options;
}

export const promptChoice = value => request({ action: 'answer', value });
export const promptField = (flag, value) => parseArgs(['--' + flag + '=' + value], true);
export const promptEnabled = async value => (await promptChoice(value)).enabled;
export const planCollection = options => request({
  action: 'plan', mode: options.mode, source: options.characterSource,
  category: String(options.tagCategory), minTagPosts: options.minTagPosts,
  minCharacterPosts: options.minCharacterPosts, postFilter: options.postFilter,
});
export const planRetry = (status, attempt, after) => request({ action: 'retry', status, attempt, after });

const wireLimit = n => Number.isFinite(n) ? n : 0;
export const planPages = (page, count, limit, series = false, concurrency = 1) =>
  request({ action: 'jobs', page, count, limit: wireLimit(limit), series, concurrency });

export const normalizeTag = tag => String(tag || '').trim().replaceAll(' ', '_').toLowerCase();

// This input format deliberately uses the first physical column, including
// the old header and blank-line behavior. Keep prior keys in the host so
// each native request is bounded independently of the total CSV size.
export async function characterReferences(text, limit, chunkSize = 4096) {
  if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0) throw new Error('Invalid reference page size.');
  const lines = text.split(/\r?\n/).filter(Boolean);
  const seen = new Set();
  const tags = [];
  for (let start = 0; start < lines.length && tags.length < limit; start += chunkSize) {
    const rows = lines.slice(start, start + chunkSize).map(line => {
      const name = normalizeTag(line.split(',', 1)[0]);
      return { name, seen: seen.has(name) };
    });
    const indices = await request({ action: 'references', csv: true, initial: start === 0,
      count: tags.length, limit: wireLimit(limit), rows });
    for (const i of indices) {
      seen.add(rows[i].name);
      tags.push(rows[i].name);
    }
  }
  return tags;
}

export async function selectCharacterPage(tags, count, limit, minimum) {
  const rows = tags.map(tag => ({ name: normalizeTag(tag?.name), posts: Number(tag?.post_count || 0) }));
  const indices = await request({ action: 'references', csv: false, count, limit: wireLimit(limit), minimum, rows });
  return indices.map(i => rows[i]);
}

// Unordered request completion is permitted. The core consumes a page window
// in numeric order, with just the previous rows referenced in that window.
export async function observeSeries(records, replies, count, limit) {
  const prior = new Map();
  const pages = replies.map(({ page, limit, posts }) => ({
    page, limit, posts: posts.map(post => {
      const tags = String(post?.tag_string_character || '').split(/\s+/).map(normalizeTag);
      for (const tag of tags) if (records.has(tag)) prior.set(tag, records.get(tag));
      return tags;
    }),
  }));
  const result = await request({ action: 'series', count, limit: wireLimit(limit), pages,
    size: records.size, prior: [...prior.values()] });
  for (const row of result.rows) records.set(row.tag, row);
  return result;
}
