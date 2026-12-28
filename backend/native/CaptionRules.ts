import { setImmediate as yieldToHost } from 'node:timers/promises';
import type { CaptionRecord } from '../DatasetCaptionSources';
import type { CatalogRow } from './BloodCore';
import { runBlood } from './BloodSession';
import { CoreError } from './CoreError';

export interface CaptionOptions {
  triggerTags: string;
  prependTags: string;
  captionMode: 'natural' | 'tags';
  modelRepo: string;
  naturalModelRepo: string;
  taggerDevice: 'auto' | 'cpu' | 'cuda';
  naturalDevice: 'auto' | 'cpu' | 'cuda';
  naturalMaxNewTokens: number;
  generalThreshold: number;
  characterThreshold: number;
  ratingThreshold: number;
  generalMcutEnabled: boolean;
  characterMcutEnabled: boolean;
  includeGeneralTags: boolean;
  includeStyleTags: boolean;
  includeCharacterTags: boolean;
  includeCopyrightTags: boolean;
  includeArtistTags: boolean;
  includeMetaTags: boolean;
  includeRatingTags: boolean;
  maxTags: number;
  preserveExisting: boolean;
  replaceUnderscoresWithSpaces: boolean;
}

export function captionOptions(source: Record<string, unknown> | { get(name: string): unknown }) {
  const get = (name: string) => typeof source.get === 'function' ? source.get(name) : (source as Record<string, unknown>)[name];
  // Preserve JS Number syntax (including hexadecimal and scientific input).
  // Blood owns bounds, defaults, integer conversion and switch selection.
  const settings: Record<string, unknown> = {};
  for (const key of ['generalThreshold', 'characterThreshold', 'ratingThreshold', 'maxTags', 'naturalMaxNewTokens']) {
    const value = get(key);
    if (typeof value === 'number' || (typeof value === 'string' && value.trim())) settings[key] = Number(value);
  }
  for (const key of ['autoTag', 'captionMode', 'taggerDevice', 'naturalDevice', 'generalMcutEnabled', 'characterMcutEnabled',
    'includeGeneralTags', 'includeStyleTags', 'includeCharacterTags', 'includeCopyrightTags', 'includeArtistTags',
    'includeMetaTags', 'includeRatingTags', 'replaceUnderscoresWithSpaces']) settings[key] = get(key);
  for (const key of ['triggerTags', 'prependTags']) settings[key] = String(get(key) ?? '').trim();
  for (const key of ['modelRepo', 'naturalModelRepo']) settings[key] = String(get(key) || '').trim();
  return runBlood<CaptionOptions>('caption-rules', { action: 'settings', settings });
}

type CaptionPlan = { caption: string; tagCount: number; lookup: string[]; lower: string[]; categoryIds: number[] };
type Entry = { tag: string; category: number };
const catalogKey = (tag: string) => tag.trim().toLowerCase().replace(/_/g, ' ').replace(/\s+/g, ' ');

type CaptionInput = {
  existing: string; result?: unknown; natural?: string; sourceError?: string; tagError?: string;
  missingResult?: boolean; resultError?: string; naturalError?: string;
};
type CaptionOutcome = { caption: string; tagCount: number } | { error: string };

