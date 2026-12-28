import { lstatSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// The collection CLI already requires native/bin. Keep imports cold, then
// use only the sibling Studio module, also in resources/app on both OSes.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const packaged = basename(root).toLowerCase() === 'app' && basename(dirname(root)).toLowerCase() === 'resources';
let cached;
function streamRules(standalone = false) {
  if (cached) return cached;
  const native = join(root, 'native');
  const bin = join(native, 'bin');
  const file = join(bin, 'umbra-rules.wasm');
  for (const dir of [root, native, bin]) {
    const entry = lstatSync(dir, { throwIfNoEntry: false });
    if (!entry && standalone && !packaged) return null;
    if (!entry?.isDirectory()) {
      throw new Error('Missing or redirected collection rules directory. Build or repair the Studio runtime.');
    }
  }
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info && standalone && !packaged) return null;
  if (!info) throw new Error('Missing collection rules. Build or repair the Studio runtime.');
  if (!info.isFile() || info.size > 1024 * 1024) throw new Error('Invalid Studio collection rules file.');
  const module = new WebAssembly.Module(readFileSync(file));
  if (WebAssembly.Module.imports(module).length) throw new Error('Unexpected Studio collection rules imports.');
  const api = new WebAssembly.Instance(module).exports;
  const required = ['blood_alloc', 'blood_free', 'characterProjection', 'characterRank',
    'characterControl', 'characterCategory', 'characterSchedule',
    'characterSample', 'characterCsv', 'characterLanguage', 'characterAlias',
    'characterProfileTag', 'characterQualified', 'characterProgress', 'characterRequest', 'characterTotals'];
  if (!api.memory || required.some(name => typeof api[name] !== 'function')) {
    throw new Error('Missing collection rules. Rebuild or repair the Studio runtime.');
  }
  return cached = api;
}

// Fail before opening a resumable store or replacing an existing CSV.
export function ensureCollectionRules() { streamRules(); }

export const Control = Object.freeze({ Stop: 1, Pause: 2, Wait: 3, Resume: 4 });
export function sleepSlice(deadline, now) {
  return streamRules().characterControl(3, deadline, now, 0, 0, 0);
}

export const Sample = Object.freeze({ Local: 1, Cached: 2, Fetch: 3 });
export const Match = Object.freeze({ Primary: 1, Fallback: 2 });
export function sampleSource(count, limit, cached) {
  return streamRules().characterSample(0, count, limit, +(cached != null));
}
export function sampleMatch(count, fallback) {
  return streamRules().characterSample(1, count, 0, +!!fallback);
}
const statuses = ['zero_posts', 'populated', 'no_eligible_attributes', 'no_matching_posts'];
export function attributeStatus(indexed, posts, attributes) {
  return statuses[streamRules().characterSample(2, posts, attributes, +(indexed === 0))];
}

// Only one outstanding next() call. Flush the entire selected page and
// persist its cursor before turning to the next category.
export async function* categoryPages(iterators) {
  const { characterCategory } = streamRules();
  let state = characterCategory(iterators.length, 0, 0);
  if (!state && iterators.length) throw new Error('Invalid collection category count.');
  while (state) {
    const page = await iterators[state >>> 16].next();
    state = characterCategory(iterators.length, state, +page.done);
    if (!page.done) yield page.value;
  }
}

// Claim before awaiting the worker. Every worker observes the same writer
// and the same failure. Successful concurrent rows share a single ordered
// snapshot, without retaining a second full array per outstanding write.
export async function collectCharacters(items, concurrency, worker, publish) {
  const { characterSchedule } = streamRules();
  const results = [];
  const count = characterSchedule(Math.max(1, concurrency || 1), items.length, 0, 0, 0, 0, 0);
  let next = 0, ready = 0, saved = 0;
  let writable = typeof publish === 'function';
  let writing, failure;
  function fail(error) { failure ??= { error }; }
  async function checkpoint() {
    const included = ready;
    try {
      await publish(results.filter(Boolean));
      saved = included;
    } catch (error) {
      writable = false;
      fail(error);
    } finally {
      writing = undefined;
    }
  }
  async function run() {
    for (;;) {
      const action = characterSchedule(0, items.length, next, ready, saved, +!!failure, +writable);
      if (!action) return;
      if (action === 1) {
        writing ??= Promise.resolve().then(checkpoint);
        await writing;
        continue;
      }
      const index = next++;
      try {
        results[index] = await worker(items[index], index);
        ready++;
      } catch (error) { fail(error); }
    }
  }
  await Promise.all(Array.from({ length: count }, run));
  if (failure) throw failure.error;
  return results;
}

