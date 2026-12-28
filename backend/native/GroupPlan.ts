import { generationRules } from './GenerationRules';

// The two views share storage only within this adapter. No await, caller
// callback, text conversion or retained reference can span a scratch page.
const capacity = 1024, words = 4 * capacity;
let base: number | undefined, slots: Uint32Array | undefined, columns: Float64Array | undefined;
function scratch() {
  const api = generationRules();
  base ??= api.blood_alloc(words * 8, 16);
  if (!slots || !columns || slots.buffer !== api.memory.buffer) {
    slots = new Uint32Array(api.memory.buffer, base, capacity + 2);
    columns = new Float64Array(api.memory.buffer, base, words);
  }
  return { api, pointer: base, slots, columns };
}

type Named = { requestId: string };
type Position<T extends Named> = {
  source: T | undefined; destination: T | undefined; first: number; second: number;
};

// Each edit owns two request IDs. Locate both in a single pass. Cache only
// positive indices and check each against the current array on every read.
// A same-ID successor must be returned to identity checks, never hidden by
// the cursor. A miss is valid only on this synchronous turn.
export function groupLocator<T extends Named>(rows: () => readonly T[], sourceId: string, targetId = '') {
  let first = -1, second = -1;
  return (wanted: 'source' | 'destination' | 'both' = 'both'): Position<T> => {
    const live = rows();
    const mask = (wanted !== 'destination' && sourceId ? 1 : 0) | (wanted !== 'source' && targetId ? 2 : 0);
    if (first >= 0 && live[first]?.requestId !== sourceId) first = -1;
    if (second >= 0 && live[second]?.requestId !== targetId) second = -1;
    if (((mask & 1) && first < 0) || ((mask & 2) && second < 0)) {
      const { api, pointer, slots } = scratch();
      for (let offset = 0; offset < live.length; offset += capacity) {
        const count = Math.min(capacity, live.length - offset);
        for (let i = 0; i < count; ++i) {
          const id = live[offset + i].requestId;
          slots[2 + i] = +(id === sourceId) | (+(id === targetId) << 1);
        }
        const result = api.groupLocate(pointer, count + 2, offset, mask);
        if (!result) throw new Error('Invalid queue group lookup.');
        if (result === 2) break;
      }
      if (mask & 1) first = live.length ? slots[0] - 1 : -1;
      if (mask & 2) second = live.length ? slots[1] - 1 : -1;
    }
    return { source: first < 0 ? undefined : live[first], destination: second < 0 ? undefined : live[second],
      first, second };
  };
}

export function groupOccupied(controller: Position<Named>, queue: Position<Named>, worker: boolean) {
  return !!generationRules().groupSettlement(1, controller.second, queue.second, +worker, 0, 0, 0);
}

// Resolve both plans before either live array changes. The host splices
// the exact retiring source and delegates insertion to groupPlacement.
export function groupCleanup<T extends Named>(positions: Position<T>, source: T | undefined, destination: T, retire: boolean) {
  const { first, second } = positions;
  const flags = generationRules().groupSettlement(2, first, second, 0, +(positions.source === source),
    +(positions.destination === destination), +retire);
  if (!flags) return null;
  return {
    remove: (flags & 3) === 2 ? first : -1,
    current: flags === 1 ? first : -1,
    added: flags & 4 ? second - 1 : second,
  };
}

type Locked = {
  promptIndex: number; prompt: string; promptId: string; setId: number; outputSubfolder: string; styleName: string;
};
type Incoming = { promptSetIds: number[]; promptOutputSubfolders: string[]; promptStyleNames: string[] };

