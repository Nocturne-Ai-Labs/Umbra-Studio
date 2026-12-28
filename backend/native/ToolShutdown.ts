import type { ChildProcess } from 'node:child_process';
import { generationRules } from './GenerationRules';

export type ToolIdentity = { pid: number; started: string; parent: number };
// Never truncate a fractional, negative or oversized process identifier to
// a different, valid PID when crossing the u32 boundary.
function word(value?: number | null) {
  return value != null && Number.isInteger(value) && value > 0 && value <= 0xffffffff ? value : 0;
}

type Selection =
  | { phase: 'probe' }
  | { phase: 'children'; tracked: number | null }
  | { phase: 'stable'; tracked: number | null; identities: Map<number, ToolIdentity>; parents: Map<number, number> }
  | { phase: 'remnants' | 'survivors'; tracked: number | null; members: Set<number> };
const selection = { probe: 0, children: 1, stable: 2, remnants: 3, survivors: 4 };
const rosterSize = 256;
let roster: number | undefined;

// Each batch is consumed synchronously. New signature matches cannot
// promote themselves into the captured family or authorize cleanup.
export function shutdownRoster(pids: number[], filter: Selection, host = process.pid) {
  const api = generationRules();
  roster ??= api.blood_alloc(4 * 4 * rosterSize, 16);
  const rows = new Uint32Array(api.memory.buffer, roster, rosterSize * 4);
  const tracked = filter.phase === 'probe' ? 0 : word(filter.tracked);
  const result: number[] = [];
  for (let start = 0; start < pids.length; start += rosterSize) {
    const size = Math.min(rosterSize, pids.length - start);
    for (let i = 0; i < size; ++i) {
      const r = 4 * i, pid = pids[start + i];
      rows[r] = word(pid);
      if (filter.phase === 'stable') {
        const observed = filter.identities.get(pid);
        rows[r + 1] = word(observed?.pid);
        rows[r + 2] = word(observed?.parent);
        rows[r + 3] = word(filter.parents.get(pid));
      } else if ('members' in filter) rows[r + 1] = +filter.members.has(pid);
    }
    const keep = api.toolShutdownRoster(selection[filter.phase], tracked, word(host), roster, size * 4);
    if (keep > size) throw Error('Invalid process inventory size.');
    for (let i = 0; i < keep; ++i) result.push(rows[i]);
  }
  return result;
}

export const identityBatch = 64;
let source: number | undefined;
let rowsPointer: number | undefined;
let capacity = 0;

// CIM returns one block in arbitrary PID order. Linux supplies one stat
// record per PID. Keep original record boundaries even for names containing
// spaces, parentheses or newlines. Blood returns exact creation-time spans.
export function readIdentityRecords(pids: number[], records: string | string[], result: Map<number, ToolIdentity>, host = process.pid) {
  if (!pids.length || pids.length > identityBatch) return;
  const windows = typeof records === 'string';
  if (!windows && records.length !== pids.length) return;
  const text = windows ? records : records.join('');
  if (!text || text.length > identityBatch * 4096) return;
  const api = generationRules();
  if (text.length > capacity) {
    capacity = Math.max(4096, 2 ** Math.ceil(Math.log2(text.length)));
    source = api.blood_alloc(2 * capacity, 16);
  }
  rowsPointer ??= api.blood_alloc(4 * 6 * identityBatch, 16);
  const rows = new Uint32Array(api.memory.buffer, rowsPointer, pids.length * 6);
  Buffer.from(api.memory.buffer, source!, text.length * 2).write(text, 'utf16le');
  let start = 0;
  for (let i = 0; i < pids.length; ++i) {
    rows[i * 6] = word(pids[i]);
    rows[i * 6 + 1] = start;
    if (!windows) start += records[i].length;
    rows[i * 6 + 2] = start;
  }
  if (!api.toolProcessRecord(+windows, word(host), source!, text.length, rowsPointer, rows.length)) return;
  for (let i = 0; i < rows.length; i += 6) {
    const pid = rows[i], end = rows[i + 5];
    if (end) result.set(pid, { pid, parent: rows[i + 3], started: text.slice(rows[i + 4], end) });
  }
}

export type ShutdownIO = {
  windows: boolean;
  host: number;
  identity(pid: number): Promise<ToolIdentity | undefined>;
  command(file: 'taskkill.exe' | 'pkill', args: string[], timeout: number): Promise<boolean>;
  signalMember(pid: number): void;
  wait(child: ChildProcess, milliseconds: number): Promise<boolean>;
  error(label: string, error: unknown): void;
};

