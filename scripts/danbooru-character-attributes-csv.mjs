#!/usr/bin/env bun

import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { fileURLToPath } from 'node:url';
import { loadDanbooruLocalizationMap } from './lib/danbooru-localization.mjs';
import {
  DEFAULT_TAG_LIST_OUT_FILE, parseArgs, promptChoice, promptField, promptEnabled, planCollection, closeCli,
  characterReferences, selectCharacterPage, normalizeTag, observeSeries, planPages, planRetry,
} from './lib/danbooru-cli.mjs';
import { classifyDanbooruTag } from '../shared/danbooru/tagClassifiers.ts';
import { createBatchedCombinedCollector } from './lib/danbooru-combined-collector.mjs';
import { singleCharacterSamples } from './lib/danbooru-character-sampling.mjs';
import {
  ensureCollectionRules, createCollectionProgress, publishedCharacters, Control, sleepSlice, Sample, Match, sampleSource,
  sampleMatch, attributeStatus, categoryPages, collectCharacters, projectCollection,
} from './lib/danbooru-collection-progress.mjs';
import { CollectionStore, CharacterSampleCache, characterSampleCacheFile, collectionPolicy, mergeSamples } from './lib/danbooru-collection-store.mjs';
import { getCharacterProfile, createProfileQueue } from './lib/danbooru-character-profile.mjs';
import { saveCollectionCsv, rankSeriesTags } from './lib/danbooru-csv-export.mjs';
import { collectionBatch, closeCollection } from './lib/danbooru-native.mjs';
export { sortRowsByCopyright, tagRowsToCsv, toCsv } from './lib/danbooru-csv-export.mjs';
export { getCharacterProfile };
import { createCharacterCorpusReader } from './lib/danbooru-character-corpus.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const DANBOORU_TAGS_URL = 'https://danbooru.donmai.us/tags.json';
const DANBOORU_POSTS_URL = 'https://danbooru.donmai.us/posts.json';
const DEFAULT_LOCALIZATION_CACHE_FILE = path.join(repoRoot, 'User', 'Cache', 'Danbooru', 'danbooru-tags-multilingual.csv');
const GENERATOR_STOP_EXIT_CODE = 75;
let runtimeControlFile = '';
let progress;
let requestGate = Promise.resolve();
async function waitForRequestSlot() {
  const turn = requestGate.then(async () => {
    // Another request can extend the retry deadline while this turn is
    // asleep. Recheck the shared gate after every pause or timer wakeup.
    for (;;) {
      await waitForGeneratorControl();
      const remaining = progress.slot(Date.now());
      if (!remaining) return;
      await sleep(remaining);
    }
  });
  requestGate = turn.catch(() => {});
  await turn;
}

async function promptForOutputLanguage(rl) {
  console.log('\nOptional localized search aliases:');
  console.log('  1. Off - canonical tags only');
  console.log('  2. Japanese');
  console.log('  3. Chinese');
  const choice = (await ask(rl, 'Choice [1]: ', '1')).trim();
  return (await promptChoice(choice)).language;
}

