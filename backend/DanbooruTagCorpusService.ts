import { generationRules } from './native/GenerationRules';
import { prepareCorpusBatch, type CorpusBatchInput } from './DanbooruMatrixRank';
import { normalizeTag } from './DanbooruRelatedQuery';
export type { DanbooruRelatedOptions, DanbooruRelatedResult, DanbooruRelatedSuggestion } from './DanbooruRelatedQuery';
import { dirname } from 'path';
import { setTimeout as delay } from 'node:timers/promises';
import { createBloodCore } from './native/BloodCore';
import { bloodRoot, closeBloodLane, runBlood } from './native/BloodSession';
import { studioDatabasePath } from './StudioDatabase';
import type { DanbooruTagClassifierId } from '../shared/danbooru/tagClassifiers';

const TAG_MATRIX_SIZE = 10;
const lifecycle = {
  open: 0, recover: 1, start: 2, current: 3, requireCurrent: 4, pause: 5, ingest: 6, reset: 7,
} as const;

type CorpusRunState = 'empty' | 'running' | 'paused' | 'completed' | 'failed';
type CorpusMode = 'sample' | 'all';

type DanbooruCorpusPost = {
  id?: unknown;
  score?: unknown;
  rating?: unknown;
  created_at?: unknown;
  tag_string_general?: unknown;
  tag_string_character?: unknown;
  tag_string_copyright?: unknown;
};

export type DanbooruCorpusStatus = {
  state: CorpusRunState;
  mode: CorpusMode;
  targetPosts: number;
  availablePosts: number;
  availablePostsCheckedAt: number | null;
  indexedPosts: number;
  scannedPosts: number;
  progress: number;
  minimumScore: number;
  lastPostId: number | null;
  requestCount: number;
  lastBatchSize: number;
  startedAt: number | null;
  updatedAt: number | null;
  completedAt: number | null;
  elapsedMs: number;
  estimatedRemainingMs: number | null;
  databaseBytes: number;
  tagMatrix: DanbooruCorpusTagMatrix;
  error: string;
};

export type DanbooruCorpusTagMatrixTag = {
  tag: string;
  count: number;
  classifiers: DanbooruTagClassifierId[];
  explicit: boolean;
};

export type DanbooruCorpusTagMatrix = {
  updatedAt: number | null;
  sampledPosts: number;
  cursorId: number | null;
  tags: DanbooruCorpusTagMatrixTag[];
  cells: number[][];
  maxPairCount: number;
};

export type DanbooruCorpusStartOptions = {
  targetPosts?: number;
  allPosts?: boolean;
  minimumScore?: number;
  rebuild?: boolean;
  authorization?: string;
  userAgent?: string;
  requestDelayMs?: number;
  requestConcurrency?: number;
};

interface ScanPlan {
  all: boolean;
  score: number;
  target: number;
  delay: number;
  concurrency: number;
  refresh: boolean;
  countQuery: string;
  complete: boolean;
  changes: Record<string, string | number | null>;
  pages: string[];
  window: object;
  wait: number;
}

function emptyTagMatrix(): DanbooruCorpusTagMatrix {
  return { updatedAt: null, sampledPosts: 0, cursorId: null, tags: [], cells: [], maxPairCount: 0 };
}

// Each accessor uses the buffer synchronously. Recreate the typed view so
// allocation by another rule cannot leave us with detached WASM memory.
let corpusPointer: number | undefined;
function corpusBuffer(length: number) {
  const rules = generationRules();
  corpusPointer ??= rules.blood_alloc(124 * 8, 16);
  return new Float64Array(rules.memory.buffer, corpusPointer, length);
}

const states: Array<CorpusRunState | undefined> = [undefined, 'empty', 'running', 'paused', 'completed', 'failed'];
function stateCode(state: string | undefined) {
  if (!state) return 0;
  const index = states.indexOf(state as CorpusRunState);
  return index < 0 ? states.length : index;
}