const steps = [
  'refuse', 'inspect', 'tree', 'interrupt', 'inspectTerm', 'familyTerm', 'confirmTerm', 'term',
  'inspectKill', 'familyKill', 'confirmKill', 'kill', 'member', 'readMember', 'killMember', 'termMember', 'done', 'cancel',
] as const;
// Linux start ticks and CIM creation ticks fit in 20 decimal digits.
// Marshal both strings losslessly for one synchronous decision. Overlong
// records become missing evidence, never a truncated match.
const stampWidth = 20;
let stamps: number | undefined;
function shutdownStep(phase: number, io: ShutdownIO, pid: number | undefined, livePid: number | undefined,
  closed: boolean, current: boolean, original?: ToolIdentity, observed?: ToolIdentity) {
  const api = generationRules();
  stamps ??= api.blood_alloc(stampWidth * 4, 16);
  const units = new Uint16Array(api.memory.buffer, stamps, stampWidth * 2);
  function write(offset: number, text = '') {
    if (text.length > stampWidth) return 0;
    for (let i = 0; i < text.length; ++i) units[offset + i] = text.charCodeAt(i);
    return text.length;
  }
  return api.toolShutdownStep(phase, +io.windows, word(pid), word(io.host), word(livePid),
    +(pid == null), +closed, +current, word(original?.pid), word(observed?.pid), word(observed?.parent),
    stamps, write(0, original?.started), stamps + stampWidth * 2, write(stampWidth, observed?.started));
}
const exited = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

// A successful OS command is not proof of exit. Only a closed tracked
// handle (or no initial handle) can complete the direct-child sequence.
export async function shutdownChild(io: ShutdownIO, child: ChildProcess | null, label: string, current: () => boolean) {
  const pid = child?.pid;
  let original: ToolIdentity | undefined;
  let observed: ToolIdentity | undefined;
  let closed = false;
  const step = (phase: number) => {
    const gone = closed || !!child && exited(child);
    return shutdownStep(phase, io, pid, child?.pid, gone, !gone && !!pid && current(), original, observed);
  };
  let plan = step(0);
  if (steps[plan] === 'inspect') {
    original = observed = await io.identity(pid!);
    plan = step(plan);
  }
  try {
    for (;;) {
      const action = plan & 255;
      const timeout = plan >>> 8;
      const next = steps[action];
      switch (next) {
        case 'done': return true;
        case 'tree':
          await io.command('taskkill.exe', ['/PID', String(pid), '/T', '/F'], timeout);
          closed = await io.wait(child!, timeout);
          break;
        case 'interrupt':
        case 'term':
        case 'kill':
          child!.kill(next === 'interrupt' ? 'SIGINT' : next === 'term' ? 'SIGTERM' : 'SIGKILL');
          closed = await io.wait(child!, timeout);
          break;
        case 'inspectTerm':
        case 'confirmTerm':
        case 'inspectKill':
        case 'confirmKill':
          observed = await io.identity(pid!);
          break;
        case 'familyTerm':
        case 'familyKill':
          await io.command('pkill', [next === 'familyTerm' ? '-TERM' : '-KILL', '-P', String(pid)], timeout);
          break;
        default: return false;
      }
      plan = step(action);
    }
  } catch (error) {
    io.error(label, error);
    return false;
  }
}

// Re-observe each survivor immediately before its own signal. Only the
// static inventory filters are batched. A generation change stops the pass.
export async function shutdownMembers(io: ShutdownIO, before: Map<number, ToolIdentity>, candidates: number[], current: () => boolean) {
  let stopped = true;
  for (const pid of new Set(candidates)) {
    const captured = before.get(pid);
    const initial = shutdownStep(12, io, pid, pid, false, current(), captured);
    if (steps[initial] === 'cancel') return false;
    if (steps[initial] !== 'readMember') { stopped = false; continue; }
    const latest = await io.identity(pid);
    const plan = shutdownStep(13, io, pid, pid, false, current(), captured, latest);
    try {
      switch (steps[plan & 255]) {
        case 'cancel': return false;
        case 'killMember':
          if (!await io.command('taskkill.exe', ['/PID', String(pid), '/F'], plan >>> 8)) stopped = false;
          break;
        case 'termMember': io.signalMember(pid); break;
        default: stopped = false;
      }
    } catch { stopped = false; }
  }
  return stopped;
}
