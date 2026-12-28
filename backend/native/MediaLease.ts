import { generationRules } from './GenerationRules';

// A single synchronous WASM frame. Service-owned maps keep the original
// controller keys. Only cancellation IDs, timestamps and batch names cross it.
const capacity = 4096 + 1;
let address: number | undefined;
let text: Buffer;
let stamps: Float64Array;
function frame() {
  const api = generationRules();
  address ??= api.blood_alloc(128 + capacity * 8, 16);
  if (!text || text.buffer !== api.memory.buffer) {
    text = Buffer.from(api.memory.buffer, address, 128);
    stamps = new Float64Array(api.memory.buffer, address + 128, capacity);
  }
  return address;
}

function token(value: string) {
  return typeof value === 'string' && value.length <= text.length ? text.write(value, 0, text.length, 'utf8') : 0;
}

const cancelEvents = ['validate', 'register', 'cancel', 'release'] as const;
const outcomes = ['admit', 'invalid', 'duplicate', 'full', 'abort', 'remember', 'evict', 'prune', 'release'] as const;

export function mediaCancelStep(event: typeof cancelEvents[number], id: string, live = false,
  now = 0, earliest = 0, count = 0, active = 0, remembered = false, aborted = false) {
  const pointer = frame();
  const flags = +live | (+remembered << 1) | (+aborted << 2);
  const value = generationRules().mediaCancelStep(pointer, token(id), cancelEvents.indexOf(event),
    now, earliest, count, active, flags);
  return outcomes[value] ?? 'invalid';
}

// Called only on possible expiry. Keep survivors in insertion order,
// including a refreshed ID whose new timestamp is out of order.
export function pruneMediaCancellations(entries: Map<string, number>, now: number) {
  const pointer = frame() + 128;
  const keys = Array.from(entries.keys());
  let next = 1;
  for (const time of entries.values()) stamps[next++] = time;
  const count = generationRules().mediaCancelPrune(pointer, next, now);
  for (let i = 1; i <= count; i++) entries.delete(keys[stamps[i]]);
  return entries.size ? stamps[0] : Infinity;
}

export function mediaStagePath(name: string) {
  const pointer = frame();
  return generationRules().mediaStagePath(pointer, token(name)) === 0;
}