export function createCaptionBatch(options: CaptionOptions, getCatalog: () => Promise<Iterable<Entry>>) {
  // Only uncategorized model results need the resident catalog's Unicode
  // lookup keys. Build this transient index once, yielding on large catalogs.
  let byTag: Map<string, number> | undefined;
  async function lookup(tags: string[], ids: number[]) {
    if (!byTag) {
      const index = new Map<string, number>();
      let n = 0;
      for (const row of await getCatalog()) {
        if (ids.includes(row.category)) index.set(catalogKey(row.tag), row.category);
        if (++n % 4096 === 0) await yieldToHost();
      }
      byTag = index;
    }
    return tags.map(tag => byTag!.get(catalogKey(tag)) ?? -1);
  }
  return async (rows: CaptionInput[], signal: AbortSignal, batchError = '') => {
    type Work = CaptionInput & { folds: { text: string; lower: string }[]; categories?: number[]; };
    const done: CaptionOutcome[] = [];
    const fail = (error: unknown) => ({ error: String((error as Error)?.message || 'Caption update failed') });
    async function plan(images: Work[]): Promise<(CaptionPlan | { error: string })[]> {
      signal.throwIfAborted();
      try {
        const output = await runBlood<(CaptionPlan | { error: string })[]>('caption-rules',
          { action: 'compose-page', options, images, batchError });
        if (output.length !== images.length) throw new Error('Incomplete batch caption plan.');
        return output;
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof CoreError && error.status === 413 && images.length > 1) {
          const mid = images.length >> 1;
          return [...await plan(images.slice(0, mid)), ...await plan(images.slice(mid))];
        }
        return images.map(() => fail(error));
      }
    }
    for (let start = 0; start < rows.length;) {
      let bytes = 0;
      let work: { index: number; row: Work }[] = [];
      while (start < rows.length && work.length < 64 && bytes < 4 * 1024 * 1024) {
        const index = start++, input = rows[index];
        bytes += Buffer.byteLength(input.existing) + Buffer.byteLength(input.natural ?? '');
        if (input.result) bytes += Buffer.byteLength(JSON.stringify(input.result));
        work.push({ index, row: { ...input, folds: [] } });
      }
      // Only rows needing platform Unicode folding or a catalog lookup
      // make another round trip. Publication happens after all read passes.
      for (let pass = 0; pass < 4 && work.length; pass++) {
        const plans = await plan(work.map(entry => entry.row));
        const next: typeof work = [];
        for (let i = 0; i < work.length; i++) {
          signal.throwIfAborted();
          const { index, row } = work[i], result = plans[i];
          if ('error' in result) done[index] = { error: result.error };
          else if (!result.lookup.length && !result.lower.length) {
            done[index] = { caption: result.caption, tagCount: result.tagCount };
          } else {
            try {
              if (result.lookup.length) row.categories = await lookup(result.lookup, result.categoryIds);
              for (const text of new Set(result.lower)) row.folds.push({ text, lower: text.toLowerCase() });
              next.push(work[i]);
            } catch (error) { done[index] = fail(error); }
          }
        }
        work = next;
      }
      for (const { index } of work) done[index] = { error: 'Caption normalization did not finish.' };
    }
    return done;
  };
}

export async function recoverLegacyDatasetCaption(existing: string, record: CaptionRecord) {
  const attempts = (kind: 'tags' | 'natural') =>
    (record.sources[kind] || []).map(({ text, error }) => ({ text, error: error ? 'failed' : '' }));
  const result = { tags: attempts('tags'), natural: attempts('natural') };
  return (await runBlood<CaptionPlan>('caption-rules', { action: 'recover', existing, result })).caption;
}

type Sidecars = { caption: boolean; captionText: string; hasMetadata: boolean; tags: string[] };
export type CaptionWrite = { filename: string; expected: string; caption: string };
type CaptionIssue = { filename: string; error: string };

async function readRows<T>(action: 'snapshot' | 'sidecars', directory: string, names: string[], imageFirst = false) {
  const rows: T[] = [];
  // Retry only reads if large escaped captions filled the 64 MiB session.
  async function read(batch: string[]) {
    try {
      const items = await runBlood<T[]>('caption-rules', { action, directory, names: batch, imageFirst }, { lane: 'read' });
      rows.push(...items);
    } catch (error) {
      if (!(error instanceof CoreError) || error.status !== 413 || batch.length <= 1) throw error;
      const middle = Math.floor(batch.length / 2);
      await read(batch.slice(0, middle));
      await read(batch.slice(middle));
    }
  }
  for (let i = 0; i < names.length; i += 256) await read(names.slice(i, i + 256));
  return rows;
}

export function flatDatasetSidecars(directory: string, names: string[]) {
  return readRows<Sidecars>('sidecars', directory, names, true);
}