function parseTagMatrix(value: string): DanbooruCorpusTagMatrix {
  if (!value) return emptyTagMatrix();
  try {
    const parsed = JSON.parse(value) as Partial<DanbooruCorpusTagMatrix>;
    if (!Array.isArray(parsed.tags) || !Array.isArray(parsed.cells)) return emptyTagMatrix();
    const tags = parsed.tags.slice(0, TAG_MATRIX_SIZE).map(entry => ({
      tag: normalizeTag(entry?.tag),
      count: Number(entry?.count),
      classifiers: Array.isArray(entry?.classifiers) ? entry.classifiers : [],
      explicit: entry?.explicit === true,
    })).filter(entry => entry.tag);
    const field = corpusBuffer(124);
    field.set([Number(parsed.updatedAt), Number(parsed.sampledPosts), Number(parsed.cursorId), Number(parsed.maxPairCount)]);
    for (let i = 0; i < tags.length; i++) {
      const row = parsed.cells[i];
      field[4 + i] = tags[i].count;
      field[14 + i] = Array.isArray(row) ? row.length : 0;
      for (let j = 0; j < tags.length; j++) field[24 + i * TAG_MATRIX_SIZE + j] = Number(row?.[j]);
    }
    if (!generationRules().corpusMatrix(field.byteOffset, field.length, tags.length, parsed.cells.length)) {
      return emptyTagMatrix();
    }
    const cells = tags.map((entry, i) => {
      entry.count = field[4 + i];
      const start = 24 + i * TAG_MATRIX_SIZE;
      return Array.from(field.subarray(start, start + tags.length));
    });
    return {
      updatedAt: field[0] || null, sampledPosts: field[1], cursorId: field[2] || null,
      maxPairCount: field[3], tags, cells,
    };
  } catch {
    return emptyTagMatrix();
  }
}

export class DanbooruTagCorpusService {
  readonly databasePath: string;
  private metadata: Record<string, string> = {};
  private initializing?: Promise<void>;
  private abortController: AbortController | null = null;
  private runner: Promise<void> | null = null;
  private starting = false;
  private closed = false;
  private runToken = 0;
  private runFailure: { error: string; updatedAt: number } | null = null;
  private latestTagMatrix = emptyTagMatrix();

  private readonly core: ReturnType<typeof createBloodCore>;
  private indexTail = Promise.resolve();
  private readonly ingestPipe = crypto.randomUUID();
  private resetting = false;

  constructor(userDir: string, private readonly sourceRoot = bloodRoot) {
    this.core = createBloodCore(sourceRoot);
    this.databasePath = studioDatabasePath(dirname(userDir));
  }

  // A token may change at any await, including while a write is queued.
  // Re-check before entering native storage. Always publish committed rows.
  private decision(op: keyof typeof lifecycle, token = this.runToken, signal?: AbortSignal,
    state?: string, indexed = 0) {
    const result = generationRules().corpusLifecycle(lifecycle[op], +this.closed, +(token === this.runToken),
      +!!signal?.aborted, +!!this.runner, +this.starting, +this.resetting, stateCode(state), indexed);
    if (result === -1) throw new Error('The corpus database is closed.');
    if (result === -2) throw new Error('A tag index reset is already in progress.');
    if (result === -3) throw new Error('Tag index is busy.');
    return result;
  }

  async ready() {
    this.decision('open');
    this.initializing ??= this.initialize().catch(error => {
      this.initializing = undefined;
      throw error;
    });
    await this.initializing;
    this.decision('open');
  }

  private async initialize() {
    this.publish(await this.requestMetadata());
    const recovered = this.decision('recover', this.runToken, undefined, this.getMeta('state'));
    if (recovered) await this.setMetaValues({ state: states[recovered]!, updated_at: Date.now() });
  }

  private requestMetadata(changes?: Record<string, string | number | null>) {
    return runBlood<{ metadata: Record<string, string> }>('corpus-meta', {
      directory: dirname(this.databasePath),
      expected: this.getMeta('search_revision'),
      changes: changes ? JSON.stringify(changes) : '',
    }, { sourceRoot: this.sourceRoot, lane: changes ? 'corpus-write' : 'corpus-read' });
  }

  private publish({ metadata }: { metadata: Record<string, string> }) {
    if (metadata.tag_matrix_json !== this.metadata.tag_matrix_json) {
      this.latestTagMatrix = parseTagMatrix(metadata.tag_matrix_json);
    }
    this.metadata = metadata;
  }

  private serializeIndex<T>(action: () => Promise<T>) {
    const result = this.indexTail.then(action);
    this.indexTail = result.then(() => undefined, () => undefined);
    return result;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.runToken++;
    this.abortController?.abort();
  }

