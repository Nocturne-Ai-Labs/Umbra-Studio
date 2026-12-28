import { extname } from 'node:path';
import { generationRules } from './GenerationRules';

// Shared scratch storage is used only in synchronous sections. No graph,
// file path, prompt text or request ID crosses the in-process WASM ABI.
const capacity = 256;
const slots = 2 + 6 * capacity;
let pointer: number | undefined;
let page: Float64Array | undefined;
let rows: Uint32Array | undefined;
function scratch() {
  const api = generationRules();
  pointer ??= api.blood_alloc(slots * 8, 16);
  if (!page || !rows || page.buffer !== api.memory.buffer) {
    page = new Float64Array(api.memory.buffer, pointer, slots);
    rows = new Uint32Array(api.memory.buffer, pointer, slots * 2);
  }
  return { api, pointer, page, rows };
}

type Generation = {
  video?: { family: string } | null;
  videoSequence?: {
    kind: string; sessionId: string; clipCount: number; clipIndex: number;
    clipDurationSeconds: number; totalDurationSeconds: number;
  } | null;
};
const numeric = (value?: number) => typeof value === 'number' ? value : NaN;
export function pipelineSequence(generations: readonly Generation[], limit: number) {
  const sequence = generations[0]?.videoSequence;
  if (!sequence || sequence.kind !== 'ltx_extended') return null;
  const { clipCount, sessionId } = sequence;
  const { api, pointer, page } = scratch();
  for (let offset = 0; offset < generations.length; offset += capacity) {
    const size = Math.min(capacity, generations.length - offset);
    for (let i = 0; i < size; ++i) {
      const row = generations[offset + i];
      const current = row?.videoSequence;
      const at = 2 + i * 6;
      page[at] = +(row?.video?.family === 'ltx23');
      page[at + 1] = +(current?.kind === 'ltx_extended');
      page[at + 2] = +(current?.sessionId === sessionId);
      page[at + 3] = numeric(current?.clipCount);
      page[at + 4] = numeric(current?.clipIndex);
      page[at + 5] = numeric(current?.clipDurationSeconds);
    }
    const result = api.pipelineSequence(pointer, 2 + 6 * size, offset, generations.length,
      numeric(clipCount), numeric(sequence.totalDurationSeconds), limit);
    switch (result) {
      case 1: break;
      case 2: throw new Error(`Umbra Extended expected ${clipCount} clips but received ${generations.length}.`);
      case 3: throw new Error(`Umbra Extended clip ${page[1]} is not an LTX-2.3 video generation.`);
      case 4: throw new Error(`Umbra Extended clip ${page[1]} has inconsistent sequence metadata.`);
      case 5: throw new Error(`Umbra Extended sequences cannot exceed ${limit} seconds.`);
      case 6: throw new Error('Umbra Extended clip durations do not match the sequence total.');
      default: throw new Error('Invalid Umbra Extended sequence page.');
    }
  }
  return { sessionId, clipCount, totalDurationSeconds: page[0] };
}

const clipCommands = ['plain', 'unsupported', 'reuse', 'load', 'incomplete', 'preview',
  'missingFrame', 'continuePreview', 'continue', 'copy', 'join'] as const;
const clipStages = { open: 1, clip: 2, finalize: 3 } as const;
export function pipelineClip(stage: keyof typeof clipStages, count: number, index = 0, frame = '', feature?: string) {
  const route = !feature ? 0 : feature === 'txt2vid' ? 1 : feature === 'img2vid' ? 2 : 3;
  return clipCommands[generationRules().pipelineClip(clipStages[stage], count, index, route, +!!frame)] ?? 'incomplete';
}

export function pipelineMedia<T extends Record<string, unknown>>(
  outputs: readonly T[], criterion: string | ((path: string) => boolean),
): T | undefined {
  const { api, pointer, rows } = scratch();
  for (let offset = 0; offset < outputs.length; offset += capacity) {
    const size = Math.min(capacity, outputs.length - offset);
    for (let i = 0; i < size; ++i) {
      const output = outputs[offset + i];
      const path = String(output.filename || output.fullpath || '');
      const at = 2 + i * 4;
      if (typeof criterion === 'string') {
        rows[at] = +(String(output.nodeId || '') === criterion);
        rows[at + 1] = +(String(output.mediaKind || '').toLowerCase() === 'images');
        rows[at + 2] = +(extname(path).toLowerCase() === '.png');
      } else {
        rows[at + 3] = +criterion(path);
      }
    }
    const result = api.pipelineMedia(pointer, 2 + 4 * size, offset, +(typeof criterion !== 'string'));
    if (!result) throw new Error('Invalid Umbra Extended media page.');
    if (result === 2) return outputs[rows[0] - 1];
  }
  return outputs.length && rows[1] ? outputs[rows[1] - 1] : undefined;
}

