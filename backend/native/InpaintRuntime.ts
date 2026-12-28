import type {
  UmbraUiInpaintJob as Job, UmbraUiInpaintJobItem as Item, UmbraUiInpaintPreview as Preview,
} from '../UmbraUiInpaintService';
import { generationRules } from './GenerationRules';
import { jobPromptId, serviceHasMedia, servicePhase } from './JobState';

const phases = [undefined, 'staging', 'queued', 'running', 'completed', undefined, 'failed', 'canceled'] as const;
const events = ['prepare', 'receipt', 'stageFault', 'start', 'poll', 'reserve', 'publish', 'fault', 'retire'] as const;
const effects = ['ignore', 'submit', 'withdraw', 'queue', 'reject', 'observe', 'poll', 'reserve',
  'complete', 'fail', 'retire', 'empty', 'missing', 'duplicate', 'cancel'] as const;

// Every callback supplies the prompt it started with. Empty means the
// original, unbound staging row. Never acquire the new binding by default.
function transition(current: Job | undefined, job: Job, item: Item, event: typeof events[number],
  prompt: string, count: number) {
  return generationRules().inpaintTransition(events.indexOf(event), servicePhase(job.status), servicePhase(item.status),
    +(current === job && job.items.includes(item)), +(item.promptId === prompt), +!!item.promptId,
    +serviceHasMedia(item), +!!job.cancelRequested, count);
}

function apply(item: Item, plan: number) {
  const status = phases[plan >>> 8];
  if (status) item.status = status;
  const action = effects[plan & 255];
  if (action === 'withdraw') item.error = 'Canceled by user before submission.';
  if (action === 'empty') item.error = 'ComfyUI finished the inpaint sample without reporting a saved output.';
  return action;
}

export function advanceInpaint(current: Job | undefined, job: Job, item: Item,
  event: Exclude<typeof events[number], 'receipt' | 'publish'>, prompt = '', count = 0) {
  return apply(item, transition(current, job, item, event, prompt, count));
}

// Record notifications before completing the row. A publisher failure
// must still flow through the monitor's normal failure transition.
export function publishInpaint(current: Job | undefined, job: Job, item: Item, prompt: string,
  publish: (outputs: Item['outputs']) => void) {
  const plan = transition(current, job, item, 'publish', prompt, 0);
  if (!plan) return;
  publish(item.outputs);
  apply(item, plan);
}

export function receiveInpaintPrompt(current: Job | undefined, job: Job, item: Item,
  accepted: Set<string>, prompt: string) {
  const evidence = +!!prompt | (+accepted.has(prompt) << 1);
  const action = apply(item, transition(current, job, item, 'receipt', '', evidence));
  if (action === 'missing') throw new Error('ComfyUI did not return an inpaint prompt id.');
  if (action === 'duplicate') throw new Error('ComfyUI returned a duplicate inpaint prompt id.');
  if (action !== 'queue' && action !== 'cancel') return 'ignore';
  accepted.add(prompt);
  item.promptId = prompt;
  return action;
}

const batchEvents = ['inputs', 'observe', 'finish', 'stop', 'settle', 'cleanup', 'staged'] as const;
const batchEffects = ['ignore', 'prepare', 'withdraw', 'release', 'observe', 'finish', 'settle',
  'cleanup', 'staged', 'stop'] as const;
export function inpaintBatch(current: Job | undefined, job: Job, event: typeof batchEvents[number], busy = false) {
  return batchEffects[generationRules().inpaintBatch(batchEvents.indexOf(event), servicePhase(job.status),
    +(current === job), +!!job.cancelRequested, +busy)];
}

const launchSteps = ['metadata', 'base', 'graph', 'preview', 'dispatch'] as const;

// Each sample consumes permits in order. Keep the binding local to this
// submission so closures cannot silently adopt a replacement row or ID.
export function beginInpaintLaunch(job: Job, current: () => Job | undefined, touch: () => void) {
  const { id, total } = job;
  const accepted = new Set<string>();
  const rows = job.items.map((item, index) => ({
    item, index, id: item.id, seed: item.seed, ppuid: item.ppuid!, prompt: item.promptId, cursor: 0,
  }));
  type Binding = typeof rows[number];
  function matches(row: Binding) {
    const { item } = row;
    return rows[row.index] === row && job.id === id && job.total === total
      && job.items[row.index] === item && item.id === row.id
      && item.seed === row.seed && item.ppuid === row.ppuid && item.promptId === row.prompt;
  }
  function changed() {
    return job.items.length !== rows.length || !rows.every(matches);
  }
  function prepare() {
    const action = inpaintBatch(current(), job, 'inputs', changed());
    if (action === 'withdraw') {
      for (const { item } of rows) advanceInpaint(job, job, item, 'prepare');
    }
    return action === 'prepare';
  }
  function permit(row: Binding, step: typeof launchSteps[number]) {
    const { item } = row;
    const flags = +(current() === job) | (+matches(row) << 1) | (+!changed() << 2)
      | (+!!item.promptId << 3) | (+serviceHasMedia(item) << 4) | (+!!job.cancelRequested << 5);
    const plan = generationRules().inpaintLaunch(launchSteps.indexOf(step), row.cursor,
      servicePhase(job.status), servicePhase(item.status), flags);
    const action = apply(item, plan & 65535);
    if (action === 'withdraw') touch();
    if (action !== 'submit') return false;
    row.cursor = plan >>> 16;
    return true;
  }
  function receive(row: Binding, prompt: string) {
    if (row.cursor !== launchSteps.length || !matches(row)) return 'ignore';
    const action = receiveInpaintPrompt(current(), job, row.item, accepted, prompt);
    if (action !== 'ignore') row.prompt = prompt;
    return action;
  }
  function reject(row: Binding) {
    return matches(row) && advanceInpaint(current(), job, row.item, 'stageFault') === 'reject';
  }
  return { rows, changed, prepare, permit, receive, reject };
}