  getStatus(): DanbooruCorpusStatus {
    // Read one committed metadata snapshot. The bounded WASM call has no
    // storage or process dependency and recomputes ETA at the polling time.
    const meta = this.metadata;
    const failed = this.runFailure;
    const mode: CorpusMode = meta.corpus_mode === 'sample' ? 'sample' : 'all';
    const field = corpusBuffer(17);
    field.set([
      Number(meta.target_posts), Number(meta.available_posts), Number(meta.available_posts_checked_at),
      Number(meta.indexed_posts), Number(meta.scanned_posts ?? ''), Number(meta.minimum_score),
      Number(meta.last_post_id), Number(meta.request_count), Number(meta.last_batch_size),
      Number(meta.started_at), failed?.updatedAt ?? Number(meta.updated_at), Number(meta.completed_at),
      Number(meta.corpus_bytes), Number(meta.run_started_posts),
    ]);
    const state = generationRules().corpusStatus(
      field.byteOffset, field.length, stateCode(meta.state), +(mode === 'all'), +!!failed, Date.now(),
    );
    return {
      state: states[state] ?? (meta.state as CorpusRunState), mode,
      targetPosts: field[0], availablePosts: field[1], availablePostsCheckedAt: field[2] || null,
      indexedPosts: field[3], scannedPosts: field[4], minimumScore: field[5], lastPostId: field[6] || null,
      requestCount: field[7], lastBatchSize: field[8], startedAt: field[9] || null,
      updatedAt: field[10] || null, completedAt: field[11] || null, databaseBytes: field[12],
      elapsedMs: field[14], estimatedRemainingMs: field[15] < 0 ? null : field[15], progress: field[16],
      tagMatrix: this.latestTagMatrix, error: failed?.error ?? meta.error ?? '',
    };
  }

  private plan(action: string, fields: object, status?: DanbooruCorpusStatus) {
    // Never send the network options, authorization or cached matrix to the planner.
    return runBlood<ScanPlan>('corpus-policy', {
      action, now: Date.now(), ...fields,
      status: status && {
        mode: status.mode, state: status.state, minimumScore: status.minimumScore,
        indexedPosts: status.indexedPosts, scannedPosts: status.scannedPosts, targetPosts: status.targetPosts,
        availablePosts: status.availablePosts, availablePostsCheckedAt: status.availablePostsCheckedAt,
        lastPostId: status.lastPostId, requestCount: status.requestCount,
      },
    }, { sourceRoot: this.sourceRoot });
  }

  async refreshAvailablePostCount(options: {
    minimumScore?: number;
    authorization?: string;
    userAgent?: string;
    force?: boolean;
    signal?: AbortSignal;
  } = {}): Promise<DanbooruCorpusStatus> {
    const token = this.runToken;
    await this.ready();
    // A start or reset owns the count until it publishes the new score.
    if (this.starting || this.resetting || !this.decision('current', token, options.signal)) return this.getStatus();
    const current = this.getStatus();
    const plan = await this.plan('refresh', {
      score: Number(options.minimumScore), cachedScore: Number(this.getMeta('available_posts_minimum_score')),
      force: !!options.force,
    }, current);
    if (!plan.refresh || !this.decision('current', token, options.signal)) return this.getStatus();
    const countBody = await this.fetchPostCount(plan.countQuery, options, options.signal);
    if (!this.decision('requireCurrent', token, options.signal)) return this.getStatus();
    const { changes } = await this.plan('count', { score: plan.score, countBody }, this.getStatus());
    if (!this.decision('requireCurrent', token, options.signal)) return this.getStatus();
    await this.setMetaValues(changes, token, options.signal);
    return this.getStatus();
  }

  private fetchPostCount(query: string, options: DanbooruCorpusStartOptions, signal?: AbortSignal) {
    return this.fetchPayload(
      'https://danbooru.donmai.us/counts/posts.json' + query,
      this.headers(options, 'corpus count'), 'post-count', signal,
    );
  }

  shouldRefreshAvailablePostCount(status = this.getStatus()): boolean {
    return !!generationRules().corpusRefresh(status.availablePosts, status.availablePostsCheckedAt ?? 0, Date.now());
  }

