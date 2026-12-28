import { onboardingRules } from './OnboardingPolicy';

// Keep the setup CLI importable on a source checkout before its first build.
// Log storage itself uses Setup's embedded, validated module exclusively.
const page = 8192;
let shared: { ptr: number; spans: number; count: number; lines: number; width: number; error: number } | undefined;
export function logLimits() {
  if (shared) return shared;
  const api = onboardingRules();
  const lines = api.setupLogStorage(4, 0, 0, 0);
  const width = api.setupLogStorage(4, 1, 0, 0);
  const error = api.setupLogStorage(4, 2, 0, 0);
  const count = 4 + lines * 2;
  const ptr = api.blood_alloc(page * 2 + count * 4, 16);
  if (!ptr) throw new Error('Unable to reserve Setup log scratch space.');
  return shared = { ptr, spans: ptr + page * 2, count, lines, width, error };
}

export function validSetupJobId(id: string) {
  if (typeof id !== 'string' || id.length !== 36) return false;
  const api = onboardingRules(), { ptr } = logLimits();
  const units = new Uint16Array(api.memory.buffer, ptr, id.length);
  try {
    for (let i = 0; i < units.length; i++) units[i] = id.charCodeAt(i);
    return !!api.setupLogId(ptr, units.length);
  } finally { units.fill(0); }
}

// Only redacted output crosses this boundary. No retained strings, tokens
// or source paths. Reacquire views after allocations and clear even on error.
export function appendSetupTail(lines: string[], safe: string) {
  const api = onboardingRules(), { ptr, spans, count } = logLimits();
  const units = new Uint16Array(api.memory.buffer, ptr, page);
  const ranges = new Uint32Array(api.memory.buffer, spans, count);
  let end = safe.length;
  let used = 0;
  try {
    for (;;) {
      const start = Math.max(0, end - page);
      const length = end - start;
      used = Math.max(used, length);
      for (let i = 0; i < length; i++) units[i] = safe.charCodeAt(start + i);
      const action = api.setupLogTail(ptr, length, start, lines.length, spans, count);
      if (action === 2) break;
      if (action !== 1 || start === 0) throw new Error('Invalid Setup log tail.');
      end = start;
    }
    if (ranges[3]) lines.splice(0, ranges[3]);
    for (let i = ranges[0]; i > 0; i--) {
      const at = 2 + i * 2, start = ranges[at];
      lines.push(safe.slice(start, start + ranges[at + 1]));
    }
  } finally {
    units.fill(0, 0, used);
    ranges.fill(0);
  }
}

export const enum Check { Recover, Busy, Latest, Retain, Confirm, Admit }
export const enum Decision { Skip, Probe, Include, Recover, Busy, Recheck, Remove, Admit }
export const enum Evidence { Local = 8, Known = 16, Unchanged = 32 }
export type Writer = { phase: number; flags: number; pid: number };
type Metadata = { id: string; phase: string; ownerPid?: number; startedAt: string; lines: unknown };

export function writer(job: Metadata, id: string): Writer {
  const phase = ['running', 'complete', 'failed', 'cancelled'].indexOf(job.phase) + 1;
  const valid = Array.isArray(job.lines) && typeof job.startedAt === 'string';
  const pid = Number.isSafeInteger(job.ownerPid) && job.ownerPid! > 0 ? job.ownerPid! : 0;
  return { phase, pid, flags: +(job.id === id) | (+valid << 1) | (+!!pid << 2) };
}

export function checkWriter(check: Check, owner: Writer, probe: (pid: number) => void, evidence = 0, rank = 0) {
  const api = onboardingRules();
  const flags = owner.flags | evidence;
  const action = api.setupLogState(check, owner.phase, flags, rank);
  if (action !== Decision.Probe) return action;
  // Access denied or a reused PID can delay recovery. Neither proves death.
  let gone = false;
  try { probe(owner.pid); }
  catch (error) { gone = (error as NodeJS.ErrnoException).code === 'ESRCH'; }
  return api.setupLogState(check, owner.phase, flags | 64 | (+gone << 7), rank);
}

export const enum FileType { Manifest = 1, Download = 2 }
export const enum Append { Skip, Line, Marker }
export function withinLimit(file: FileType, size: number) {
  return !!onboardingRules().setupLogStorage(file, 0, size, 0);
}
export function nextAppend(open: boolean, status: { bytes: number; truncated: boolean; error: string } | undefined, safe: string) {
  const flags = +open | (+!!status << 1) | (+!!status?.error << 2) | (+!!status?.truncated << 3);
  return onboardingRules().setupLogStorage(0, flags, status?.bytes ?? 0, Buffer.byteLength(safe));
}

// A UTF-16 character cap alone can still overflow the download ceiling.
// Buffer.write stops at a complete UTF-8 code point, even for astral text.
export function finalSetupSummary(used: number, phase: string, step: string, error: string) {
  const { width, error: errorWidth } = logLimits();
  const header = '\n[Setup job ' + phase + '] ' + step.slice(0, width) + '\n';
  const budget = onboardingRules().setupLogStorage(3, 0, used, Buffer.byteLength(header) + 1);
  if (!budget) throw new Error('Saved setup log exceeds its resource limit.');
  const detail = error.slice(0, errorWidth);
  if (Buffer.byteLength(detail) <= budget) return header + detail + '\n';
  const out = Buffer.allocUnsafe(budget);
  const length = out.write(detail, 'utf8');
  return header + out.toString('utf8', 0, length) + '\n';
}