type Group = { requestId: string; prompts: readonly string[] };
type Occupancy = {
  active: { has(id: string): boolean };
  queued: readonly { requestId: string }[];
  recorded: readonly { requestId: string }[];
};
const locations = ['', '', '', 'active', 'queued', 'recorded', 'repeated'] as const;
// O(group count + queue size) per scan. Intern first indices across page
// boundaries so repeated IDs are reported in encounter order.
export function pipelineBatch<T extends Group>(
  groups: readonly T[], occupancy?: Occupancy, validation?: readonly { loaded: { item: { compatible: boolean } } }[],
) {
  const prepared: T[] = [];
  const duplicates = new Map<string, typeof locations[number]>();
  let incompatible = -1;
  const first = new Map<string, number>();
  const queued = new Set(occupancy?.queued.map(item => item.requestId));
  const recorded = new Set(occupancy?.recorded.map(item => item.requestId));
  const { api, pointer, rows } = scratch();
  for (let offset = 0; offset < groups.length; offset += capacity) {
    const size = Math.min(capacity, groups.length - offset);
    for (let i = 0; i < size; ++i) {
      const { requestId, prompts } = groups[offset + i];
      const at = i * 7;
      const prior = first.get(requestId);
      if (prior === undefined) first.set(requestId, offset + i);
      rows[at] = +!!requestId;
      rows[at + 1] = prompts.length;
      rows[at + 2] = prior ?? offset + i;
      rows[at + 3] = +!!occupancy?.active.has(requestId);
      rows[at + 4] = +queued.has(requestId);
      rows[at + 5] = +recorded.has(requestId);
      rows[at + 6] = validation ? +!!validation[offset + i]?.loaded.item.compatible : 1;
    }
    if (!api.pipelineBatch(pointer, 7 * size, offset, +!occupancy)) throw new Error('Invalid queue admission page.');
    for (let i = 0; i < size; ++i) {
      const group = groups[offset + i];
      const result = rows[i * 7];
      if (result === 0) {
        if (!occupancy) prepared.push(group);
      } else if (result === 2) {
        if (incompatible === -1) incompatible = offset + i;
      } else if (result !== 1) {
        duplicates.set(group.requestId, locations[result]);
      }
    }
  }
  return { prepared, incompatible, duplicates };
}

// Race cancellation against the whole sequence in the caller. Per-group
// races would retain a promise reaction for every completed validation.
export async function validatePipelineGroups<G, L, C>(groups: readonly G[], canceled: () => boolean,
  load: (group: G) => Promise<L>, open: () => Promise<C>,
  check: (loaded: L, group: G, context: C) => Promise<unknown>) {
  const resolved: Array<{ group: G; loaded: L }> = [];
  const { pipelineResolve } = generationRules();
  let validation: { context: C } | undefined;
  let checked = 0;
  for (;;) {
    const action = pipelineResolve(groups.length, resolved.length, +!!validation, checked, +canceled());
    if (!action) return;
    if (action === 11) return resolved;
    if (action === 10 && validation) {
      const { loaded, group } = resolved[checked++];
      await check(loaded, group, validation.context);
    } else if (action === 9) {
      validation = { context: await open() };
    } else if (action <= 8) {
      const page = groups.slice(resolved.length, resolved.length + action);
      resolved.push(...await Promise.all(page.map(async group => ({ group, loaded: await load(group) }))));
    } else {
      throw new Error('Invalid pipeline validation step.');
    }
  }
}

const outcomes = { accepted: 1, rejected: 2, canceled: 3 } as const;
const admissions = { cancel: 1, ack: 2, history: 3, delivery: 4 } as const;
const gates = ['suppress', 'cancel', 'accepted', 'rejected', 'rollbackQuiet', 'rollback', 'ack', 'release', 'undo'] as const;
export function pipelineAdmission(stage: keyof typeof admissions, facts: {
  previous?: keyof typeof outcomes; id?: string; success?: boolean; failed?: boolean; canceled?: boolean;
  rejected?: boolean; connected?: boolean; expected?: number; accepted?: number; sent?: boolean;
}) {
  const code = generationRules().pipelineAdmission(admissions[stage], facts.previous ? outcomes[facts.previous] : 0,
    +!!facts.id, +!!facts.success, +!!facts.failed, +!!facts.canceled, +!!facts.rejected, +!!facts.connected,
    facts.expected ?? 0, facts.accepted ?? 0, +!!facts.sent);
  return gates[code] ?? 'suppress';
}

// Later checkpoints run through runnerSettlement with the current worker and row.
const settlements = ['unknown', 'decode', 'rejected'] as const;
export function pipelineSettle(response: { ok: boolean; status: number }) {
  const code = generationRules().pipelineSettle(1, +response.ok, response.status, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  return settlements[code] ?? 'unknown';
}