  async start(options: DanbooruCorpusStartOptions = {}): Promise<DanbooruCorpusStatus> {
    const before = this.runToken;
    await this.ready();
    if (!this.decision('start', before)) return this.getStatus();
    if (options.rebuild) {
      const reset = this.reset();
      const token = this.runToken;
      await reset;
      if (!this.decision('requireCurrent', token)) return this.getStatus();
    } else this.decision('open');
    const token = ++this.runToken;
    const controller = new AbortController();
    this.starting = true;
    this.abortController = controller;
    try {
      return await this.startBuild(options, token, controller);
    } catch (error) {
      if (!this.decision('requireCurrent', token, controller.signal)) return this.getStatus();
      throw error;
    } finally {
      if (this.runToken === token) {
        this.starting = false;
        if (!this.runner) this.abortController = null;
      }
    }
  }

  private async startBuild(options: DanbooruCorpusStartOptions, token: number, controller: AbortController): Promise<DanbooruCorpusStatus> {
    const fields = {
      all: typeof options.allPosts === 'boolean' ? options.allPosts : undefined,
      score: Number(options.minimumScore), target: Number(options.targetPosts),
      delay: Number(options.requestDelayMs), concurrency: Number(options.requestConcurrency),
    };
    // Previously queued imports must be visible to the first scan window.
    await this.indexTail;
    if (!this.decision('current', token, controller.signal)) return this.getStatus();
    let plan = await this.plan('begin', {
      ...fields, cachedScore: Number(this.getMeta('available_posts_minimum_score')),
    }, this.getStatus());
    if (!this.decision('current', token, controller.signal)) return this.getStatus();
    if (plan.refresh) {
      const countBody = await this.fetchPostCount(plan.countQuery, options, controller.signal);
      if (!this.decision('requireCurrent', token, controller.signal)) return this.getStatus();
      plan = await this.plan('begin-count', { ...fields, all: plan.all, score: plan.score, countBody }, this.getStatus());
    }
    await this.setMetaValues(plan.changes, token);
    if (!this.decision('current', token, controller.signal)) return this.getStatus();
    this.runFailure = null;
    if (plan.complete) return this.getStatus();
    const headers = this.headers(options, 'corpus');
    this.runner = this.runCorpusBuild(plan, headers, controller.signal, token).finally(() => {
      controller.abort();
      if (this.runToken === token) {
        this.runner = null;
        this.abortController = null;
      }
    });

    return this.getStatus();
  }

  async pause(): Promise<DanbooruCorpusStatus> {
    const token = ++this.runToken;
    this.abortController?.abort();
    this.abortController = null;
    this.runner = null;
    this.starting = false;
    await this.ready();
    await this.indexTail;
    const snapshot = this.getStatus();
    const next = this.decision('pause', token, undefined, snapshot.state, snapshot.indexedPosts);
    if (next) {
      try {
        await this.setMetaValues({ state: states[next]!, updated_at: Date.now() }, token);
      } catch (error) {
        await this.recordRunFailure(error, token);
        throw error;
      }
    }
    return this.getStatus();
  }

  async reset(): Promise<DanbooruCorpusStatus> {
    this.decision('reset');
    this.resetting = true;
    try {
      await this.pause();
      await this.serializeIndex(async () => {
        this.decision('open');
        this.publish(await this.core.resetCorpus(dirname(this.databasePath), this.getMeta('search_revision')));
        this.runFailure = null;
      });
      return this.getStatus();
    } finally { this.resetting = false; }
  }

  async ingestPosts(posts: DanbooruCorpusPost[]) {
    const token = this.runToken;
    await this.ready();
    this.decision('ingest');
    // Snapshot the public JS import's selected fields and coercions.
    // Network pages travel as raw text to the native scanner instead.
    const page = posts.map(post => ({
      id: typeof post?.id === 'number' || typeof post?.id === 'string' ? Number(post.id) : null,
      score: Number(post?.score),
      rating: String(post?.rating || ''),
      created_at: String(post?.created_at || ''),
      tag_string_general: String(post?.tag_string_general || ''),
      tag_string_character: typeof post?.tag_string_character === 'string' ? post.tag_string_character : null,
      tag_string_copyright: String(post?.tag_string_copyright || ''),
    }));
    const { inserted, lastPostId } = await this.ingestBatch({ posts: page }, token);
    return { inserted, lastPostId };
  }