export function groupRevisionRows<R extends Locked, G extends { seed: number }>(
  requestId: string, locked: readonly R[], sets: readonly number[], keep: readonly number[],
  text: readonly string[], incoming: Incoming, generations: readonly G[], now: number,
) {
  const length = locked.length + keep.length;
  const prompts = new Array<string>(length), ids = new Array<string>(length);
  const folders = new Array<string>(length), styles = new Array<string>(length);
  const pending = (promptIndex: number, j: number, seed: number) => ({
    requestId, promptIndex, prompt: text[keep[j]], promptId: '', seed, generation: generations[j],
    setId: incoming.promptSetIds[j], outputSubfolder: incoming.promptOutputSubfolders[j],
    styleName: incoming.promptStyleNames[j], status: 'pending' as const, updatedAt: now,
  });
  const rows = new Array<R | ReturnType<typeof pending>>(length);
  const { api, pointer, columns } = scratch();
  for (let offset = 0; offset < length; offset += capacity) {
    const count = Math.min(capacity, length - offset);
    for (let i = 0; i < count; ++i) {
      const index = offset + i, row = locked[index], at = i * 4;
      if (row) {
        columns[at] = +!!row.promptId;
        columns[at + 1] = +!!row.outputSubfolder;
        columns[at + 2] = +!!row.styleName;
      } else columns[at + 3] = generations[index - locked.length].seed;
    }
    if (!api.groupRevisionRows(pointer, count * 4, 1, offset, locked.length)) throw new Error('Invalid queue revision.');
    for (let i = 0; i < count; ++i) {
      const index = offset + i, mask = columns[i * 4];
      if (mask & 1) {
        const row = locked[index];
        rows[index] = { ...row, promptIndex: index, updatedAt: now };
        ids[index] = mask & 2 ? row.promptId : '';
        folders[index] = mask & 4 ? String(row.outputSubfolder).trim() : '';
        styles[index] = mask & 8 ? String(row.styleName).trim() : '';
      } else {
        const row = pending(index, index - locked.length, columns[i * 4 + 3]);
        rows[index] = row;
        ids[index] = row.promptId;
        folders[index] = row.outputSubfolder;
        styles[index] = row.styleName;
      }
      prompts[index] = rows[index].prompt;
    }
  }
  return { rows, prompts, ids, folders, styles, promptSetIds: [...sets, ...incoming.promptSetIds] };
}

type Tail = { entries: readonly (Record<string, unknown> | null)[]; seeds: readonly string[] };
const stages = { task: 2, queued: 3, history: 4 } as const;
export function groupRevisionMetadata<T>(
  stage: keyof typeof stages, locked: readonly Pick<Locked, 'promptIndex' | 'setId'>[], tail: Tail,
  entries?: readonly T[], seeds?: readonly string[],
) {
  const nextEntries = new Array<T | Tail['entries'][number]>(locked.length + tail.entries.length);
  const nextSeeds = stage === 'task' ? [] : new Array<string>(locked.length + tail.seeds.length);
  const { api, pointer, columns } = scratch();
  for (let offset = 0; offset < locked.length; offset += capacity) {
    const count = Math.min(capacity, locked.length - offset);
    for (let i = 0; i < count; ++i) {
      const index = locked[offset + i].promptIndex;
      columns[4 * i] = +(entries?.[index] != null);
      columns[4 * i + 1] = +!!seeds?.[index];
    }
    if (!api.groupRevisionRows(pointer, count * 4, stages[stage], offset, locked.length)) {
      throw new Error('Invalid queue revision metadata.');
    }
    for (let i = 0; i < count; ++i) {
      const j = offset + i, row = locked[j], index = row.promptIndex, mask = columns[4 * i];
      nextEntries[j] = mask & 2 ? entries![index] : null;
      if (mask & 4) nextSeeds[j] = seeds![index];
      if (mask & 8) nextSeeds[j] = row.setId + ':' + index;
    }
  }
  for (let j = 0; j < tail.entries.length; ++j) nextEntries[locked.length + j] = tail.entries[j];
  if (stage !== 'task') for (let j = 0; j < tail.seeds.length; ++j) nextSeeds[locked.length + j] = tail.seeds[j];
  return { promptEntries: nextEntries, promptSeedGroupIds: nextSeeds };
}