// Reuse one bounded scratch window for both scripts.
// No borrowed WASM view may outlive a synchronous call.
const windowSize = 8192;
let pointer;
function workspace(api, bytes) {
  const at = api.blood_alloc(bytes, 16);
  if (!at) throw new RangeError('Unable to allocate the character collection workspace.');
  return at;
}
function windowText(api, text, base, length) {
  pointer ??= workspace(api, windowSize * 2);
  const units = new Uint16Array(api.memory.buffer, pointer, length);
  for (let i = 0; i < length; i++) units[i] = text.charCodeAt(base + i);
  return units;
}

// Clocks and collector counters are owned by their callers. Borrow the CSV
// scratch window only inside a synchronous reduction, including when a
// collector is active while another one publishes a checkpoint.
function reduceProgress(state, command, ...args) {
  const api = streamRules();
  pointer ??= workspace(api, windowSize * 2);
  const page = new state.constructor(api.memory.buffer, pointer, state.length);
  page.set(state);
  const action = api[command](pointer, state.length, ...args);
  state.set(page);
  return action;
}

export function createCollectionProgress(rate, publish) {
  const clock = new Float64Array(8);
  const request = (event, value = NaN, now = 0, paused = false, stopped = false) =>
    reduceProgress(clock, 'characterRequest', event, value, now, +paused, +stopped);
  request(0, rate);
  let progress = { stage: 'collecting', completed: 0, total: null, catalogRows: 0, current: '', retryUntil: 0,
    ratePercent: rate, networkRequests: 0, cacheHits: 0, localHits: 0 };
  function report(update) {
    progress = { ...progress, ...update, retryUntil: clock[3], ratePercent: clock[0],
      networkRequests: clock[4], cacheHits: clock[5], localHits: clock[6] };
    publish(progress);
  }
  return {
    report,
    control: input => request(1, input.ratePercent, 0, input.paused, input.stopRequested),
    slot(now) { request(2, 0, now); return clock[7]; },
    network() { request(3); report(); },
    success(now) { if (request(4, 0, now)) report(); },
    retry(label, now, wait) { request(5, wait, now); report({ current: label }); },
    cache() { request(6); report(); },
    local() { request(7); report(); },
    completeCatalog(catalogRows, completed = catalogRows) {
      request(8);
      report({ stage: 'completed', completed, total: completed, catalogRows });
    },
  };
}

const identity = row => +(row.category === 4) | (+!!row.attributesCollected << 1);
const rowFlags = (row, populated = !!row.attributes?.length) => identity(row)
  | (+populated << 2) | (+(row.attributeStatus === 'no_matching_posts') << 3)
  | (+(row.attributeStatus === 'no_eligible_attributes') << 4);

// Discovery accepts one logical batch regardless of page boundaries.
// Publication historically admits duplicates in different 2048-row pages,
// and takes a single synchronous visibility snapshot of the live Map.
export function projectCollection(rows, seen, { pending = 0, batchSize = 0, publish = false, records = false } = {}) {
  const api = streamRules();
  if (![pending, batchSize].every(n => Number.isInteger(n) && n >= 0 && n < 2 ** 64)) {
    throw new Error('Invalid character collection batch.');
  }
  const capacity = 2048;
  const result = [], page = [], ids = new Map();
  const prior = !(records && publish) && rows.length > capacity ? new Set() : undefined;
  let offset = 0;
  function flush() {
    const size = page.length;
    pointer ??= workspace(api, windowSize * 2);
    const words = new Uint32Array(api.memory.buffer, pointer, size * 2);
    for (let i = 0; i < size; i++) {
      const row = page[i], tag = row.tag;
      if (typeof tag !== 'string') throw new Error('Invalid character collection batch.');
      let id = ids.get(tag);
      if (id === undefined) ids.set(tag, id = ids.size);
      words[i] = (id << 3) | (identity(row) << 1) | +(!!seen?.has(tag) || !!prior?.has(tag));
    }
    pending = api.characterProjection(pointer, words.length, pending, batchSize, +publish);
    if (pending < 0) throw new Error('Invalid character collection window.');
    for (let i = 0; i < size; i++) {
      if (!words[i]) continue;
      prior?.add(page[i].tag);
      result.push(records ? page[i] : { index: offset + i, flush: words[i] === 2 });
    }
    offset += size;
    ids.clear();
    page.length = 0;
  }
  for (const row of rows) {
    page.push(row);
    if (page.length === capacity) flush();
  }
  if (page.length) flush();
  return result;
}

