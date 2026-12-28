import type { BigIntStats } from 'node:fs';
import { generationRules } from './GenerationRules';

let address: number | undefined;
function label(value: unknown) {
  const rules = generationRules();
  address ??= rules.blood_alloc(32, 16);
  if (typeof value !== 'string' || !value.length || value.length > 32) return 0;
  const buffer = new Uint8Array(rules.memory.buffer, address, 32);
  for (let i = 0; i < value.length; ++i) {
    const c = value.charCodeAt(i);
    if (c > 127) return 0;
    buffer[i] = c;
  }
  return value.length;
}

export const enum TransferMethod { Copy, Restore, Cloud, Move }
export const enum FileCheck { Open, Snapshot, Published, Linked }

export function workerPlan(name: unknown) {
  const length = label(name);
  const plan = generationRules().fsWorkerPlan(address!, length);
  return { flags: plan & 255, timeoutMs: (plan >>> 8) || undefined };
}

export function moveRetry(code: unknown, attempt: number, limit: number, link = false) {
  const length = label(code);
  return length ? generationRules().fsRetry(address!, length, attempt, limit, +link) : 0;
}

// Avoid truncating 64-bit filesystem facts at the WASM boundary.
export function sameEntry(current: BigIntStats | null, expected: BigIntStats, phase: FileCheck) {
  if (!current) return false;
  return !!generationRules().fsIdentity(phase,
    +(current.ino === expected.ino && current.dev === expected.dev), +(current.mode === expected.mode),
    +(current.size === expected.size && current.mtimeNs === expected.mtimeNs),
    +(expected.isDirectory() && !expected.isSymbolicLink()));
}

export function transferOperation(moving: boolean, cloud: boolean, exact: boolean) {
  const code = generationRules().fsOperation(+moving, +cloud, +exact);
  return { method: (code & 255) as TransferMethod, concurrency: code >>> 8 };
}

// Large listings and base64 uploads can span thousands of pipe chunks.
// Inspect each decoded chunk once, without rescanning its accumulated prefix.
export function* workerLines(pending: string[], chunk: string) {
  let start = 0;
  while (start < chunk.length) {
    const end = chunk.indexOf('\n', start);
    if (end < 0) {
      pending.push(chunk.slice(start));
      return;
    }
    const part = chunk.slice(start, end);
    const line = (pending.length ? pending.join('') + part : part).trim();
    pending.length = 0;
    start = end + 1;
    if (line) yield line;
  }
}