  private async ingestBatch(input: CorpusBatchInput, token: number) {
    const canceled = { inserted: 0, lastPostId: null, complete: false };
    return this.serializeIndex(async () => {
      // The input is snapshotted and this page owns its place in the queue.
      // Let interactive reads run before encoding a full import page.
      if ('payloads' in input || generationRules().corpusMatrixWork(input.posts.length, 0)) await delay(0);
      if (!this.decision('current', token)) return canceled;
      // Own the pipe until confirmation or cancellation. A fresh worker
      // cannot accept an orphaned confirmation, and no write is replayed.
      const options = { sourceRoot: this.sourceRoot, lane: this.ingestPipe };
      const revision = crypto.randomUUID();
      let committed = false;
      try {
        const prepared = await prepareCorpusBatch({
          directory: dirname(this.databasePath), expected: this.getMeta('search_revision'), revision, ...input,
        }, options, () => !this.decision('current', token));
        if (!prepared) return canceled;
        // Last cancellation point before approving the atomic write.
        await delay(0);
        if (!this.decision('current', token)) return canceled;
        const result = await runBlood<{ inserted?: number; metadata: Record<string, string> }>('corpus-ingest', {
          revision, updatedAt: Date.now(),
        }, { ...options, timeoutMs: 120_000 });
        committed = true;
        this.publish(result);
        return { inserted: result.inserted ?? 0, lastPostId: prepared.lastPostId, complete: prepared.complete };
      } finally {
        if (!committed) await closeBloodLane('corpus-ingest', this.ingestPipe, this.sourceRoot);
      }
    });
  }

  private getMeta(key: string): string {
    return this.metadata[key] ?? '';
  }

  private async setMetaValues(values: Record<string, string | number | null>, token = this.runToken, signal?: AbortSignal) {
    await this.serializeIndex(async () => {
      if (!this.decision('current', token, signal)) return;
      this.publish(await this.requestMetadata(values));
    });
  }

  private async recordRunFailure(error: unknown, token: number) {
    if (!this.decision('current', token)) return;
    const failure = this.runFailure = {
      error: error instanceof Error ? error.message : 'Danbooru corpus build failed.',
      updatedAt: Date.now(),
    };
    try {
      await this.setMetaValues({ state: 'failed', error: failure.error, updated_at: failure.updatedAt }, token);
    } catch (persistError) {
      // A storage failure must not hide the stopped runner behind stale database status.
      failure.error += ` Could not save the failure status: ${persistError instanceof Error ? persistError.message : String(persistError)}`;
    }
  }

  private headers(options: DanbooruCorpusStartOptions, kind: string) {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': String(options.userAgent || `UmbraStudio/1.0 (Data Forge ${kind})`).trim(),
    };
    if (options.authorization) headers.Authorization = String(options.authorization).trim();
    return headers;
  }

  private async runCorpusBuild(plan: ScanPlan, headers: Record<string, string>, signal: AbortSignal, token: number) {
    const current = () => this.decision('current', token, signal);
    const { all, score, target, concurrency } = plan;
    const fields = { all, score, target, concurrency };
    try {
      let page = plan;
      while (current()) {
        const payloads = await Promise.all(page.pages.map(query =>
          this.fetchPayload('https://danbooru.donmai.us/posts.json?' + query, headers, 'corpus', signal)));
        if (!current()) return;
        const batch = await this.ingestBatch({ window: page.window, payloads }, token);
        if (!current() || batch.complete) return;
        page = await this.plan('pages', fields, this.getStatus());
        if (!current()) return;
        if (page.complete) {
          await this.setMetaValues(page.changes, token);
          return;
        }
        await delay(plan.delay, undefined, { signal });
      }
    } catch (error) {
      if (!current()) return;
      await this.recordRunFailure(error, token);
    }
  }

  private async fetchPayload(url: string, headers: Record<string, string>, kind: 'corpus' | 'post-count', signal?: AbortSignal): Promise<string> {
    const cancel = signal ?? new AbortController().signal;
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(url, { headers, signal: AbortSignal.any([cancel, AbortSignal.timeout(30_000)]) });
      if (response.ok) return response.text();
      const body = await response.text().catch(() => '');
      const { wait } = await this.plan('retry', {
        response: response.status, attempt, retryAfter: response.headers.get('retry-after') ?? '',
      });
      if (!wait) throw new Error('Danbooru ' + kind + ' request failed: ' + response.status + (body ? ' ' + body.slice(0, 160) : ''));
      await delay(wait, undefined, { signal: cancel });
    }
  }
}
