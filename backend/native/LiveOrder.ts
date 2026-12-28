import { liveOrderState as state } from './LiveEdit';
import { runBlood } from './BloodSession';

type Work = { requestId: string };
type Group = Work & {
  createdAt: number;
  activeIndex: number;
  prompts: { promptIndex: number, status: string }[];
};
type Selection = Work & { promptOrder: number[] };
type Plan = {
  version: number;
  requests: number[];
  queued: number[];
  changes: { group: number, sources: number[], history: number[] }[];
};

function permute<T>(rows: T[], indices: number[]) {
  if (indices.length !== rows.length) throw new Error('Invalid live queue plan.');
  const seen = new Uint8Array(rows.length);
  return indices.map(index => {
    if (!Number.isSafeInteger(index) || index < 0 || index >= rows.length || seen[index]) {
      throw new Error('Invalid live queue slot.');
    }
    seen[index] = 1;
    return rows[index];
  });
}

// Task arrays have consumers holding their original references. Spreading
// an unbounded permutation into splice exceeds the host's argument limit.
export function replaceQueueRows<T>(target: T[], next: T[]) {
  target.length = next.length;
  for (let i = 0; i < next.length; i++) target[i] = next[i];
}

export async function prepareLiveOrder<R extends Group, W extends Work>(
  controller: { version: number, requests: R[] }, queued: W[],
  order: string[], selections: Selection[], held: (id: string) => boolean,
) {
  const version = controller.version;
  const requests = controller.requests.slice();
  const work = queued.slice();
  // A prompt-only edit has no use for the other groups' identifiers in
  // the native plan. Keep those columns local for the final identity check.
  const globalOrder = order.length !== 0;
  const ids = requests.map(row => row.requestId);
  const ages = globalOrder ? requests.map(row => row.createdAt) : [];
  const queuedIds = work.map(row => row.requestId);
  const byId = new Map<string, R>();
  if (selections.length) {
    const chosen = new Set(selections.map(row => row.requestId));
    for (let i = 0; i < requests.length; i++) if (chosen.has(ids[i])) byId.set(ids[i], requests[i]);
  }
  const snapshots = selections.map(({ requestId: id, promptOrder }) => {
    const request = byId.get(id);
    const prompts = request?.prompts.slice() ?? [];
    const group = {
      id, order: promptOrder, held: held(id), active: request?.activeIndex ?? -1,
      indices: prompts.map(row => row.promptIndex), states: prompts.map(row => state(row.status)),
    };
    return { request, prompts, group };
  });
  const plan = await runBlood<Plan>('live-order', {
    version, order, requests: globalOrder ? ids : [], created: ages,
    queued: globalOrder ? queuedIds : [], groups: snapshots.map(row => row.group),
  });

  // Run this check in the applying continuation, after the final await.
  // Queue admission and task transitions can precede a broadcast/version bump.
  return () => {
    const stale = () => new Error('The queue changed during reorder. Refresh Queue Manager and try again.');
    if (plan.version !== version || controller.version !== version
        || requests.length !== controller.requests.length || work.length !== queued.length
        || requests.some((row, i) => controller.requests[i] !== row || row.requestId !== ids[i]
          || (globalOrder && row.createdAt !== ages[i]))
        || work.some((row, i) => queued[i] !== row || row.requestId !== queuedIds[i])) throw stale();
    for (const { request, prompts, group } of snapshots) {
      if (held(group.id) !== group.held || (request && (
        request.activeIndex !== group.active || request.prompts.length !== prompts.length ||
        prompts.some((row, i) => request.prompts[i] !== row || row.promptIndex !== group.indices[i]
          || state(row.status) !== group.states[i])
      ))) throw stale();
    }
    const nextRequests = globalOrder ? permute(requests, plan.requests) : requests;
    const nextQueued = globalOrder ? permute(work, plan.queued) : work;
    const changes = plan.changes.map(change => {
      const snapshot = snapshots[change.group];
      if (!snapshot?.request || snapshot.group.held) throw stale();
      const nextPrompts = permute<R['prompts'][number]>(snapshot.request.prompts, change.sources);
      if (change.history.length !== nextPrompts.length ||
          change.history.some((index, i) => index !== nextPrompts[i].promptIndex)) throw stale();
      return { request: snapshot.request, nextPrompts, historyOrder: change.history };
    });
    return { nextRequests, nextQueued, changes };
  };
}