function printHelp() {
  console.log(`
Create Danbooru CSVs for character attributes or plain tag lists.

Usage:
  bun scripts/danbooru-character-attributes-csv.mjs [options]
  bun scripts/danbooru-character-attributes-csv.mjs --interactive

Recommended:
  Run --interactive for a guided menu.

Options:
  -i, --interactive            Open a prompt menu
  --mode <value>               character-attributes, tags or combined. Default: character-attributes
  --corpus-path <path>         Prefer indexed character posts from this corpus; fall back to live sampling
  --tags                       Shortcut for --mode tags
  --tag-category <value>       Tag CSV category: all, 0 general, 1 artist, 3 copyright, 4 character, or 5 meta
  --remove-underscores         Output tags with spaces instead of underscores
  --output-language <value>    Optional search aliases: canonical (default), ja, or zh-CN
  --no-append-copyright        Do not append copyright to ambiguous character names
  --character-source <value>   Character list source: danbooru or csv. Default: danbooru
  --character-tags-csv <path>  Input character tag CSV when using --character-source csv
  --out-file <path>            Output CSV. Default: User/PowerPrompter/CSV/Characters/danbooru-character-attributes.csv
  --limit <number>             Rows to process, per category in all-category tag mode. Default: 100
  --all                        Process every matching character or selected-category tag
  --tag <danbooru_tag>         Process a single character tag instead of the CSV list
  --series <danbooru_tag>      Find characters from recent posts for a series/copyright tag
  --copyright <danbooru_tag>   Alias for --series
  --series-post-sample <num>   Recent series posts to scan, or all. Default: 200
  --post-sample <number>       Danbooru posts sampled per character, max 200. Default: 100
  --max-attributes <number>    Max attributes per character. Default: 24
  --min-character-posts <num>  Minimum Danbooru post count / series appearances. Default: 51 (above 50)
  --min-tag-posts <num>        Minimum post count. Default: 201 (above 200)
  --min-frequency <0..1>       How common a tag must be to keep it. Default: 0.12
  --post-filter <tags>         Extra Danbooru filters, comma-separated. Use underscores inside tags. Default: "solo"
  --rate-percent <number>      Request speed 10-100%; 100% caps requests at 3/second.
  --resume-existing           Resume saved discovery cursors and unfinished batches (same collection settings).
  --concurrency <number>       Parallel Danbooru post requests. Default: 4
  --page-concurrency <number>  Parallel series-discovery page requests. Default: 2
  --delay-ms <number>          Delay after each request inside each worker. Default: 0
  -h, --help                   Show this help

Output format:
  character mode: character,attributes
  tags mode: tag,category,color,post_count,classifiers
  ja/zh-CN add localized_name and localized_aliases columns while preserving canonical prompt columns

Examples:
  bun scripts/danbooru-character-attributes-csv.mjs --interactive
  bun scripts/danbooru-character-attributes-csv.mjs --tags --tag-category all --all
  bun scripts/danbooru-character-attributes-csv.mjs --tags --tag-category 0 --limit 1000
  bun scripts/danbooru-character-attributes-csv.mjs --tag hatsune_miku
  bun scripts/danbooru-character-attributes-csv.mjs --series zenless_zone_zero --limit 50
  bun scripts/danbooru-character-attributes-csv.mjs --limit 100 --post-filter "solo, rating:g"
  bun scripts/danbooru-character-attributes-csv.mjs --all --concurrency 4
`);
}

