import { runBlood } from './BloodSession';

type Mode = 'prompt' | 'selected' | 'variants';
type Group = {
  id: string; requestId: string; label?: string; mode?: Mode; activeSetId?: number;
  promptStartIndex: number; promptIndices?: number[]; targetBridgeId?: string;
  dispatchDelayMs?: number; file?: string | null; editorSnapshot?: unknown;
};
type Snapshot = {
  prompts?: string[]; requestIds?: string[]; promptSetIds?: number[]; promptSeedGroupIds?: string[];
  activeSetId?: number; mode?: Mode; groupSnapshots?: Group[];
};
type Plan = {
  active: number; mode: Mode; sources: number[]; sets: number[]; seeds: string[]; buckets: number[][];
  groups: { source: number; start: number; indices: number[]; bucket?: number | null; active?: number | null; mode: Mode | '' }[];
};

const text = (value: unknown) => String(value || '').trim();
function numeric(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 1;
}

// Preserve JS coercion for legacy documents, including falsey seed IDs
// versus IDs made of spaces. Keep prompt contents and editor data local.
export async function planQueueSnapshot(snapshot: Snapshot, ceiling: number) {
  if (!Array.isArray(snapshot.prompts) || !snapshot.prompts.length) return null;
  const prompts = Array.from(snapshot.prompts, text);
  const ids = Array.isArray(snapshot.requestIds) ? snapshot.requestIds : [];
  const groups = Array.isArray(snapshot.groupSnapshots) ? snapshot.groupSnapshots : [];
  const source = (value: unknown) => {
    const n = Math.floor(Number(value));
    return n >= 0 && n < prompts.length ? n : prompts.length;
  };
  const rows = prompts.map((prompt, i) => {
    if (!prompt) return { keep: false };
    const seed = snapshot.promptSeedGroupIds?.[i];
    const set = snapshot.promptSetIds?.[i];
    return { keep: true, request: text(ids[i]), set: set == null ? undefined : numeric(set), seed: seed ? text(seed) : undefined };
  });
  // Capture host-only metadata in the same turn as the request indices.
  // A caller can edit or replace the group array while the native lane runs.
  const metadata: Omit<Group, 'promptStartIndex' | 'promptIndices' | 'mode' | 'activeSetId'>[] = [];
  const plan = await runBlood<Plan>('snapshot-plan', {
    active: numeric(snapshot.activeSetId), ceiling, mode: text(snapshot.mode), rows,
    groups: Array.from(groups, (entry, i) => {
      const request = entry && typeof entry === 'object' ? text(entry.requestId) : '';
      if (!request) return { request: '' };
      const { id, label, targetBridgeId, file, dispatchDelayMs, editorSnapshot } = entry;
      metadata[i] = { requestId: request, id, label, targetBridgeId, file, dispatchDelayMs, editorSnapshot };
      return {
        request, start: source(entry.promptStartIndex),
        indices: Array.isArray(entry.promptIndices) ? Array.from(entry.promptIndices, source) : [],
        mode: entry.mode ? text(entry.mode) || 'prompt' : '',
        set: entry.activeSetId === undefined ? undefined : numeric(entry.activeSetId),
      };
    }),
  });
  if (!plan.sources.length) return null;
  const groupSnapshots = plan.groups.map(group => {
    const entry = metadata[group.source];
    const { requestId } = entry;
    const label = text(entry.label);
    const promptIndices = group.bucket == null ? group.indices : plan.buckets[group.bucket];
    return {
      id: text(entry.id || requestId) || requestId, requestId,
      ...(label ? { label } : {}),
      ...(group.mode ? { mode: group.mode } : {}),
      ...(group.active != null ? { activeSetId: group.active } : {}),
      ...(typeof entry.targetBridgeId === 'string' ? { targetBridgeId: entry.targetBridgeId } : {}),
      ...(entry.file !== undefined ? { file: typeof entry.file === 'string' ? entry.file : null } : {}),
      ...(entry.dispatchDelayMs !== undefined ? { dispatchDelayMs: Math.max(0, Number(entry.dispatchDelayMs) || 0) } : {}),
      promptStartIndex: group.start, promptCount: promptIndices.length, promptIndices,
      ...(entry.editorSnapshot && typeof entry.editorSnapshot === 'object' ? { editorSnapshot: entry.editorSnapshot } : {}),
    };
  });
  return {
    prompts: plan.sources.map(i => prompts[i]), requestIds: plan.sources.map(i => rows[i].request!),
    sourceIndices: plan.sources, activeSetId: plan.active, mode: plan.mode, groupSnapshots,
    promptSetIds: plan.sets, promptSeedGroupIds: plan.seeds,
  };
}
