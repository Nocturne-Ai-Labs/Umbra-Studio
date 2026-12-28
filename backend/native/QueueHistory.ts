import { runBlood } from './BloodSession';

export type HistoryStatus = 'queued' | 'running' | 'completed' | 'canceled' | 'failed' | 'interrupted';
export type HistoryPromptStatus = 'pending' | 'submitting' | 'running' | 'completed' | 'canceled' | 'interrupted'
  | 'interrupted_confirmed' | 'failed' | 'unstarted';

export type HistoryLivePrompt = {
  status: string;
  drained?: boolean;
  submitted?: boolean;
  started?: boolean;
  removed?: boolean;
  error?: string;
};

// Internal IPC only. Two printable bytes per prompt keep the deferred
// snapshot immutable and make equality exact without a full JSON projection.
// The history core owns the interpretation of canceled and interrupted rows.
export type HistoryFacts = string & { readonly __historyFacts: unique symbol };
type Source = {
  status: string; promptIndex: number; promptId?: string; startedAt?: number;
  interruptionDrainConfirmed?: boolean; error?: string;
};
const phaseCode: Record<string, number> = {
  pending: 112, submitting: 115, running: 114, completed: 100, failed: 102, canceled: 99, interrupted: 105,
};

export function captureHistoryFacts(
  prompts: readonly Source[], removed?: ReadonlySet<number>, queuedRemoved?: ReadonlySet<number>,
): HistoryFacts {
  const bytes = Buffer.allocUnsafe(prompts.length * 2);
  for (let i = 0; i < prompts.length; i++) {
    const row = prompts[i];
    let flags = 0;
    if (row.status === 'canceled' || row.status === 'interrupted') {
      flags = +!!row.promptId | (+!!row.startedAt << 1) |
        (+!!(removed?.has(row.promptIndex) || queuedRemoved?.has(row.promptIndex)) << 2) |
        (+(row.interruptionDrainConfirmed === true) << 3) |
        (row.error === 'removed' ? 16 : row.error === 'clear_future' ? 32 : 0);
    }
    bytes[i * 2] = phaseCode[row.status] ?? 63;
    bytes[i * 2 + 1] = flags + 48;
  }
  return bytes.toString('ascii') as HistoryFacts;
}

type Progress = {
  updatedAt: number;
  status: HistoryStatus;
  promptCount: number;
  completed: number;
  failed: number;
  canceled: number;
  promptStatusCodes?: string;
};
type Summary = Progress & { requestId?: string; backendOwned?: boolean; createdAt: number };
type Change = { status?: unknown; promptStatuses?: unknown; completed?: unknown; failed?: unknown; canceled?: unknown };
type Projection = { index: number; stale: boolean; resumablePromptCount?: number };
export type PublicHistory<S extends Summary> = Omit<S, 'promptStatusCodes'> & { resumablePromptCount?: number };

// Coerce legacy form values here so strings, null and booleans retain the
// exact Number() behavior of Studio's HTTP API. Blood clamps and rounds.
function numeric(value: unknown) {
  if (value === undefined) return undefined;
  const n = Number(value) || 0;
  return Number.isFinite(n) ? n : Math.sign(n) * Number.MAX_SAFE_INTEGER;
}

// Never transmit prompt bodies, image paths or editor snapshots for counting.
function state(row: Summary) {
  const { promptCount, updatedAt, createdAt, status, requestId, backendOwned, promptStatusCodes } = row;
  // Imported manifests can predate validation. A damaged row must neither
  // prevent other rows from loading nor make an unknown job replayable.
  const validCount = Number.isSafeInteger(promptCount) && promptCount >= 0;
  const validStamp = Number.isFinite(updatedAt);
  return {
    promptCount: validCount ? promptCount : 0,
    updatedAt: validStamp ? updatedAt : 0, createdAt: Number.isFinite(createdAt) ? createdAt : 0,
    status: validStamp && typeof status === 'string' ? status : '',
    requestId: typeof requestId === 'string' ? requestId : '', backendOwned: !!backendOwned,
    promptStatusCodes: validCount && typeof promptStatusCodes === 'string' ? promptStatusCodes : undefined,
  };
}

export async function deriveHistoryProgress(promptCount: number, patch: Change, options: {
  previous?: Summary;
  live?: HistoryLivePrompt[] | HistoryFacts;
  outputFolders?: string[];
  now?: number;
} = {}): Promise<Progress & { outputFolders: string[] }> {
  const { previous, live, outputFolders, now = Date.now() } = options;
  const input = patch.promptStatuses;
  const result = await runBlood<Progress & { outputFolders: string[] }>('queue-history', {
    action: 'derive', promptCount, now,
    status: patch.status === undefined ? undefined : String(patch.status || '').trim(),
    completed: numeric(patch.completed), failed: numeric(patch.failed), canceled: numeric(patch.canceled),
    previous: previous && {
      ...state(previous), completed: previous.completed, failed: previous.failed, canceled: previous.canceled,
    },
    replaceStatuses: live !== undefined || input !== undefined, outputFolders,
    facts: typeof live === 'string' ? live : undefined, live: Array.isArray(live) ? live : undefined,
    statuses: live === undefined && Array.isArray(input) ? input.map(value => String(value || '').trim()) : undefined,
    codes: live === undefined && typeof input === 'string' ? input : undefined,
  });
  return { ...result, promptStatusCodes: result.promptStatusCodes ?? undefined };
}

export async function decodeHistoryStatuses(input: unknown, promptCount: number): Promise<HistoryPromptStatus[] | undefined> {
  // v1 array records may also be present in imported manifests.
  if (Array.isArray(input)) input = (await deriveHistoryProgress(promptCount, { promptStatuses: input })).promptStatusCodes;
  if (typeof input !== 'string') return undefined;
  return (await runBlood<HistoryPromptStatus[] | null>('queue-history', { action: 'decode', promptCount, codes: input })) ?? undefined;
}

export async function projectQueueHistory<S extends Summary>(items: readonly S[], boot = 0, active: Iterable<string> = []) {
  if (!items.length) return [];
  const rows = await runBlood<Projection[]>('queue-history', {
    action: 'project', boot, active: Array.from(active), items: items.map(state),
  }, { lane: items.length > 1 ? 'list' : undefined });
  return rows.map(({ index, stale, resumablePromptCount }) => {
    const { promptStatusCodes: _codes, ...rest } = items[index];
    const item: PublicHistory<S> = { ...rest, ...(resumablePromptCount === undefined ? {} : { resumablePromptCount }) };
    return { index, stale, item };
  });
}

export async function publicQueueHistory<S extends Summary>(summary: S): Promise<PublicHistory<S>> {
  return (await projectQueueHistory([summary]))[0].item;
}