async function promptForOptions(options) {
  const rl = readline.createInterface({ input, output });
  async function askOption(flag, field, question, fallback) {
    const value = await ask(rl, question, fallback);
    options[field] = (await promptField(flag, value))[field];
  }
  try {
    console.log('\nDanbooru Character Outfit CSV\n');
    console.log('What do you want to make?');
    console.log('  1. Character attributes CSV');
    console.log('  2. Plain Danbooru tag CSV');
    const outputMode = (await ask(rl, '\nChoice [1]: ', '1')).trim();
    options.mode = (await promptChoice(outputMode)).mode;
    if (options.mode === 'tags') {
      options.outFile = DEFAULT_TAG_LIST_OUT_FILE;
      console.log('\nChoose tag category:');
      console.log('  A. All supported categories');
      console.log('  0. General');
      console.log('  1. Artist');
      console.log('  3. Copyright');
      console.log('  4. Character');
      console.log('  5. Meta');
      const categoryChoice = (await ask(rl, '\nChoice [A]: ', 'all')).trim();
      options.tagCategory = (await promptField('tag-category', categoryChoice)).tagCategory;
      const [category] = (await planCollection(options)).categories;
      if (options.tagCategory !== 'all') options.minTagPosts = category.minimum;
      await askOption('limit', 'limit', `How many tags? Type all for everything. [${formatLimit(options.limit)}]: `, formatLimit(options.limit));
      if (options.tagCategory === 'all') {
        const minimum = await ask(rl, 'Minimum tag post count [category defaults]: ', '');
        options.minTagPosts = minimum ? (await promptField('min-tag-posts', minimum)).minTagPosts : null;
      } else {
        await askOption('min-tag-posts', 'minTagPosts', `Minimum tag post count [${options.minTagPosts}]: `, String(options.minTagPosts));
      }
      options.removeUnderscores = await promptEnabled(await ask(rl, 'Output tags with spaces instead of underscores? [y/N]: ', 'n'));
      options.outputLanguage = await promptForOutputLanguage(rl);
      const outFile = await ask(rl, `Output CSV path [${path.relative(repoRoot, options.outFile)}]: `, options.outFile);
      options.outFile = path.resolve(outFile);
      console.log('\nReady to scan.');
      console.log(`Mode: tags`);
      console.log(`Category: ${options.tagCategory === 'all' ? 'all supported categories' : `${options.tagCategory} (${category.name})`}`);
      console.log(`Tags: ${formatLimit(options.limit)}`);
      console.log(`Minimum tag post count: ${options.minTagPosts ?? 'category defaults'}`);
      console.log(`Remove underscores: ${options.removeUnderscores ? 'yes' : 'no'}`);
      console.log(`Localized aliases: ${options.outputLanguage}`);
      console.log(`Output: ${path.relative(repoRoot, options.outFile)}\n`);
      const confirm = (await ask(rl, 'Run now? [Y/n]: ', 'y')).trim().toLowerCase();
      if (!(await promptChoice(confirm)).confirmed) {
        options.cancelled = true;
      }
      return options;
    }

    console.log('\nThis creates a two-column CSV:');
    console.log('  character, attributes');
    console.log('Example:');
    console.log('  hatsune_miku, "1girl, twintails, detached_sleeves, skirt"\n');
    console.log('Choose what characters to scan:');
    console.log('  1. Top Danbooru characters');
    console.log('  2. One character I already know');
    console.log('  3. Characters from a local CSV');
    console.log('  4. Recent characters from a series/copyright tag');
    const mode = (await ask(rl, '\nChoice [1]: ', '1')).trim();

    options.characterSource = (await promptChoice(mode)).source;
    if (options.characterSource === 'single') {
      const tag = await ask(rl, 'Danbooru character tag, e.g. hatsune_miku: ', '');
      const selected = await promptField('tag', tag);
      options.tag = selected.tag;
      options.limit = selected.limit;
    } else if (options.characterSource === 'csv') {
      const csvPath = await ask(rl, `Character CSV path [${path.relative(repoRoot, options.characterTagsCsv)}]: `, options.characterTagsCsv);
      options.characterTagsCsv = path.resolve(csvPath);
      await askOption('limit', 'limit', `How many characters from the CSV? Type all for everything. [${formatLimit(options.limit)}]: `, formatLimit(options.limit));
    } else if (options.characterSource === 'series') {
      const tag = await ask(rl, 'Series/copyright tag, e.g. zenless_zone_zero: ', '');
      options.seriesTag = (await promptField('series', tag)).seriesTag;
      await askOption('series-post-sample', 'seriesPostSample', `Recent series posts to scan. Type all for everything. [${formatLimit(options.seriesPostSample)}]: `, formatLimit(options.seriesPostSample));
      await askOption('limit', 'limit', `How many discovered characters? Type all for everything. [${formatLimit(options.limit)}]: `, formatLimit(options.limit));
    } else {
      await askOption('limit', 'limit', `How many top Danbooru characters? Type all for everything. [${formatLimit(options.limit)}]: `, formatLimit(options.limit));
    }

    console.log('\nChoose how picky the attribute picker should be:');
    console.log('  1. Balanced - good default');
    console.log('  2. Strict - fewer, more repeated outfit/body tags');
    console.log('  3. Loose - more tags, may include weaker guesses');
    Object.assign(options, (await promptChoice(await ask(rl, '\nChoice [1]: ', '1'))).preset);

    if (await promptEnabled(await ask(rl, 'Customize image count / attribute count? [y/N]: ', 'n'))) {
      await askOption('post-sample', 'postSample', `Images to check per character, max 200 [${options.postSample}]: `, String(options.postSample));
      await askOption('max-attributes', 'maxAttributes', `Attributes to keep per character [${options.maxAttributes}]: `, String(options.maxAttributes));
      await askOption('min-character-posts', 'minCharacterPosts', `Minimum character posts/appearances [${options.minCharacterPosts}]: `, String(options.minCharacterPosts));
      await askOption('min-frequency', 'minFrequency', `Picky score 0..1, higher means stricter [${options.minFrequency}]: `, String(options.minFrequency));
    }

    await askOption('concurrency', 'concurrency', `Download speed: parallel requests [${options.concurrency}]: `, String(options.concurrency));
    if (options.characterSource === 'series') {
      await askOption('page-concurrency', 'pageConcurrency', `Series page scan speed: parallel pages [${options.pageConcurrency}]: `, String(options.pageConcurrency));
    }

    options.postFilter = await ask(
      rl,
      `\nExtra Danbooru filters [${formatPostFilterForPrompt(options.postFilter)}]\nUse underscores inside tags and commas between tags.\nExample: solo, rating:g, score:>5\nFilters: `,
      formatPostFilterForPrompt(options.postFilter)
    );
    options.removeUnderscores = await promptEnabled(await ask(rl, '\nOutput tags with spaces instead of underscores? [y/N]: ', 'n'));
    options.outputLanguage = await promptForOutputLanguage(rl);
    options.appendCopyright = await promptEnabled(await ask(rl, 'Append copyright to character names when missing? [Y/n]: ', 'y'));

    const outFile = await ask(rl, `Output CSV path [${path.relative(repoRoot, options.outFile)}]: `, options.outFile);
    options.outFile = path.resolve(outFile);

    console.log('\nReady to scan.');
    console.log(`Source: ${options.characterSource}`);
    if (options.characterSource === 'series') console.log(`Series: ${options.seriesTag}`);
    console.log(`Characters: ${options.characterSource === 'single' ? options.tag : formatLimit(options.limit)}`);
    console.log(`Images checked: ${options.postSample}`);
    console.log(`Attributes: ${options.maxAttributes}`);
    console.log(`Minimum character posts/appearances: ${options.minCharacterPosts}`);
    console.log(`Picky score: ${options.minFrequency}`);
    console.log(`Parallel requests: ${options.concurrency}`);
    if (options.characterSource === 'series') console.log(`Parallel series pages: ${options.pageConcurrency}`);
    console.log(`Filters: ${(await planCollection(options)).filter || '(none)'}`);
    console.log(`Remove underscores: ${options.removeUnderscores ? 'yes' : 'no'}`);
    console.log(`Localized aliases: ${options.outputLanguage}`);
    console.log(`Append copyright: ${options.appendCopyright ? 'yes' : 'no'}`);
    console.log(`Output: ${path.relative(repoRoot, options.outFile)}\n`);

    const confirm = (await ask(rl, 'Run now? [Y/n]: ', 'y')).trim().toLowerCase();
    if (!(await promptChoice(confirm)).confirmed) {
      options.cancelled = true;
    }

    return options;
  } finally {
    rl.close();
  }
}

