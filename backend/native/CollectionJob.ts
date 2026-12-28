import { open, rename, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { generationRules } from './GenerationRules';

type Controls = { paused: boolean; stopRequested: boolean; ratePercent: number };
type Job = Controls & {
  controlPath: string;
  status: string;
  running: boolean;
};
type Publisher = (path: string, controls: Controls) => Promise<void>;

export function createCollectionControl(path: string, ratePercent: number) {
  return publishControl(path, { paused: false, stopRequested: false, ratePercent }, true);
}

async function publishControl(path: string, snapshot: Controls, create = false) {
  const temporary = create ? path : path + '.' + randomUUID() + '.tmp';
  const handle = await open(temporary, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(JSON.stringify(snapshot), 'utf8');
    } finally {
      await handle.close();
    }
    if (!create) await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

// One writer per job. An unrelated collection can still accept controls
// during slow I/O. A failed write neither changes memory nor poisons the tail.
const writes = new WeakMap<Job, Promise<void>>();
const actions = ['', 'pause', 'resume', 'stop', 'speed'];
export function controlCollection(job: Job, action: string, rate: unknown, publish: Publisher = publishControl) {
  const result = (writes.get(job) ?? Promise.resolve()).then(async () => {
    const code = generationRules().forgeJobControl(+job.running, +job.stopRequested,
      actions.indexOf(action), action === 'speed' ? Number(rate) : 0);
    if (code === 4) return 'invalid';
    if (code === 5) return 'rate';
    if (!code) return 'unchanged';
    const snapshot: Controls = {
      paused: code >= 10 ? job.paused : code === 1,
      stopRequested: code === 3,
      ratePercent: code >= 10 ? code : job.ratePercent,
    };
    await publish(job.controlPath, snapshot);
    if (!job.running) return 'unchanged';
    Object.assign(job, snapshot);
    if (code === 1) job.status = 'paused';
    if (code === 2) job.status = 'running';
    if (code === 3) {
      job.status = 'stopping';
      return 'stop';
    }
    return 'updated';
  });
  const release = () => { if (writes.get(job) === tail) writes.delete(job); };
  const tail = result.then(release, release);
  writes.set(job, tail);
  return result;
}

export async function drainCollectionControls(job: Job) {
  let write: Promise<void> | undefined;
  while ((write = writes.get(job))) await write;
}

type RecordTime = { running: boolean; startedAt: number };
export function latestCollection<T extends RecordTime>(jobs: Iterable<T>): T | undefined {
  const api = generationRules();
  let selected: T | undefined;
  for (const job of jobs) {
    if (!selected || api.forgeJobNewer(+job.running, job.startedAt, +selected.running, selected.startedAt)) {
      selected = job;
    }
  }
  return selected;
}

export function collectionResult(code: number, stopped: boolean, transform: boolean) {
  const bits = generationRules().forgeJobResult(code, +stopped, +transform);
  return { status: (['failed', 'completed', 'stopped', 'failed'] as const)[bits & 3], transform: !!(bits & 4) };
}
