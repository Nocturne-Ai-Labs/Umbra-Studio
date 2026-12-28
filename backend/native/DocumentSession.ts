import { generationRules } from './GenerationRules';

// One bounded page for an ASCII intent or four session clocks.
let pointer: number | undefined;
let bytes: Uint8Array | undefined;
let clocks: Float64Array | undefined;

function scratch() {
  const api = generationRules();
  pointer ??= api.blood_alloc(32, 16);
  if (!bytes || bytes.buffer !== api.memory.buffer) {
    bytes = new Uint8Array(api.memory.buffer, pointer, 32);
    clocks = new Float64Array(api.memory.buffer, pointer, 4);
  }
  return { api, pointer, bytes, clocks: clocks! };
}

function ascii(page: Uint8Array, at: number, value: unknown, limit: number) {
  if (typeof value !== 'string' || value.length > limit) return 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code > 127) return 0;
    page[at + i] = code;
  }
  return value.length;
}

const asNumber = (value: unknown) => typeof value === 'number' ? value : Number.NaN;
const owner = { file: 1, revision: 2, reuse: 3, open: 4, editor: 5, storage: 6 } as const;
export function sessionOwner(stage: keyof typeof owner, same: boolean, hasDocument = false,
  dirty = false, revision?: number, expected?: unknown) {
  return generationRules().documentSessionOwner(owner[stage], +same, +hasDocument, +dirty,
    asNumber(revision), asNumber(expected), +(expected === null));
}

const recovery = { reuse: 1, compare: 2, commit: 3, selection: 4 } as const;
const results = ['stop', 'draft', 'compare', 'clean', 'dirty', 'open'] as const;
export function sessionRecovery(stage: keyof typeof recovery, record: { dirty?: boolean; file: string | null } | null,
  file: string | undefined, facts: { present?: boolean; same?: boolean; draft?: boolean; saved?: boolean }) {
  return results[generationRules().documentSessionRecovery(recovery[stage], +(record?.dirty === true),
    +(!!file && file === record?.file), +!!facts.present, +!!facts.same, +!!facts.draft, +!!facts.saved)] ?? 'stop';
}

const open = { inspect: 1, read: 2, verify: 3 } as const;
const opens = ['conflict', 'reuse', 'load', 'bind', 'reread'] as const;
export function sessionOpen(stage: keyof typeof open, active: boolean, dirty: boolean,
  current?: string | null, previous?: string | null, healed = false) {
  return opens[generationRules().documentSessionOpen(open[stage], +active, +dirty,
    +!!current, +(current === previous), +healed)] ?? 'conflict';
}

const write = { update: 1, editor: 2, commit: 3 } as const;
const plans = ['invalid', 'draft', 'card', 'dirty', 'stale', 'missing', 'intent', 'detached', 'create', 'duplicate'] as const;
export function sessionWrite(stage: keyof typeof write, facts: {
  intent?: string; save?: boolean; force?: boolean; dirty?: boolean; present?: boolean; same?: boolean; active?: boolean;
}) {
  const { api, bytes, pointer } = scratch();
  const length = ascii(bytes, 0, facts.intent, 32);
  return plans[api.documentSessionWrite(pointer, length, write[stage], +!!facts.save, +!!facts.force, +!!facts.dirty,
    +!!facts.present, +!!facts.same, +!!facts.active)] ?? 'invalid';
}

const transitions = { edit: 1, save: 2, clear: 3, restore: 4, preview: 5 } as const;
type Times = { revision: number; lastSavedAt: number; updatedAt: number };
export function sessionClock(stage: keyof typeof transitions, current: Times, now = Date.now()) {
  const { api, clocks, pointer } = scratch();
  clocks[0] = current.revision;
  clocks[1] = current.lastSavedAt;
  clocks[2] = current.updatedAt;
  clocks[3] = now;
  const code = api.documentSessionClock(pointer, 4, transitions[stage]);
  if (!code) throw new Error('Invalid Power Prompter session clock.');
  return { revision: clocks[0], dirty: code === 2, lastSavedAt: clocks[1], updatedAt: clocks[2] };
}
