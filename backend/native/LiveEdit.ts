import { runBlood } from './BloodSession';

type Prompt = { promptIndex: number, status: string };
type Request = { prompts: Prompt[] };
type Task = { prompts: unknown[], canceled: boolean, stopAfterCurrent?: boolean, abortController?: AbortController };
type Mutation = { remove: number[], finished: boolean, locked: number[], holes: number[], keep: number[] };

// Reordering only distinguishes mutable, active and locked slots.
// An edit must also distinguish cancellation from a missing task row.
export function liveOrderState(status: string) {
  return status === 'pending' ? 0 : status === 'running' || status === 'submitting' ? 1 : 2;
}

function slot(prompt?: Prompt) {
  if (!prompt) return 4;
  return prompt.status === 'canceled' ? 3 : liveOrderState(prompt.status);
}

// Return an applying continuation to close the race between a native reply and
// its consumer resuming. No controller mutation or history write happens here.
export async function prepareLiveEdit<R extends Request, T extends Task>(
  groups: readonly { requestId: string, promptIndices: number[] }[],
  lookup: (id: string) => R | undefined | null,
  worker: (id: string) => T | undefined,
  replacements?: readonly string[],
) {
  const replace = replacements !== undefined;
  const snapshots = groups.map(({ requestId, promptIndices }) => {
    const request = lookup(requestId);
    const task = worker(requestId);
    const prompts = request?.prompts.slice() ?? [];
    const states = Array.from(prompts, slot);
    const indices = replace ? prompts.map(row => row.promptIndex) : [];
    const data = {
      known: !!request, working: !!task && !task.canceled, slots: task?.prompts.length ?? 0,
      selected: promptIndices, states, indices, populated: replacements?.map(Boolean) ?? [],
    };
    return { requestId, request, task, prompts, data, stopped: !!task?.stopAfterCurrent, aborted: !!task?.abortController?.signal.aborted };
  });
  const plans = await runBlood<Mutation[]>('live-edit', { replace, groups: snapshots.map(row => row.data) });
  return () => {
    if (plans.length !== snapshots.length) throw new Error('Invalid live edit response.');
    return snapshots.map(({ requestId, request, task, prompts, data, stopped, aborted }, i) => {
      if (request !== lookup(requestId) || task !== worker(requestId)
          || data.working !== (!!task && !task.canceled) || data.slots !== (task?.prompts.length ?? 0)
          || stopped !== !!task?.stopAfterCurrent || aborted !== !!task?.abortController?.signal.aborted
          || prompts.length !== (request?.prompts.length ?? 0)
          || data.states.some((state, index) => {
            const row = request?.prompts[index];
            return prompts[index] !== row || slot(row) !== state || (replace && row?.promptIndex !== data.indices[index]);
          })) {
        throw new Error('The queue changed during editing. Refresh Queue Manager and try again.');
      }
      const plan = plans[i];
      if (plan.remove.some(index => !Number.isSafeInteger(index) || index < 0
          || (data.states[index] !== 0 && !(index < data.slots && (data.states[index] ?? 4) === 4)))
          || plan.keep.some(index => !data.populated[index])
          || plan.locked.some(index => !prompts[index])
          || plan.holes.some(position => data.states[plan.locked[position]] !== 0)) {
        throw new Error('Invalid live queue slot.');
      }
      return { requestId, request, task, plan };
    });
  };
}