function formatLimit(limit) {
  return Number.isFinite(limit) ? String(limit) : 'all';
}

async function ask(rl, question, fallback) {
  const answer = await rl.question(question);
  const trimmed = String(answer || '').trim();
  return trimmed || fallback;
}

async function fetchCharacterTagsFromDanbooru(limit, options) {
  const tags = [];
  options.characterPostCounts = new Map();
  let page = 1;

  console.log(`Loading ${formatLimit(limit)} character tags from Danbooru...`);
  while (tags.length < limit) {
    progress.report({ stage: 'collecting', current: 'characters', total: null });
    await waitForGeneratorControl();
    const [{ limit: pageLimit }] = await planPages(page, tags.length, limit);
    const url = new URL(DANBOORU_TAGS_URL);
    url.searchParams.set('limit', String(pageLimit));
    url.searchParams.set('page', String(page));
    url.searchParams.set('search[category]', '4');
    url.searchParams.set('search[order]', 'count');
    if (options.minCharacterPosts > 0) {
      url.searchParams.set('search[post_count]', `>=${options.minCharacterPosts}`);
    }

    const response = await danbooruFetch(url, 'character tag list');
    const pageTags = await response.json();
    if (!Array.isArray(pageTags) || pageTags.length === 0) break;

    const accepted = await selectCharacterPage(pageTags, tags.length, limit, options.minCharacterPosts);
    for (const { name, posts } of accepted) {
      tags.push(name);
      options.characterPostCounts.set(name, posts);
    }

    if (pageTags.length < pageLimit) break;
    console.log(`  character tag page ${page}: ${tags.length.toLocaleString()} found`);
    page += 1;
  }

  console.log(`Loaded ${tags.length.toLocaleString()} character tags.\n`);
  return tags;
}

