import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { replaceCanvasFile, type CanvasReplacementHooks } from '../CanvasPublication';
import type { UmbraUiInpaintJob as Job } from '../UmbraUiInpaintService';
import type { InpaintTicket } from './InpaintTools';
import { inpaintPhase } from './InpaintJob';
import { stageCanvasFile } from './CanvasTransfer';
import { runBlood } from './BloodSession';

type StoredJob = Job & { _umbraInpaintTicket?: InpaintTicket | null };
type StoredLedger = { etag: string; ledger: { version: number; jobs: StoredJob[] } };

export function cloneJob(job: Job): Job {
  return {
    ...job,
    items: job.items.map(item => ({ ...item, outputs: item.outputs.map(output => ({ ...output })) })),
  };
}

// Preserve extension fields and large prompts in Blood. A live sample's
// output array is replaced exactly once, on reservation. Legacy receipts
// still in their original arrays stay byte-for-byte on disk.
function mutableFields(job: Job, originals: WeakSet<Job['items'][number]['outputs']>) {
  const { id, status, cancelRequested, cancelError, total, completed, failed, updatedAt } = job;
  return {
    id, status, cancelRequested, cancelError, total, completed, failed, updatedAt,
    items: job.items.map(({ ppuid, status, promptId, error, outputs }) => ({
      ppuid, status, promptId, error,
      outputs: originals.has(outputs) ? undefined : outputs.map(output => ({ ...output })),
    })),
  };
}

type Snapshot = Job | ReturnType<typeof mutableFields>;

export class InpaintLedger {
  private readonly path: string;
  private readonly stored = new Set<string>();
  private readonly originals = new WeakSet<Job['items'][number]['outputs']>();
  private readonly dirty = new Map<string, Snapshot | null>();
  private nextOrder: Job[] = [];
  private appliedOrder?: Job[];
  private revision = '';
  private scheduled = false;
  private tail = Promise.resolve();
  private backupFields?: Record<string, unknown>;

  constructor(path: string, private readonly tickets: Map<string, InpaintTicket>,
    private readonly hooks?: CanvasReplacementHooks) {
    this.path = resolve(path);
  }

  async load() {
    const { etag, ledger } = await runBlood<StoredLedger>('inpaint-ledger', { action: 'load', path: this.path });
    this.revision = etag;
    if (this.hooks?.forceBackupPath) {
      const { jobs, ...fields } = ledger;
      this.backupFields = fields;
    }
    for (const job of ledger.jobs) {
      const ticket = job._umbraInpaintTicket;
      delete job._umbraInpaintTicket;
      if (ticket?.job === job.id && inpaintPhase(job) === 0) this.tickets.set(job.id, ticket);
      this.stored.add(job.id);
      for (const item of job.items) this.originals.add(item.outputs);
    }
    return ledger.jobs;
  }

  // Keep at most one scheduled follow-up while the native writer is busy.
  // Retain unacknowledged changes on failure. An acknowledgement clears
  // only the precise snapshot sent, never a later update to the same job.
  enqueue(changed: Job[], removed: string[], ordered: Job[]) {
    for (const job of changed) {
      const record = this.stored.has(job.id) ? mutableFields(job, this.originals) : cloneJob(job);
      const ticket = this.tickets.get(job.id);
      if (ticket) Object.assign(record, { _umbraInpaintTicket: inpaintPhase(job) === 0 ? ticket : null });
      this.dirty.set(job.id, record);
    }
    for (const id of removed) this.dirty.set(id, null);
    this.nextOrder = ordered;
    if (this.scheduled) return;
    this.scheduled = true;
    const write = async () => {
      this.scheduled = false;
      const batch = Array.from(this.dirty);
      const order = this.nextOrder;
      if (this.hooks?.forceBackupPath) {
        // The legacy hard-stop drill interrupts the backup rename.
        const temporary = this.path + '.write-' + randomUUID() + '.tmp';
        const document = { ...this.backupFields, version: 1, jobs: order };
        await stageCanvasFile(temporary, JSON.stringify(document, null, 2),
          () => replaceCanvasFile(temporary, this.path, 'inpaint', this.hooks));
      } else {
        this.revision = await runBlood<string>('inpaint-ledger', {
          action: 'patch', path: this.path, expected: this.revision,
          order: order === this.appliedOrder ? undefined : order.map(job => job.id),
          changes: batch.flatMap(([, row]) => row === null ? [] : [row]),
          removed: batch.flatMap(([id, row]) => row === null ? [id] : []),
        });
      }
      this.appliedOrder = order;
      for (const [id, row] of batch) {
        if (row === null) this.stored.delete(id);
        else this.stored.add(id);
        if (this.dirty.get(id) === row) this.dirty.delete(id);
      }
    };
    this.tail = this.tail.then(write, write);
    void this.tail.catch(error => console.warn('[Inpaint] Could not save the job ledger:', error));
  }

  async flush() {
    for (;;) {
      const pending = this.tail;
      try { await pending; }
      catch (error) { if (pending === this.tail) throw error; }
      if (pending === this.tail) return;
    }
  }
}
