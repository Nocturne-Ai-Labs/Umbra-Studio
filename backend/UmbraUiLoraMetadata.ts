import { setImmediate as yieldToHost } from 'node:timers/promises';
import { generationRules } from './native/GenerationRules';

type MetadataRecord = Record<string, unknown>;
type Tag = { tag: string; score: number };

function parseStructuredValue(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

// Direct values accept nested arrays, encoded JSON, object keys and
// separated strings. Traverse without recursive calls or unbounded splits.
function direct(values: unknown[]) {
  const seen = new Set<string>(), tags: string[] = [];
  const limit = generationRules().catalogTagRank(0, 0, 0);
  const pending: Iterator<unknown>[] = [values.values()];
  const add = (raw: string) => {
    const tag = raw.trim(), key = tag.toLowerCase();
    if (!tag || seen.has(key)) return;
    tags.push(tag);
    seen.add(key);
  };
  while (pending.length && tags.length < limit) {
    const next = pending[pending.length - 1].next();
    if (next.done) { pending.pop(); continue; }
    const value = parseStructuredValue(next.value);
    if (Array.isArray(value)) pending.push(value.values());
    else if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) {
        add(key);
        if (tags.length === limit) break;
      }
    } else if (typeof value === 'string') {
      for (const [part] of value.matchAll(/[^,;\n]+/g)) {
        add(part);
        if (tags.length === limit) break;
      }
    }
  }
  return { tags, seen, limit };
}

export function extractUmbraUiTriggerWords(civitai: MetadataRecord | null, metadata: MetadataRecord) {
  return direct([
    civitai?.trainedWords, metadata.trainedWords, metadata.trained_words, metadata['activation text'],
    metadata.activation_text, metadata.trigger_words, metadata.triggerWords, metadata['modelspec.trigger_phrase'],
  ]).tags;
}

const batch = 2048;
let pointer: number | undefined;

function bestTags(rows: Tag[], directCount: number, limit: number) {
  if (rows.length < 2) return rows;
  const rules = generationRules();
  pointer ??= rules.blood_alloc((batch + limit) * 3 * 8, 16);
  const n = rows.length;
  const fields = new Float64Array(rules.memory.buffer, pointer, n * 3);
  for (let i = 0; i < n; i++) fields[i] = rows[i].score;
  const count = rules.catalogTagRank(pointer, fields.length, directCount);
  if (!count || count > n) throw new Error('Invalid metadata ranking.');
  const best: Tag[] = [];
  for (let i = 0; i < count;) {
    const end = fields[2 * n + i];
    if (end <= i || end > n) throw new Error('Invalid metadata tie range.');
    if (end === i + 1) best.push(rows[fields[n + i]]);
    else {
      const tied: Tag[] = [];
      for (let j = i; j < end; j++) tied.push(rows[fields[n + j]]);
      tied.sort((a, b) => a.tag.localeCompare(b.tag));
      for (const row of tied) {
        best.push(row);
        if (best.length === count) break;
      }
    }
    i = end;
  }
  return best;
}

// A nested value is visited immediately so the first spelling and
// floating-point accumulation order survive grouping and case folding.
function frequencies(raw: unknown) {
  const parsed = parseStructuredValue(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  return { record: parsed as MetadataRecord, keys: Object.keys(parsed), at: 0 };
}

async function training(metadata: MetadataRecord, verify: () => void) {
  const { tags, seen, limit } = direct([metadata['modelspec.tags']]);
  if (tags.length === limit) return tags;
  const { catalogTagScore } = generationRules();
  const scores = new Map<string, Tag>();
  const root = frequencies(metadata.ss_tag_frequency);
  if (!root) return tags;
  const stack = [root];
  let visited = 0;
  while (stack.length) {
    const table = stack[stack.length - 1];
    if (table.at === table.keys.length) { stack.pop(); continue; }
    if (++visited % batch === 0) { await yieldToHost(); verify(); }
    const name = table.keys[table.at++], value = table.record[name];
    const tag = name.trim(), key = tag.toLowerCase();
    const previous = scores.get(key);
    const score = catalogTagScore(previous?.score ?? 0, Number(value));
    if (score < 0) {
      const nested = frequencies(value);
      if (nested) stack.push(nested);
      continue;
    }
    if (!tag || seen.has(key)) continue;
    if (previous) previous.score = score;
    else scores.set(key, { tag, score });
  }
  let rows: Tag[] = [], added = 0;
  for (const row of scores.values()) {
    rows.push(row);
    if (++added === batch) {
      rows = bestTags(rows, tags.length, limit);
      added = 0;
      await yieldToHost();
      verify();
    }
  }
  if (added) rows = bestTags(rows, tags.length, limit);
  for (const row of rows) tags.push(row.tag);
  return tags;
}

export async function catalogTags(civitai: MetadataRecord | null, metadata: MetadataRecord, verify: () => void) {
  const triggerWords = extractUmbraUiTriggerWords(civitai, metadata);
  const trainingTags = await training(metadata, verify);
  // Deduplication across lists is case sensitive, unlike within each list.
  const trainedTags = Array.from(new Set([...triggerWords, ...trainingTags]))
    .slice(0, generationRules().catalogTagRank(0, 0, 0));
  return { triggerWords, trainingTags, trainedTags };
}