async function* fetchTagRowsForCategory(options, { id: categoryId, name: categoryName, minimum: minPostCount }) {
  const saved = await options.collectionStore?.cursor(categoryId);
  if (saved?.done) return;
  let page = saved?.page || 1;
  let beforeId = saved?.beforeId || '';
  let found = saved?.count || 0;
  const useStableFullCatalogPagination = !Number.isFinite(options.limit);

  console.log(`Loading ${formatLimit(options.limit)} category ${categoryId} (${categoryName}) tags from Danbooru...`);
  if (minPostCount > 0) {
    console.log(`  minimum post count: ${minPostCount.toLocaleString()}`);
  }
  while (found < options.limit) {
    if (options.mode !== 'combined') progress.report({ stage: 'collecting', current: categoryName, total: null });
    await waitForGeneratorControl();
    const [{ limit: pageLimit }] = await planPages(page, found, options.limit);
    const url = new URL(DANBOORU_TAGS_URL);
    url.searchParams.set('limit', String(pageLimit));
    url.searchParams.set('search[category]', String(categoryId));
    if (useStableFullCatalogPagination) {
      url.searchParams.set('search[order]', 'date');
      if (beforeId) url.searchParams.set('page', `b${beforeId}`);
    } else {
      url.searchParams.set('page', String(page));
      url.searchParams.set('search[order]', 'count');
    }
    if (minPostCount > 0) {
      url.searchParams.set('search[post_count]', `>=${minPostCount}`);
    }

    const response = await danbooruFetch(url, `category ${categoryId} tag list`);
    const tags = await response.json();
    if (!Array.isArray(tags)) throw new Error(`Invalid tag response for category ${categoryId}`);
    const candidates = tags.map(tag => ({ tag: normalizeTag(tag?.name),
      posts: Math.max(0, Math.floor(Number(tag?.post_count) || 0)) }));
    const { accepted, cursor } = await collectionBatch({
      action: 'page', page, beforeId, count: found, pageLimit,
      lastId: String(tags.at(-1)?.id || ''), rows: candidates, minimum: minPostCount,
      limit: useStableFullCatalogPagination ? 0 : options.limit,
    });
    const batch = accepted.map(i => {
      const { tag, posts: postCount } = candidates[i];
      const category = Number(tags[i]?.category);
      return { category, classifiers: classifyDanbooruTag(tag, category),
        color: options.plan.colors[category] ?? options.plan.colors[2],
        postCount, tag, options };
    });
    // The durable cursor and all discovered rows are published together.
    await options.collectionStore?.recordPage(categoryId, batch, cursor);
    if (!tags.length) break;
    found = cursor.count;
    console.log('  tag page ' + page + ': ' + found.toLocaleString() + ' found');
    yield batch;
    if (cursor.done) break;
    beforeId = cursor.beforeId;
    page = cursor.page;
  }

  console.log('Loaded ' + found.toLocaleString() + ' category ' + categoryId + ' tags.');
}

async function fetchTagRowsFromDanbooru(options) {
  const { categories } = options.plan;
  const rows = [];
  const seenTags = new Set();

  // Round-robin category pages so characters start acquiring attributes during
  // discovery, without waiting behind the complete general/artist tag lists.
  const iterators = categories.map(category => fetchTagRowsForCategory(options, category));
  for await (const page of categoryPages(iterators)) {
    const batch = projectCollection(page, seenTags, { records: true });
    for (const row of batch) seenTags.add(row.tag);
    if (options.onRows) await options.onRows(batch);
    else {
      rows.push(...batch);
      progress.report({ catalogRows: rows.length });
      if (options.writeRows) await options.writeRows(rows);
    }
  }

  console.log('Loaded ' + seenTags.size.toLocaleString() + ' total tags across ' + categories.length + ' categories.');
  return rows;
}

async function loadCharacterTags(filePath, limit) {
  return characterReferences(await readFile(filePath, 'utf8'), limit);
}

