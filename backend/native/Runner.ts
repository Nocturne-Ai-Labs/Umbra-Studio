import { generationRules } from './GenerationRules';

// No references to the reusable page escape a synchronous call. The host
// keeps paths, metadata, transports and side effects outside the rules heap.
const capacity = 512;
let base: number | undefined;
let words: Uint32Array | undefined;
function scratch() {
  const api = generationRules();
  const size = 4 + capacity * 4;
  base ??= api.blood_alloc(size * 4, 16);
  if (!words || words.buffer !== api.memory.buffer) words = new Uint32Array(api.memory.buffer, base, size);
  return { api, page: words, pointer: base };
}

export type RunnerWorker = {
  canceled: boolean; abortController: AbortController; stopAfterCurrent: boolean;
  interruptCurrentRequested: boolean; cancelReason: string; removedPromptIndices: ReadonlySet<number>;
  interruptedPromptIndices: ReadonlySet<number>; prompts: readonly string[]; promptIds: readonly string[];
};

export function runnerPrepare(folders: string[], restored: boolean, official: boolean) {
  const first = folders.find(Boolean);
  const distinct = folders.some(name => !!name && name !== first);
  const flags = generationRules().runnerPrepare(+restored, +distinct, +official);
  if (!(flags & 1)) folders.fill('');
  return { monitor: !!(flags & 2), session: !!(flags & 4) };
}

const statusCodes = { completed: 4, failed: 5, interrupted: 7 } as const;
const phases = { 4: 'completed', 5: 'failed', 6: 'canceled', 7: 'interrupted' } as const;
export type RunnerCounts = { completed: number; failed: number; interrupted: number };

export function runnerProgress(counts: RunnerCounts, task: RunnerWorker, index: number, promptId: string,
  outcome: keyof typeof statusCodes, stale: boolean, extended: boolean) {
  const { api, page, pointer } = scratch();
  page.set([counts.completed, counts.failed, counts.interrupted]);
  const state = api.runnerProgress(pointer, 5, statusCodes[outcome], index, +extended,
    +(stale || task.promptIds[index] !== promptId), +(task.canceled || task.abortController.signal.aborted),
    +task.interruptedPromptIndices.has(index));
  if (state !== 4 && state !== 5 && state !== 7) return null;
  counts.completed = page[0];
  counts.failed = page[1];
  counts.interrupted = page[2];
  return { status: phases[state], position: page[3], fatal: !!page[4] };
}

const endings = { stopped: 1, done: 2, error: 3, tail: 4 } as const;
const outcomes = ['stale', 'continue', 'stopped', 'completed', 'partial', 'failed', 'canceled'] as const;
const actions = ['end', 'controller', 'idle', 'failure', 'log'] as const;
const layouts = ['none', 'stopped', 'done', 'error'] as const;
const controllerNames = ['', 'stopped_after_current', 'request_completed', 'request_completed_with_failures',
  'request_failed', 'request_canceled'] as const;
const terminalNames = ['', 'backend_queue_stopped_after_current', 'backend_queue_finished',
  'backend_queue_finished_with_failures', 'backend_queue_failed', 'backend_queue_canceled'] as const;
const details = ['none', 'reason', 'partial', 'message'] as const;
export function runnerFinish(stage: keyof typeof endings, task: RunnerWorker, counts: RunnerCounts, stale: boolean,
  canceledMessage = false) {
  const { api, page, pointer } = scratch();
  page.set([task.prompts.length, counts.completed, counts.failed, counts.interrupted, task.removedPromptIndices.size]);
  const result = api.runnerTerminal(pointer, 14, endings[stage], +stale, +task.stopAfterCurrent, +task.canceled,
    +task.abortController.signal.aborted, +task.interruptCurrentRequested, +canceledMessage, +(task.cancelReason === 'interrupt'));
  const outcome = outcomes[result];
  if (outcome === 'stale') return { outcome } as const;
  if (outcome === 'continue') return { outcome } as const;
  const status = phases[page[0] as keyof typeof phases];
  if (!status) throw new Error('Invalid runner status.');
  const sequence = [actions[page[1]], actions[page[2]], actions[page[3]]];
  if (page[4]) sequence.push(actions[page[4]]);
  // Copy every selector before a controller callback can reuse this page.
  const reasons = ['', task.cancelReason || terminalNames[1], terminalNames[2], terminalNames[3],
    'queue_failed', task.cancelReason || 'queue_canceled'];
  return { outcome, status, sequence, canceledCount: page[5], settled: page[6],
    layout: layouts[page[7]], controller: controllerNames[page[8]], detail: details[page[9]],
    reason: reasons[page[10]], log: terminalNames[page[11]], success: !!page[12], canceled: !!page[13],
  } as const;
}

const outputStages = { settlement: 1, delivery: 2, frame: 3, review: 4 } as const;
const settlements = { save: 1, empty: 2, missing: 3 } as const;
const outputRoutes = ['stale', 'missing', 'empty', 'save', 'direct', 'publish', 'frames', 'publishFrames',
  'export', 'skip', 'review', 'notify'] as const;
export function runnerOutput(stage: keyof typeof outputStages, stale: boolean, options: {
  settlement?: keyof typeof settlements; publish?: boolean; folder?: boolean; frame?: boolean;
  video?: boolean; review?: boolean;
} = {}) {
  return outputRoutes[generationRules().runnerOutput(outputStages[stage], +stale,
    options.settlement ? settlements[options.settlement] : 0, +!!options.publish, +!!options.folder,
    +!!options.frame, +!!options.video, +!!options.review)] ?? 'stale';
}

type Receipt = { image: boolean; completion: boolean; primary: boolean; latest: boolean };
export function runnerReceipts(receipts: readonly Receipt[]) {
  const { api, page, pointer } = scratch();
  const latest: number[] = [];
  let offset = 0;
  do {
    const count = Math.min(receipts.length - offset, capacity);
    for (let i = 0; i < count; ++i) {
      const row = receipts[offset + i];
      const at = 4 + i * 4;
      page[at] = +row.image;
      page[at + 1] = +row.completion;
      page[at + 2] = +row.primary;
      page[at + 3] = +row.latest;
    }
    if (!api.runnerReceipts(pointer, 4 + count * 4, offset, receipts.length)) {
      throw new Error('Invalid runner receipt page.');
    }
    for (let i = 0; i < count; ++i) {
      const index = page[4 + i * 4];
      if (index) latest.push(index - 1);
    }
    offset += count;
  } while (offset < receipts.length);
  return { primary: page[0] - 1, image: !!page[1], completion: !!page[2], writers: page[3], latest };
}

// Keep the PPUID, outputIndex and returned row order stable even when the
// filesystem completes writes out of order. Wait for each batch before
// opening another group of files.
export async function writeRunnerReceipts<T, R>(receipts: readonly T[], writers: number,
  write: (receipt: T, index: number) => Promise<R>): Promise<R[]> {
  if (receipts.length && !writers) throw new Error('Missing receipt writers.');
  const result: R[] = [];
  for (let i = 0; i < receipts.length; i += writers) {
    const batch = receipts.slice(i, i + writers);
    result.push(...await Promise.all(batch.map((row, j) => write(row, i + j))));
  }
  return result;
}