export async function captionSnapshots(directory: string, names: string[], imageFirst = false) {
  const rows = await readRows<CatalogRow>('snapshot', directory, names, imageFirst);
  return new Map(rows.map(row => [row.filename, row]));
}

// Defer publishing until all model results and media identity checks have
// completed. Each atomic replacement compares the original revision under
// the same lock as an individual edit. Lost acknowledgements are never retried.
export async function saveCaptionBatch(directory: string, writes: CaptionWrite[], signal: AbortSignal, imageFirst = false) {
  const errors = new Map<string, string>();
  for (let i = 0; i < writes.length;) {
    let bytes = 0;
    const batch: CaptionWrite[] = [];
    while (i < writes.length && batch.length < 256 && bytes < 8 * 1024 * 1024) {
      const row = writes[i++];
      bytes += Buffer.byteLength(row.caption);
      batch.push(row);
    }
    signal.throwIfAborted();
    const issues = await runBlood<CaptionIssue[]>('caption-rules', { action: 'save', directory, writes: batch, imageFirst },
      { lane: 'save', timeoutMs: 120_000 });
    for (const row of issues) errors.set(row.filename, row.error);
  }
  return errors;
}

export type FlatCaptionPlan = {
  owner: string; method: 'prepend' | 'florence' | 'joycaption' | 'qwen';
  targets: Array<{ filename: string; expected: string; size: number }>;
  args: string[];
};
export type AutoCaptionWrite = {
  filename: string; expected: string; caption?: string; error?: string; before?: string; after?: string;
};

export function autoCaptionOwner(directory: string) {
  return runBlood<string>('caption-rules', { action: 'autotag-owner', directory }, { lane: 'read' });
}

export function planFlatCaptions(directory: string, method: string, names?: string[], prefix = '', active = 0) {
  return runBlood<FlatCaptionPlan>('caption-rules', {
    action: 'autotag-flat', directory, method, names, prefix, explicit: names !== undefined, active,
  }, { lane: 'read', timeoutMs: 120_000 });
}

// Send the text once. The writer checks the model's image digest and the
// pre-model caption revision. Only failures come back across the pipe.
export async function publishAutoCaptions(
  directory: string, owner: string, method: 'model' | 'preserve' | 'legacy' | 'prepend',
  writes: AutoCaptionWrite[], signal: AbortSignal, extra?: { prefix?: string; workspace?: string; workspaceOwner?: string },
  checkFolder?: () => Promise<void>,
) {
  const errors = new Map<string, string>();
  let updated = 0;
  for (let i = 0; i < writes.length;) {
    let bytes = 0;
    const work: AutoCaptionWrite[] = [];
    while (i < writes.length && work.length < 64 && bytes < 8 * 1024 * 1024) {
      const row = writes[i++];
      bytes += Buffer.byteLength(row.caption || '') + Buffer.byteLength(row.error || '');
      work.push(row);
    }
    signal.throwIfAborted();
    await checkFolder?.();
    signal.throwIfAborted();
    const result = await runBlood<{ failed: CaptionIssue[]; updated: number }>('caption-rules',
      { action: 'autotag-save', directory, owner, method, work, ...extra }, { lane: 'save', timeoutMs: 120_000 });
    if (result.updated + result.failed.length !== work.length) throw new Error('Incomplete caption save report.');
    updated += result.updated;
    for (const row of result.failed) errors.set(row.filename, row.error);
  }
  return { errors, updated };
}

export async function prependDatasetCaptions(
  directory: string, names: string[] | undefined, prefix: string, signal: AbortSignal, checkFolder?: () => Promise<void>,
) {
  signal.throwIfAborted();
  const plan = await planFlatCaptions(directory, 'prepend', names, prefix);
  const { errors, updated } = await publishAutoCaptions(directory, plan.owner, 'prepend', plan.targets, signal, { prefix }, checkFolder);
  for (const [name, message] of errors) console.error('[Prepend] Failed to update', name, message);
  return updated;
}