const routes = ['select', 'reply', 'result', 'late'] as const;
const outcomes = ['ignore', 'request', 'stopped', 'cancel', 'finished', 'refused', 'error', 'skip', 'wake'] as const;
export function inpaintRoute(current: Job | undefined, job: Job, item: Item, event: typeof routes[number],
  prompt: string, skip = false, result: boolean | 'error' = false) {
  const action = outcomes[generationRules().inpaintRoute(routes.indexOf(event), servicePhase(job.status),
    servicePhase(item.status), +(current === job && job.items.includes(item)), +(item.promptId === prompt),
    +!!prompt, +serviceHasMedia(item), +skip, result === 'error' ? 2 : +result)];
  if (action === 'cancel' || action === 'skip') {
    item.status = 'canceled';
    item.error = action === 'skip' ? 'Skipped by user.' : 'Canceled by user.';
  }
  return action;
}

const claimModes = ['stop', 'skip', 'observe'] as const;
let claimBuffer = 0;

// One synchronous page both selects the targets and assigns each running
// row. Keep the original references for exact checks on async completion.
export function claimInpaintItems(job: Job, mode: typeof claimModes[number], selected = '',
  items = job.items, observed?: WeakSet<Item>) {
  const targets: { item: Item; prompt: string }[] = [], wake: Item[] = [], release: Item[] = [];
  const rules = generationRules();
  claimBuffer ||= rules.blood_alloc(512 * 4, 16);
  if (!claimBuffer) throw new Error('Unable to allocate inpaint claims.');
  const page = new Uint32Array(rules.memory.buffer, claimBuffer, 512);
  const owners = items === job.items ? undefined : new Set(job.items);
  const seen = new Set<Item>();
  for (let offset = 0; offset < items.length; offset += page.length) {
    const size = Math.min(page.length, items.length - offset);
    for (let i = 0; i < size; i++) {
      const item = items[offset + i];
      const prompt = mode === 'skip' ? selected : mode === 'observe' ? item.promptId : jobPromptId(item.promptId);
      const busy = seen.has(item) || !!observed?.has(item);
      seen.add(item);
      page[i] = servicePhase(item.status) | (+(!owners || owners.has(item)) << 3)
        | (+(item.promptId === prompt) << 4) | (+!!prompt << 5) | (+serviceHasMedia(item) << 6) | (+busy << 7);
    }
    if (!rules.inpaintClaims(claimModes.indexOf(mode), servicePhase(job.status), +!!job.cancelRequested,
      claimBuffer, size)) throw new Error('Invalid inpaint claims.');
    for (let i = 0; i < size; i++) {
      const item = items[offset + i];
      switch (page[i]) {
        case 1: targets.push({ item, prompt: item.promptId }); break;
        case 2: wake.push(item); break;
        case 3:
          item.status = 'running';
          observed?.add(item);
          targets.push({ item, prompt: item.promptId });
          break;
        case 4: release.push(item); break;
      }
    }
    if (mode === 'skip' && targets.length) break;
  }
  return { targets, wake, release };
}

export type InpaintDisplay = { job: Job; item: Item; preview: Preview; image: number; latest: number };

export function inpaintPreview(current: Job | undefined, job: Job, item: Item, detached: boolean,
  prompt: string, source: string, image: boolean, serial: number, display?: InpaintDisplay) {
  const priorId = display?.preview.promptId;
  const plan = generationRules().inpaintPreview(servicePhase(job.status), servicePhase(item.status),
    +(current === job && job.items.includes(item)), +(item.promptId === prompt), +detached,
    +serviceHasMedia(item), +!!job.cancelRequested, +!!prompt, +(!source || source === prompt),
    +(display?.job === job && display.item === item), +(!priorId || priorId === prompt), +image,
    serial, display?.image ?? 0, display?.latest ?? 0);
  if (!(plan & 1)) return;
  const prior = plan & 2 ? display?.preview : undefined;
  return {
    job, item, image: plan & 4 ? serial : display?.image ?? 0,
    latest: Math.max(serial, display?.latest ?? 0),
    preview: {
      jobId: job.id, itemId: item.id, promptId: prompt || source,
      imageDataUrl: prior?.imageDataUrl ?? '', step: prior?.step ?? 0, maxStep: prior?.maxStep ?? 0,
      updatedAt: Date.now(),
    },
  };
}