async function fetchCharacterTagsFromSeries(seriesTag, options) {
  const records = new Map();
  let page = 1;
  let seenPosts = 0;
  let stop = false;

  console.log(`Discovering characters from ${seriesTag} posts...`);
  console.log(`  posts to scan: ${formatLimit(options.seriesPostSample)}`);
  console.log(`  parallel pages: ${options.pageConcurrency}`);

  while (!stop && seenPosts < options.seriesPostSample) {
    await waitForGeneratorControl();
    const jobs = await planPages(page, seenPosts, options.seriesPostSample, true, options.pageConcurrency);
    if (!jobs.length) break;
    const pages = await Promise.all(jobs.map(job => fetchSeriesPage(seriesTag, job.page, job.limit)));
    const window = await observeSeries(records, pages, seenPosts, options.seriesPostSample);
    for (const trace of window.traces) {
      console.log(`  page ${trace.page}: ${trace.seen.toLocaleString()} posts scanned, ${trace.size.toLocaleString()} characters found`);
    }
    seenPosts = window.count;
    stop = window.stop;
    page += jobs.length;
  }

  const characters = rankSeriesTags(records, options.minCharacterPosts, options.limit);
  console.log(`Discovered ${characters.length.toLocaleString()} characters from ${seenPosts.toLocaleString()} posts after minimum ${options.minCharacterPosts.toLocaleString()} appearances.\n`);
  return characters;
}

async function fetchSeriesPage(seriesTag, page, limit) {
  const url = new URL(DANBOORU_POSTS_URL);
  url.searchParams.set('tags', seriesTag);
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('page', String(page));

  const response = await danbooruFetch(url, `series ${seriesTag} page ${page}`);
  const posts = await response.json();
  return {
    limit,
    page,
    posts: Array.isArray(posts) ? posts : [],
  };
}

async function fetchPostsForCharacter(characterTag, options) {
  await waitForGeneratorControl();
  const filter = options.plan.filter;
  const local = options.readCorpus
    ? (await options.readCorpus(characterTag, filter, options.postSample)).posts : [];
  if (sampleSource(local.length, options.postSample) === Sample.Local) {
    progress.local();
    console.log(`${characterTag}: using ${options.postSample} matching posts from the local tag corpus.`);
    return local.slice(0, options.postSample);
  }
  async function sample(queryFilter) {
    const cached = await options.sampleCache?.get(characterTag, queryFilter, options.postSample);
    if (sampleSource(0, options.postSample, cached) === Sample.Cached) {
      progress.cache();
      return cached;
    }
    const url = new URL(DANBOORU_POSTS_URL);
    url.searchParams.set('tags', [characterTag, queryFilter].filter(Boolean).join(' '));
    url.searchParams.set('limit', String(options.postSample));
    url.searchParams.set('only', 'id,rating,tag_string_general,tag_string_character,tag_string_copyright');
    const response = await danbooruFetch(url, characterTag);
    const posts = await response.json();
    if (!Array.isArray(posts)) throw new Error(`Invalid post response for ${characterTag}`);
    await options.sampleCache?.put(characterTag, queryFilter, options.postSample, posts);
    return posts;
  }
  const posts = await mergeSamples(local, await sample(filter), options.postSample);
  const match = sampleMatch(posts.length, options.plan.fallback);
  if (match === Match.Primary) {
    console.log(`${characterTag}: sampled ${posts.length} posts matching ${filter}.`);
    return posts;
  }
  const fallbackFilter = options.plan.fallback;
  if (match === Match.Fallback) {
    const fallbackPosts = await sample(fallbackFilter);
    const usable = await singleCharacterSamples(fallbackPosts, characterTag);
    console.log(`${characterTag}: no solo matches; ${usable.length}/${fallbackPosts.length} General posts contain only this named character and no tagged group.`);
    return usable;
  }
  console.log(`${characterTag}: no posts match ${filter}.`);
  return [];
}

