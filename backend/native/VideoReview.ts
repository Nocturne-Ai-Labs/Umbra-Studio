import { runBlood } from './BloodSession';

type Generation = {
  mediaType?: string; outputOwner?: string; video?: unknown;
  negativePrompt: string; officialWorkflow?: { captureId?: string };
};
type Output = {
  id: string; name: string; path: string; mediaKind: string; type: 'image' | 'video' | 'audio' | 'file';
};
type Row = {
  version: 1; id: string; requestId: string; promptIndex: number; promptId: string;
  prompt: string; negativePrompt: string; status: 'pending' | 'submitting' | 'running' | 'completed'
    | 'canceled' | 'interrupted' | 'failed';
  error: string; apiWorkflowId: string; apiWorkflowName: string; outputs: Output[];
  createdAt: number; updatedAt: number; startedAt?: number; completedAt?: number;
};
type Change = { order: number[]; record: boolean };
type Update<G> = Omit<Row, 'version' | 'id' | 'negativePrompt' | 'outputs' | 'error'> & {
  generation: G; error?: string; outputs?: unknown[]; append?: boolean;
};
export type VideoReviewJob<G> = Row & { generation: G };

function descriptor(generation: Generation) {
  return {
    mediaType: generation.mediaType, owner: generation.outputOwner, hasVideo: !!generation.video,
    fallbackNegative: generation.negativePrompt,
  };
}

function outputs(raw: unknown) {
  if (!Array.isArray(raw)) return undefined;
  return raw.map(value => value && typeof value === 'object' ? {
    id: value.id, name: value.name, filename: value.filename, path: value.path, fullpath: value.fullpath,
    fullPath: value.fullPath, mediaKind: value.mediaKind, kind: value.kind,
  } : null);
}

const windows = process.platform === 'win32';

// Queue admission, refresh, extended output append, delete and clear all use
// the same serial lane. No asynchronous plan can commit against stale indexes.
// Generation settings remain on the host and are shared by immutable snapshots.
export class VideoReviewHistory<G extends Generation> {
  private jobs: VideoReviewJob<G>[] = [];
  private tail = Promise.resolve();

  private serial<T>(apply: () => Promise<T>) {
    const next = this.tail.then(apply);
    this.tail = next.then(() => {}, () => {});
    return next;
  }

  snapshot() { return this.jobs.slice(); }

  load(document: unknown, normalize: (generation: unknown) => G, now = Date.now()) {
    return this.serial(async () => {
      const entries = (document as { jobs?: unknown } | null)?.jobs;
      const source = Array.isArray(entries) ? entries : Array.isArray(document) ? document : [];
      const settings: G[] = [];
      const rows = source.map((value, index) => {
        if (!value || typeof value !== 'object' || !String(value.requestId || '').trim()) return null;
        const generation = settings[index] = normalize(value.generation);
        const { requestId, promptIndex, promptId, prompt, negativePrompt, status, error,
          apiWorkflowId, apiWorkflowName, createdAt, updatedAt, startedAt, completedAt } = value;
        return { requestId, promptIndex, promptId, prompt, negativePrompt, status, error,
          apiWorkflowId, apiWorkflowName, createdAt, updatedAt, startedAt, completedAt,
          ...descriptor(generation), outputs: outputs(value.outputs) };
      });
      const result = await runBlood<Array<{ index: number; job: Row }>>('review-flow',
        { action: 'video-load', now, windows, rows });
      this.jobs = result.map(({ index, job }) => ({ ...job, generation: settings[index] }));
    });
  }

  upsert(update: Update<G>, now = Date.now()) {
    const { generation, ...fields } = update;
    const entry = { ...fields, ...descriptor(generation), outputs: outputs(fields.outputs),
      capture: !!generation.officialWorkflow?.captureId };
    return this.serial(async () => {
      const current = this.jobs.find(row =>
        row.requestId.trim() === update.requestId.trim() && row.promptIndex === update.promptIndex);
      const prior = current && {
        promptId: current.promptId, createdAt: current.createdAt, startedAt: current.startedAt,
        completedAt: current.completedAt, outputs: current.outputs,
      };
      const result = await runBlood<Change & { job: Row }>('review-flow', {
        action: 'video-upsert', windows, now, entry: { ...entry, prior },
        rows: this.jobs.map(({ id, createdAt }) => ({ id, createdAt })),
      });
      const next = { ...result.job, generation };
      this.jobs = result.order.map(index => index === this.jobs.length ? next : this.jobs[index]);
      return result.record ? next : null;
    });
  }

  list(limit: unknown) {
    return this.serial(async () => {
      const result = await runBlood<Change>('review-flow', {
        action: 'video-list', limit, rows: this.jobs.map(({ id }) => ({ id })),
      });
      return result.order.map(index => this.jobs[index]);
    });
  }

  remove(action: 'video-remove' | 'video-clear', id?: string) {
    return this.serial(async () => {
      const result = await runBlood<Change>('review-flow', {
        action, id, rows: this.jobs.map(row => ({ id: row.id })),
      });
      const count = this.jobs.length - result.order.length;
      if (count) this.jobs = result.order.map(index => this.jobs[index]);
      return count;
    });
  }
}
