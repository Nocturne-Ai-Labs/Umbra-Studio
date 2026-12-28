import type { DownloadReceipt } from '../ModelDownloadJournal';
import type { ModelDownloadJob } from '../ModelDownloadWorkerService';
import { generationRules } from './GenerationRules';

const states = ['queued', 'downloading', 'completed', 'failed', 'cancelled'] as const;
const statusCode = (status: ModelDownloadJob['status']) => states.indexOf(status) + 1;
type Receipts = ReadonlyMap<string, DownloadReceipt>;
type Slot = { jobId: string; generation: string };

// Only compact eligibility facts cross into WASM. Do not serialize URLs,
// receipt objects, tokens or snapshots while holding a queue slot.
let queuePointer: number | undefined;
function queueBuffer(length: number) {
  const rules = generationRules();
  const limit = rules.downloadRetention();
  if (length > limit) throw new Error('Invalid model download queue length');
  queuePointer ??= rules.blood_alloc(limit * 4, 16);
  return new Uint32Array(rules.memory.buffer, queuePointer, length);
}

export function takeDownloadSlots<T extends Slot>(queue: T[], active: number, receipts: Receipts): T[] {
  const rules = generationRules();
  if (!queue.length || !rules.downloadSlot(active, 1, 1)) return [];
  const slots = queueBuffer(queue.length);
  for (let i = 0; i < queue.length; i++) {
    const receipt = receipts.get(queue[i].jobId);
    slots[i] = +(receipt?.job.status === 'queued') | (+(receipt?.generation === queue[i].generation) << 1);
  }
  const plan = rules.downloadQueue(slots.byteOffset, slots.length, active, 0);
  const ready: T[] = [];
  for (let i = 0; i < (plan & 255); i++) ready.push(queue[slots[i]]);
  queue.splice(0, plan >>> 8);
  return ready;
}

export function removeDownloadSlot(queue: Slot[], receipt: DownloadReceipt) {
  const slots = queueBuffer(queue.length);
  for (let i = 0; i < queue.length; i++) {
    slots[i] = +(queue[i].jobId === receipt.job.jobId) | (+(queue[i].generation === receipt.generation) << 1);
  }
  const match = generationRules().downloadQueue(slots.byteOffset, slots.length, 0, 1);
  if (match) queue.splice(match - 1, 1);
}

// Retention normally caps this at 512. Grow for an oversized recovered
// history without introducing a second, smaller cap on protected records.
let historyPointer = 0;
let historyCapacity = 0;
export function downloadRemovals(receipts: Receipts, controllers: ReadonlyMap<string, AbortController>,
  incoming: boolean, requested?: string[]) {
  const rules = generationRules();
  if (!requested && !rules.transferWindow(receipts.size, +incoming)) return [];
  const candidates = requested
    ? [...new Set(requested.slice(0, rules.downloadRetention()))].map(id => receipts.get(id))
    : Array.from(receipts.values());
  const n = candidates.length;
  if (!n) return [];
  if (n > historyCapacity) {
    const size = 2 ** Math.ceil(Math.log2(Math.max(64, n)));
    historyPointer = rules.blood_alloc(4 * size * 8, 16);
    historyCapacity = size;
  }
  const fields = new Float64Array(rules.memory.buffer, historyPointer, 4 * n);
  for (let i = 0; i < n; i++) {
    const entry = candidates[i];
    if (!entry) { fields[n + i] = 0; continue; }
    const controller = controllers.get(entry.job.jobId);
    fields[i] = entry.job.createdAt;
    fields[n + i] = statusCode(entry.job.status) | (+!!controller << 3)
      | (+!!controller?.signal.aborted << 4) | (+!!entry.recoveryPending << 5);
  }
  const count = rules.downloadHistory(historyPointer, fields.length, requested ? 2 : +incoming);
  if (count < 0) throw new Error('Download history is full. Resolve pending recovery before retrying.');
  const selected: DownloadReceipt[] = [];
  for (let i = 0; i < count; i++) selected.push(candidates[fields[2 * n + i]]!);
  return selected;
}

const events = { inspect: 0, start: 1, dequeue: 2, settle: 3, fault: 4, recover: 5 } as const;
const recovery = { published: 1, interrupted: 2, compare: 3, cleanup: 0 };
let statePointer: number | undefined;
export function downloadTransition(receipt: DownloadReceipt, event: keyof typeof events,
  result?: ModelDownloadJob['status'] | keyof typeof recovery) {
  const rules = generationRules();
  statePointer ??= rules.blood_alloc(32, 16);
  const fields = new Float64Array(rules.memory.buffer, statePointer, 4);
  const job = receipt.job;
  const code = result === undefined ? +!!receipt.recoveryPending
    : result in recovery ? recovery[result as keyof typeof recovery] : statusCode(result as ModelDownloadJob['status']);
  fields.set([job.progress, job.startedAt, job.finishedAt, job.cancelledAt]);
  const next = rules.downloadFinish(statePointer, fields.length, events[event], statusCode(job.status), code, Date.now());
  if (event === 'inspect' || !next) return !!next;
  job.status = states[next - 1];
  // Legacy receipts may omit unused counters. Do not synthesize NaN keys.
  if (job.status === 'completed') job.progress = fields[0];
  if (event === 'start') job.startedAt = fields[1];
  if (event === 'settle' || event === 'dequeue' || event === 'fault') {
    if (job.status === 'cancelled') job.cancelledAt = fields[3];
    else job.finishedAt = fields[2];
  }
  return true;
}

const fileModes = { identity: 0, snapshot: 1, cleanup: 2, published: 3 } as const;
type Identity = DownloadReceipt['partialIdentity'] | null;
export function downloadMatches(actual: Identity, expected: Identity, mode: keyof typeof fileModes,
  phase?: DownloadReceipt['phase']) {
  const marker = phase === 'downloading' ? 0 : phase === 'published' ? 3 : 1;
  return !!generationRules().downloadGuard(fileModes[mode], marker, +!!(actual && expected && actual.ino !== '0'),
    +(actual?.dev === expected?.dev && actual?.ino === expected?.ino && actual?.birth === expected?.birth),
    +(actual?.size === expected?.size && actual?.mtime === expected?.mtime), 1, 0);
}

export function downloadDirectory(canonical: boolean, aliasesTarget: boolean) {
  return !!generationRules().downloadGuard(4, 0, 0, 0, 0, +canonical, +aliasesTarget);
}
