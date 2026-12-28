import { isAbsolute } from 'node:path';
import { generationRules } from './GenerationRules';

type Lifetime = { id: string; status: string; finishedAt?: number };
type Result = { path: string; success: boolean; newPath?: string };
type Report = Lifetime & {
  phase?: string; fileBytes?: number; fileTotalBytes?: number; lastProgressAt?: number;
  transferMode?: string; destination: string; paths: string[]; currentPath: string;
  totalUnits: number; completedUnits: number; error?: string; results: Result[]; startedAt: number;
};
type Timer = (callback: () => void, delay: number) => void;

// Every terminal publication (including a replacement undo record) gets a
// distinct lease. Timers retain only its id and token, never a result array.
export function galleryJobCache<T extends Lifetime>(jobs: Map<string, T>, ttl: number,
  clock: () => number = () => Date.now(), later: Timer = (callback, delay) => { setTimeout(callback, delay); }) {
  const leases = new WeakMap<T, symbol>();
  function inspect(id: string, lease?: symbol): T | undefined {
    const job = jobs.get(id);
    if (!job) return;
    const action = generationRules().galleryJobRetention(
      +(lease !== undefined), +(lease === undefined || leases.get(job) === lease),
      +(job.status === 'running'), job.finishedAt ?? 0, clock(), ttl);
    if (action < 0) {
      jobs.delete(id);
      return;
    }
    if (action > 0 && lease) arm(id, lease, action);
    return job;
  }
  function arm(id: string, lease: symbol, delay: number) {
    later(() => { inspect(id, lease); }, delay);
  }
  return {
    finish(job: T) {
      if (jobs.get(job.id) !== job) return;
      const lease = Symbol();
      leases.set(job, lease);
      inspect(job.id, lease);
    },
    get(id: string) { return inspect(id); },
  };
}

type ModelReport = Report & { mode: 'move' | 'copy'; confirmed: number; successfulPaths: number };

export function modelTransferReport(job: ModelReport, initial = false) {
  // Explicit projection keeps worker items and absolute destination paths private.
  const { id, mode, status, destination, totalUnits, completedUnits, currentPath, startedAt } = job;
  const totalPaths = job.paths.length;
  const summary = {
    id, jobId: id, mode, status, destination, totalPaths, totalUnits, completedUnits, currentPath, startedAt,
  };
  if (initial) return { ...summary, percent: 0 };
  const rules = generationRules();
  return {
    ...summary, percent: rules.galleryJobPercent(completedUnits, totalUnits),
    error: job.error, results: job.results, finishedAt: job.finishedAt,
    [mode === 'move' ? 'moved' : 'copied']: job.confirmed,
    successfulPaths: job.successfulPaths,
    failedPaths: rules.modelTransferFailures(+(status === 'running'), totalPaths, job.successfulPaths),
  };
}

export async function galleryJobStatus<T extends Report>(
  kind: 'move' | 'copy', url: URL, cache: { get(id: string): T | undefined },
  archive: (id: string) => Promise<T | null>, normalize: (value: string) => string,
) {
  const id = (url.searchParams.get('jobId') || '').trim();
  const moving = kind === 'move';
  if (!id) return { status: 400, body: { error: 'jobId required' } };
  let job: T | null | undefined = cache.get(id);
  if (!job) {
    const recovered = await archive(id);
    // A reconcile or undo can publish a newer owner during the journal read.
    job = cache.get(id) ?? recovered;
  }
  if (!job) return { status: 404, body: { error: moving ? 'Move job not found' : 'Copy job not found' } };

  // Client path projection is request-specific. Never cache it on the job
  // or mutate the journal rows. Count successes in this required pass.
  let confirmed = 0;
  const results = job.results.map(row => {
    if (row.success) ++confirmed;
    const entry = { ...row };
    if (isAbsolute(row.path)) entry.path = normalize(row.path);
    if (row.newPath) entry.newPath = normalize(row.newPath);
    return entry;
  });
  const percent = generationRules().galleryJobPercent(job.completedUnits, job.totalUnits);
  return { status: 200, body: {
    success: true,
    job: {
      id: job.id, status: job.status, phase: job.phase,
      fileBytes: job.fileBytes, fileTotalBytes: job.fileTotalBytes, lastProgressAt: job.lastProgressAt,
      ...(moving ? { transferMode: job.transferMode } : {}),
      destination: normalize(job.destination), totalPaths: job.paths.length,
      totalUnits: job.totalUnits, completedUnits: job.completedUnits, percent,
      currentPath: job.currentPath, error: job.error,
      ...(moving ? { moved: confirmed } : { copied: confirmed }),
      results, startedAt: job.startedAt, finishedAt: job.finishedAt,
    },
  } };
}