async function danbooruFetch(url, label, attempt = 1) {
  await waitForRequestSlot();
  progress.network();
  const response = await fetch(url, {
    headers: {
      'Accept': 'application/json',
      'User-Agent': 'UmbraStudioDanbooruCharacterAttributes/1.0',
    },
  });

  if (response.ok) {
    progress.success(Date.now());
    return response;
  }
  const { waitMs, maxAttempts } = await planRetry(response.status, attempt, Number(response.headers.get('retry-after') || 0));
  if (waitMs > 0) {
    console.warn(`Danbooru returned ${response.status} for ${label}; retrying in ${Math.round(waitMs / 1000)}s (${attempt + 1}/${maxAttempts})...`);
    progress.retry(label, Date.now(), waitMs);
    await controlledSleep(waitMs);
    return danbooruFetch(url, label, attempt + 1);
  }

  throw new Error(`Danbooru request failed for ${label}: ${response.status} ${response.statusText}`);
}

function formatPostFilterForPrompt(value) {
  return String(value || '').trim().replace(/\s+/g, ', ') || 'none';
}

export function getCommonAttributes(characterTag, posts, options) {
  return getCharacterProfile(characterTag, posts, options).attributes;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class GeneratorStoppedError extends Error {
  constructor() {
    super('Generator stopped by user.');
    this.name = 'GeneratorStoppedError';
  }
}

async function readGeneratorControl() {
  if (!runtimeControlFile) return { paused: false, stopRequested: false };
  try {
    const parsed = JSON.parse(await readFile(runtimeControlFile, 'utf8'));
    return {
      paused: parsed?.paused === true,
      stopRequested: parsed?.stopRequested === true,
      ratePercent: Number(parsed?.ratePercent),
    };
  } catch {
    return { paused: false, stopRequested: false };
  }
}

async function waitForGeneratorControl() {
  for (;;) {
    const action = progress.control(await readGeneratorControl());
    if (action === Control.Stop) throw new GeneratorStoppedError();
    if (action === Control.Pause) console.log('Generator paused. Completed rows are safely checkpointed.');
    if (action === Control.Resume) console.log('Generator resumed.');
    if (action !== Control.Pause && action !== Control.Wait) return;
    await sleep(250);
  }
}

async function controlledSleep(ms) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    await waitForGeneratorControl();
    const remaining = sleepSlice(deadline, Date.now());
    if (remaining) await sleep(remaining);
  }
}