// Order only compact numeric keys and ordinals. ECMAScript owns ICU and
// breaks ties only inside the equal runs returned by Blood. Scratch is
// released before an async CSV writer, callback or iterator can suspend.
export function collectionOrder(rows, mode = 'copyright', minimum = 0, limit = 0, seriesTags = false) {
  const api = streamRules();
  const n = seriesTags ? rows.size : rows.length;
  const bytes = n * 32;
  if (bytes > 0x7fffffff) throw new RangeError('Character catalog exceeds the sort workspace.');
  if (typeof mode !== 'string' || !Number.isFinite(minimum)
      || (Number.isFinite(limit) && (limit < 0 || !Number.isInteger(limit) || limit >= 2 ** 64))) {
    throw new Error('Invalid character collection batch.');
  }
  if (!n) return seriesTags ? [] : new Uint32Array();
  const at = workspace(api, bytes);
  try {
    const keys = new Float64Array(api.memory.buffer, at, n * 3);
    const work = new Uint32Array(api.memory.buffer, at + keys.byteLength, n * 2);
    const order = work.subarray(0, n), ends = work.subarray(n);
    const series = mode === 'series';
    let i = 0;
    for (const row of rows.values()) {
      // Only post counts permit numeric strings. Preserve invalid inputs
      // through the typed array so Blood can reject them before filtering.
      const group = series ? row.firstSeen : 0, category = row.category ?? 4;
      keys[i++] = typeof group === 'number' ? group : NaN;
      keys[i++] = typeof category === 'number' ? category : NaN;
      keys[i++] = Number(row.postCount ?? NaN);
    }
    const compare = new Intl.Collator(mode === 'copyright' ? 'en' : undefined).compare;
    if (mode === 'copyright') {
      const group = index => {
        const row = rows[index];
        return String(row.copyright || (row.category === 3 ? row.tag : '') || '').trim();
      };
      let groups = 0;
      for (let j = 0; j < n; j++) if (group(j)) order[groups++] = j;
      const named = order.subarray(0, groups).sort((a, b) => compare(group(a), group(b)));
      let rank = 0, previous;
      for (const index of named) {
        const value = group(index);
        if (!rank || compare(previous, value)) rank++;
        previous = value;
        keys[index * 3] = rank;
      }
    }
    const keep = api.characterRank(at, keys.length, work.byteOffset, work.length,
      seriesTags ? 2 : +series, minimum, Number.isFinite(limit) ? limit : 0);
    if (keep < 0) throw new Error('Invalid character collection order.');
    if (!keep) return seriesTags ? [] : new Uint32Array();
    if (seriesTags) {
      // The inverse permutation visits only winning tags plus any final
      // tied candidates. No records array or ranked row array is needed.
      const tags = new Array(ends[keep - 1]);
      let index = 0;
      for (const row of rows.values()) {
        const position = order[index++];
        if (position < tags.length) tags[position] = row.tag;
      }
      for (let first = 0; first < keep; first = ends[first]) {
        if (ends[first] <= first + 1) continue;
        const part = tags.slice(first, ends[first]).sort(compare);
        for (let j = 0; j < part.length; j++) tags[first + j] = part[j];
      }
      tags.length = keep;
      return tags;
    }
    const label = index => String(rows[index].character || rows[index].tag || '');
    const byLabel = (a, b) => compare(label(a), label(b));
    for (let first = 0; first < keep; first = ends[first]) {
      if (ends[first] > first + 1) order.subarray(first, ends[first]).sort(byLabel);
    }
    return order.slice(0, keep);
  } finally {
    api.blood_free(at, bytes);
  }
}

// Fold resume statistics and eligibility in one traversal. Discovery and
// recovery only need the category bit. The five counters survive page turns.
function totals(rows, mode, first = 0, retain) {
  const capacity = 2048, header = 5;
  const page = new Uint32Array(header + Math.min(rows.length - first, capacity));
  for (let base = first; base < rows.length; base += capacity) {
    const count = Math.min(rows.length - base, capacity);
    for (let i = 0; i < count; i++) {
      const row = rows[base + i];
      page[header + i] = mode >= 2 ? +(row.category === 4) : rowFlags(row);
    }
    if (!reduceProgress(page.subarray(0, header + count), 'characterTotals', mode)) {
      throw new Error('Invalid collection progress window.');
    }
    if (retain) for (let i = 0; i < count; i++) if (page[header + i]) retain(rows[base + i]);
  }
  return page.subarray(0, header);
}

export function publishedCharacters(rows) { return totals(rows, 2)[0]; }

