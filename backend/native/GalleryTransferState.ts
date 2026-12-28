import type { GalleryTransferJournal } from '../GalleryTransferJournal';
import { runBlood } from './BloodSession';
import { generationRules } from './GenerationRules';

type Progress = {
  totalUnits: number;
  completedUnits: number;
  phase?: string;
  currentPath?: string;
  fileBytes?: number;
  fileTotalBytes?: number;
  lastProgressAt?: number;
};

type Outcome = { path: string; success: boolean; newPath?: string; error?: string; isDirectory?: boolean; size?: number };
type Settlement = { progress: Progress; results: Outcome[]; confirmed: number };
type Job = Progress & {
  id: string;
  status: 'running' | 'completed' | 'failed';
  cancelRequested?: boolean;
  results: Outcome[];
};
type Transition = { patch: Partial<Pick<Job, 'status' | 'phase'>> & { error?: string; finishedAt?: number } };
type UndoPlan = { reuse: string; pending: number[]; undonePaths: string[] };

function snapshot(job?: Progress) {
  if (!job) return {};
  const { phase, totalUnits, completedUnits, lastProgressAt, currentPath, fileBytes, fileTotalBytes } = job;
  return { phase, totalUnits, completedUnits, lastProgressAt, currentPath, fileBytes, fileTotalBytes };
}

// The worker emits one event per file and per copy chunk. Batch those events
// off the hot callback path. At most one native progress request is in flight
// per job. A late response cannot change the phase after close().
export function trackTransferProgress(job: Progress & { status?: string }, owns = () => true,
  reduce = (input: { job: ReturnType<typeof snapshot>; events: unknown[]; now: number }) =>
    runBlood<Progress>('transfer-state', { action: 'progress', ...input })) {
  let events: unknown[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: unknown[] | undefined;
  let closed = false;
  const schedule = () => {
    if (closed || timer || pending || !events.length) return;
    timer = setTimeout(async () => {
      timer = undefined;
      pending = events;
      events = [];
      try {
        const { phase, completedUnits, totalUnits, lastProgressAt } = job;
        const current = () => generationRules().galleryProgressGate(
          +closed, +owns(), +(job.status === undefined || job.status === 'running'),
          +(job.phase === undefined || job.phase === 'preparing' || job.phase === 'transferring'),
          +(job.phase === phase), +(job.totalUnits === totalUnits && job.completedUnits === completedUnits),
          +(job.lastProgressAt === lastProgressAt));
        if (!current()) return;
        const patch = await reduce({ job: snapshot(job), events: pending, now: Date.now() });
        if (current()) Object.assign(job, patch);
      } catch {
        // A missed progress update must not lose the actual worker result.
      } finally {
        pending = undefined;
        schedule();
      }
    }, 50);
  };
  return {
    onProgress(event: unknown) {
      if (closed) return;
      // Keep the start and newest cumulative reading when the worker sends
      // a burst faster than the event loop can display.
      if (events.length >= 1024) events[1023] = event;
      else events.push(event);
      schedule();
    },
    close() {
      closed = true;
      clearTimeout(timer);
      return pending ? pending.concat(events) : events;
    },
  };
}

export async function settleGalleryTransfer(
  paths: string[], invalid: string[], execution: { results?: unknown; totalUnits?: number } | null,
  job?: Progress, events: unknown[] = [],
) {
  try {
    return await runBlood<Settlement>('transfer-state', {
      action: 'settle', paths, invalid, job: snapshot(job), events, now: Date.now(),
      units: Number.isFinite(execution?.totalUnits) ? execution!.totalUnits : 0,
      replies: Array.isArray(execution?.results) ? execution.results : [],
    });
  } catch (cause) {
    throw new Error('Unable to confirm transfer results. Check source and destination before retrying. Files may already have transferred.', { cause });
  }
}

export async function galleryIndexDecision(action: 'reconcile' | 'indexed', job: Job) {
  const { status, phase, cancelRequested } = job;
  const { patch } = await runBlood<Transition>('transfer-state', { action, job: { status, phase, cancelRequested } });
  return patch;
}

export function planGalleryUndo<T extends Job, P extends Job>(job: T, previous?: P | null) {
  return runBlood<UndoPlan>('transfer-state', { action: 'undo', job, previous });
}

// Share one read + interruption write across status, reconcile and undo.
// A second reader must never write stale recovery state over a resumed job.
export function createGalleryRecovery(journal: GalleryTransferJournal) {
  const reads = new Map<string, Promise<Job | null>>();
  async function recover(id: string) {
    const record = await journal.read(id);
    if (!record) return null;
    const { patch } = await runBlood<Transition>('transfer-state', {
      action: 'recover', id, job: record, now: Date.now(),
    });
    const job = Object.assign(record, patch) as Job;
    if (patch.status) await journal.save(job);
    return job;
  }
  return (id: string) => {
    let read = reads.get(id);
    if (!read) {
      read = recover(id).finally(() => reads.delete(id));
      reads.set(id, read);
    }
    return read;
  };
}