async function main() {
  const queueProfile = createProfileQueue();
  const options = await parseArgs(process.argv.slice(2));
  runtimeControlFile = options.controlFile;
  if (options.help) {
    printHelp();
    return;
  }
  if (options.interactive || (process.argv.slice(2).length === 0 && process.stdin.isTTY)) {
    await promptForOptions(options);
  }
  if (options.cancelled) {
    console.log('Cancelled.');
    return;
  }
  ensureCollectionRules();
  progress = createCollectionProgress(options.ratePercent, update => {
    console.log(`UMBRA_CSV_PROGRESS ${JSON.stringify(update)}`);
  });
  options.plan = await planCollection(options);
  if (options.corpusPath) options.readCorpus = createCharacterCorpusReader(options.corpusPath);
  options.localizationMap = await loadDanbooruLocalizationMap({
    cacheFile: DEFAULT_LOCALIZATION_CACHE_FILE,
    outputLanguage: options.outputLanguage,
    waitForControl: waitForGeneratorControl,
  });

  if (options.mode === 'combined') {
    options.tagCategory = 'all';
    await mkdir(path.dirname(options.outFile), { recursive: true });
    const stateDir = path.join(path.dirname(options.outFile), '.collection-state');
    const store = await CollectionStore.open(path.join(stateDir, `${path.basename(options.outFile)}.sqlite`), collectionPolicy(options), options.resumeExisting);
    options.collectionStore = store;
    options.sampleCache = await CharacterSampleCache.open(characterSampleCacheFile(options.outFile));
    const initialRows = await store.rows('processed', options);
    const collector = createBatchedCombinedCollector({
      initialRows,
      batchNumber: Number(await store.meta('batchNumber') || 1),
      onBatchStart: (batch, number) => store.beginBatch(batch, number),
      onRowComplete: row => store.completeRow(row),
      onBatchComplete: (batch, number) => store.completeSavedBatch(batch, number),
      concurrency: options.concurrency,
      report: progress.report,
      enrich: async (row) => {
        const initial = attributeStatus(row.postCount, 0, 0);
        if (initial === 'zero_posts') {
          row.sampleCount = 0;
          row.attributeStatus = initial;
          console.log(`${row.tag}: no indexed posts; skipping attribute requests.`);
          return [];
        }
        const posts = await fetchPostsForCharacter(row.tag, options);
        const { copyright, profile } = await queueProfile(row.tag, posts, options);
        row.copyright = copyright;
        Object.assign(row, profile);
        const { attributes } = profile;
        row.sampleCount = posts.length;
        row.attributeStatus = attributeStatus(row.postCount, posts.length, attributes.length);
        console.log(`${row.tag}: collected ${attributes.length} character attributes; ${row.profileStatus} (${row.eligibleSampleCount} eligible posts, ${row.outfitSampleCount} outfit posts).`);
        if (options.delayMs > 0) await controlledSleep(options.delayMs);
        return attributes;
      },
      save: rows => saveCollectionCsv(options.outFile, rows, options),
    });
    options.onRows = collector.accept;
    let rows;
    try {
      await collector.accept(await store.rows('active', options));
      await collector.flushPending();
      await collector.accept(await store.rows('pending', options));
      await fetchTagRowsFromDanbooru(options);
      rows = await collector.finish();
    } catch (error) {
      await collector.checkpoint().catch(() => {});
      throw error;
    } finally {
      store.close();
      options.sampleCache.close();
    }
    const characters = publishedCharacters(rows);
    progress.completeCatalog(rows.length, characters);
    console.log(`Wrote ${rows.length.toLocaleString()} catalog entries, including ${characters.toLocaleString()} characters, to ${options.outFile}`);
    return;
  }

  if (options.mode === 'tags') {
    await mkdir(path.dirname(options.outFile), { recursive: true });
    await saveCollectionCsv(options.outFile, [], options);
    options.writeRows = rows => saveCollectionCsv(options.outFile, rows, options);
    const rows = await fetchTagRowsFromDanbooru(options);
    await saveCollectionCsv(options.outFile, rows, options, { ranked: true });
    progress.completeCatalog(rows.length);
    console.log(`Wrote ${rows.length.toLocaleString()} tag rows to ${path.relative(repoRoot, options.outFile)}`);
    return;
  }

  options.sampleCache = await CharacterSampleCache.open(characterSampleCacheFile(options.outFile));
  try {
    const { source } = options.plan;
    const characters = source === 'single'
      ? [options.tag]
      : source === 'csv'
        ? await loadCharacterTags(options.characterTagsCsv, options.limit)
        : source === 'series'
          ? await fetchCharacterTagsFromSeries(options.seriesTag, options)
          : await fetchCharacterTagsFromDanbooru(options.limit, options);
    await mkdir(path.dirname(options.outFile), { recursive: true });
    await saveCollectionCsv(options.outFile, [], options, { characters: true });
    progress.report({ stage: 'attributes', completed: 0, total: characters.length });
    const rows = await collectCharacters(characters, options.concurrency, async (character, i) => {
      const posts = await fetchPostsForCharacter(character, options);
      const { profile, copyright, character: outputCharacter } = await queueProfile(character, posts, options);
      const { attributes } = profile;
      console.log(`${i + 1}/${characters.length} ${character}: ${attributes.map(([tag]) => tag).join(', ') || '(no attributes)'} [${profile.profileStatus}]`);

      if (options.delayMs > 0) {
        await controlledSleep(options.delayMs);
      }
      return { character: outputCharacter, localizationTag: character, copyright, postCount: options.characterPostCounts?.get(character), ...profile, options };
    }, async completedRows => {
      await saveCollectionCsv(options.outFile, completedRows, options, { characters: true });
      progress.report({ completed: completedRows.length });
    });
    // The final full snapshot has already been published by the workers.
    progress.report({ stage: 'completed', completed: rows.length, total: rows.length });
    console.log(`Wrote ${rows.length.toLocaleString()} character rows to ${path.relative(repoRoot, options.outFile)}`);
  } finally {
    options.sampleCache.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().finally(() => Promise.all([closeCollection(), closeCli()])).catch((error) => {
  if (error instanceof GeneratorStoppedError) {
    console.log('Generator stopped. The completed rows remain in the output CSV.');
    process.exitCode = GENERATOR_STOP_EXIT_CODE;
    return;
  }
  console.error(error.message);
  process.exitCode = 1;
});