export function createCombinedProgress(initialRows, batched, batchNumber = 1, batchSize = 50000) {
  const rows = new Map();
  const state = new Float64Array(15);
  state.set(totals(initialRows, +batched, 0, row => rows.set(row.tag, row)));
  const step = (event, a = 0, b = 0, c = 0) =>
    reduceProgress(state, 'characterProgress', event, +batched, a, b, c);
  step(0, batchNumber, batchSize);
  return {
    rows,
    get batchNumber() { return state[5]; },
    discover(scanned, pending, first) { step(1, scanned, totals(pending, 2, first)[0]); },
    begin(count) { return !!step(2, count); },
    committed() { step(3); },
    schedule(row, fresh, scheduled) { return !!step(4, identity(row), +fresh, +scheduled); },
    complete(row) { step(5, rowFlags(row, !!row.attributes.length)); },
    checkpoint(now, interval, force) { return !!step(6, now, interval, +force); },
    discovery(catalogRows, pending) {
      step(7, pending);
      return { stage: 'batch-discovery', batchNumber: state[5], batchSize: state[6],
        completed: state[11], total: state[12], catalogRows, characters: state[0],
        charactersChecked: state[1], scanned: state[9], current: '' };
    },
    attributes(catalogRows) {
      step(8);
      const update = { stage: 'combined', total: null, catalogRows, completed: state[11], characters: state[0],
        populated: state[2], empty: state[13], noMatches: state[3], noAttributes: state[4], current: '' };
      return batched ? { ...update, stage: 'batch-attributes', batchNumber: state[5], batchSize: state[6],
        charactersChecked: state[1], total: state[12], scanned: state[9] } : update;
    },
    recovery(pending) {
      const ordinary = [];
      totals(pending, 3, 0, row => ordinary.push(row));
      return ordinary;
    },
  };
}

export function languageCode(value) {
  const api = streamRules();
  if (value.length > windowSize) return 0;
  const units = windowText(api, value, 0, value.length);
  return api.characterLanguage(units.byteOffset, units.length);
}

export function acceptAlias(language, kana, han, hangul, seen) {
  return !!streamRules().characterAlias(language, +kana, +han, +hangul, +seen);
}

export function profileFlags(tag, clothing, accessory) {
  const api = streamRules();
  let state = 0;
  for (let base = 0;;) {
    const last = tag.length - base <= windowSize;
    const length = last ? tag.length - base : windowSize / 2;
    const units = windowText(api, tag, base, length);
    state = api.characterProfileTag(units.byteOffset, length, +clothing, +accessory, state, +last);
    if (last) return state;
    base += length;
  }
}

export function qualifiedCharacter(value) {
  const api = streamRules(), name = String(value);
  let state = 0;
  for (let base = 0; base < name.length; base += windowSize) {
    const units = windowText(api, name, base, Math.min(windowSize, name.length - base));
    state = api.characterQualified(units.byteOffset, units.length, state);
  }
  return state === 3;
}

// Only the standalone classifier enrichment command can parse a CSV from
// source before the first native build. Emit the same window events without
// loading a substitute module or weakening the collector's startup checks.
function sourceEvents(csv, base, length, quoted, units) {
  let n = 0, i = 0;
  for (; i < length; i++) {
    const c = csv[base + i], next = csv[base + i + 1];
    const kind = c === '"' ? (quoted && next === '"' ? 2 : 1) : quoted ? 0 :
      c === ',' ? 3 : c === '\n' ? 4 : c === '\r' ? (next === '\n' ? 5 : 4) : 0;
    if (kind) units[n++] = (i << 3) | kind;
    if (kind === 1) quoted ^= 1;
    if (kind === 2 || kind === 5) i++;
  }
  return (n << 2) | (i > length ? 2 : 0) | quoted;
}

// Alias and enrichment tables trim cells and accept a partial final quote.
export function* collectionCsvRows(csv, mode = 'aliases') {
  const api = streamRules(mode === 'standalone');
  const source = api ? undefined : new Uint16Array(windowSize);
  let row = [], cell = '', quoted = 0, start = 0;
  for (let base = 0; base < csv.length;) {
    const length = Math.min(windowSize, csv.length - base);
    const units = api ? windowText(api, csv, base, length) : source;
    const scan = api ? api.characterCsv(units.byteOffset, length, quoted, csv.charCodeAt(base + length))
      : sourceEvents(csv, base, length, quoted, units);
    quoted = scan & 1;
    // A paused iterator may be interleaved with another scan or a profile.
    const events = units.slice(0, scan >>> 2);
    for (const event of events) {
      const index = base + (event >>> 3), kind = event & 7;
      cell += csv.slice(start, index);
      start = index + (kind === 2 || kind === 5 ? 2 : 1);
      if (kind === 2) cell += '"';
      if (kind >= 3) {
        row.push(cell.trim());
        cell = '';
        if (kind >= 4) {
          if (row.some(Boolean)) yield row;
          row = [];
        }
      }
    }
    base += length + ((scan >>> 1) & 1);
  }
  cell += csv.slice(start);
  if (cell || row.length) {
    row.push(cell.trim());
    if (row.some(Boolean)) yield row;
  }
}
