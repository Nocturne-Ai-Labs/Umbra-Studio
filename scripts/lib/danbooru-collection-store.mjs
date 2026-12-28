import { collectionBatch, collectionStorage, createCollectionQueue } from './danbooru-native.mjs';
import { basename, dirname, join, resolve } from 'node:path';
import { CHARACTER_PROFILE_POLICY } from './danbooru-character-profile.mjs';

export function collectionPolicy(options) {
  return JSON.stringify({ version: 2, exportOrder: 'copyright-asc-post-count-desc-name-asc', limit: Number.isFinite(options.limit) ? options.limit : 'all',
    profilePolicy: CHARACTER_PROFILE_POLICY,
    catalogCategories: [1, 3, 4],
    minTagPosts: options.minTagPosts, minCharacterPosts: options.minCharacterPosts,
    postSample: options.postSample, maxAttributes: options.maxAttributes, minFrequency: options.minFrequency,
    postFilter: String(options.postFilter || '').replaceAll(',', ' ').trim().split(/\s+/).sort().join(' '),
    outputLanguage: options.outputLanguage, removeUnderscores: options.removeUnderscores });
}

const payload = row => JSON.stringify(Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'options')));

export function characterSampleCacheFile(outFile) {
  const outputDir = dirname(outFile);
  // Umbra's character and combined CSV folders share source metadata samples.
  // Arbitrary CLI destinations keep their cache beside their own output.
  const cacheDir = ['characters', 'character tags'].includes(basename(outputDir).toLowerCase()) && basename(dirname(outputDir)).toLowerCase() === 'csv'
    ? join(dirname(outputDir), 'tags') : outputDir;
  return join(cacheDir, '.collection-state', 'character-samples.sqlite');
}

const record = row => ({ tag: row.tag, payload: payload(row) });

// No SQLite handles are exposed to JavaScript. Opening explicitly lets the
// CLI validate resume settings before any discovery or checkpoint write.
export class CollectionStore {
  static async open(file, policy, resume) {
    const store = new CollectionStore(file, policy, resume);
    await store.ready;
    return store;
  }
  constructor(file, policy, resume) {
    this.path = resolve(file);
    this.policy = policy;
    this.ready = collectionStorage({ action: 'openStore', path: this.path, policy, resume: !!resume });
    this.commit = createCollectionQueue(rows => this.run('completeRows', { records: JSON.stringify(rows) }));
  }
  async run(action, fields) {
    await this.ready;
    if (this.closed) throw new Error('The collection store is closed.');
    return collectionStorage({ action, path: this.path, policy: this.policy, ...fields });
  }
  async meta(key) { return (await this.run('meta', { key })) ?? undefined; }
  setMeta(key, value) { return this.run('setMeta', { key, value: String(value) }); }
  async cursor(category) {
    const value = await this.run('cursor', { key: String(category) });
    return value == null ? null : JSON.parse(value);
  }
  recordPage(category, rows, cursor) {
    return this.run('recordPage', { key: String(category), records: JSON.stringify(rows.map(record)), value: JSON.stringify(cursor) });
  }
  async rows(kind, options) {
    const rows = [];
    let after = 0;
    for (;;) {
      const page = await this.run('rows', { key: kind, after });
      for (const [id, value] of page) {
        after = id;
        rows.push({ ...JSON.parse(value), options });
      }
      if (page.length < 1024) return rows;
    }
  }
  beginBatch(rows, batch) {
    return this.run('beginBatch', { records: JSON.stringify(rows.map(row => row.tag)), batch });
  }
  completeRow(row) { return this.commit(record(row)); }
  completeBatch(rows, batch) {
    return this.run('completeBatch', { records: JSON.stringify(rows.map(record)), batch });
  }
  // The production collector awaits every individual profile commit. Only
  // ordinary entries remain to finalize. Never retransmit 50k full profiles.
  completeSavedBatch(rows, batch) {
    return this.run('finishSaved', { records: JSON.stringify(rows.map(row => row.tag)), batch });
  }
  close() { this.closed = true; }
}

export class CharacterSampleCache {
  static async open(file) {
    const cache = new CharacterSampleCache(file);
    await cache.ready;
    return cache;
  }
  constructor(file) {
    this.path = resolve(file);
    this.ready = collectionStorage({ action: 'openCache', path: this.path, value: String(Date.now()) }, 'samples');
    this.read = createCollectionQueue(rows => this.run('cacheGet', rows), 8);
    this.write = createCollectionQueue(rows => this.run('cachePut', rows), 8);
  }
  async run(action, rows) {
    await this.ready;
    if (this.closed) throw new Error('The sample cache is closed.');
    return collectionStorage({ action, path: this.path, records: JSON.stringify(rows) }, 'samples');
  }
  key(character, filter, limit) { return JSON.stringify([1, character, filter.trim().split(/\s+/).sort().join(' '), limit]); }
  async get(character, filter, limit, now = Date.now()) {
    const value = await this.read({ key: this.key(character, filter, limit), now });
    return value == null ? null : JSON.parse(value);
  }
  async put(character, filter, limit, posts, now = Date.now()) {
    if (!Array.isArray(posts)) throw new Error('Only successful post arrays can be cached.');
    const metadata = posts.map(({ id, rating, tag_string_general, tag_string_character, tag_string_copyright }) => ({ id, rating, tag_string_general, tag_string_character, tag_string_copyright }));
    await this.write({ key: this.key(character, filter, limit), now, payload: JSON.stringify(metadata) });
  }
  close() { this.closed = true; }
}

function mergeRequest(posts, limit = posts.length) {
  limit = Math.max(0, Math.min(posts.length, Math.trunc(Number(limit)) || 0));
  return { action: 'merge', limit, posts: posts.map(post => {
    const number = Number(post.id);
    return { number: Number.isSafeInteger(number) && number > 0 ? number : 0 };
  }) };
}
export async function mergeSamples(local, live, limit) {
  const posts = [...live, ...local];
  return (await collectionBatch(mergeRequest(posts, limit))).map(i => posts[i]);
}
