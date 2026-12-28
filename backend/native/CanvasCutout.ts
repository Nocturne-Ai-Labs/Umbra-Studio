import { generationRules } from './GenerationRules';

// One synchronous frame per WASM instance. The service owns the persistent
// records, so independent instances cannot cancel each other's uploads.
const slots = 129 * 5;
let address: number | undefined;
let records: Float64Array;
let text: Buffer;
function frame() {
  const api = generationRules();
  address ??= api.blood_alloc(slots * 8 + 128, 16);
  if (!records || records.buffer !== api.memory.buffer) {
    records = new Float64Array(api.memory.buffer, address, slots);
    text = Buffer.from(api.memory.buffer, address + slots * 8, 128);
  }
  return address;
}
function token(value: unknown, offset = 0) {
  return typeof value === 'string' && value.length <= 64 ? text.write(value, offset, 64, 'utf8') : 0;
}

export function cutoutCanceled() {
  return new DOMException('Background removal canceled.', 'AbortError');
}

export class CanvasCutoutLedger {
  private readonly entries = new Float64Array(slots);

  request(id: string, cancel: boolean, active = 0, duplicate = false, aborted = false, now = Date.now()) {
    const page = frame();
    // Empty ledgers have no rows to transfer. Admission only changes
    // persisted rows when at least one cancellation expires.
    const count = this.entries[0];
    if (count) records.set(this.entries);
    else records[0] = 0;
    const result = generationRules().canvasCutoutRequest(page, slots, page + slots * 8, token(id),
      +cancel, now, active, +duplicate, +aborted);
    if (cancel || records[0] !== count) this.entries.set(records);
    switch (result) {
      case 0: return;
      case 2: throw cutoutCanceled();
      case 3: throw new Error('This Canvas background-removal request is already running.');
      case 4: throw new Error('Two CPU background removals are already running. Wait for one to finish and retry.');
      default: throw new Error('A valid Canvas background-removal request id is required.');
    }
  }
}

const steps = { probe: 0, input: 1, result: 2, output: 3, complete: 4 } as const;
type Evidence = {
  available?: boolean; reason?: string; result?: Record<string, unknown>;
  size?: number; read?: number; observed?: number;
};
export function requireCutout(phase: keyof typeof steps, signal: AbortSignal, current: boolean, evidence: Evidence) {
  const pointer = frame() + slots * 8;
  const decision = generationRules().canvasCutoutStep(steps[phase], +current, +signal.aborted,
    evidence.size ?? +(evidence.available === true), evidence.read ?? evidence.size ?? 0, evidence.observed ?? 0,
    pointer, token(evidence.result?.provider), pointer + 64, token(evidence.result?.mask, 64));
  switch (decision) {
    case 0: return;
    case 1:
      signal.throwIfAborted();
      throw cutoutCanceled();
    case 2: throw new Error(evidence.reason || 'Canvas CPU background removal is unavailable.');
    case 3: throw new Error('Choose a nonempty image smaller than 256 MB.');
    case 4: throw new Error('The Canvas worker did not return a CPU soft-alpha cutout.');
    default: throw new Error('The CPU cutout exceeds the supported output size.');
  }
}

const events = { abort: 0, timeout: 1, close: 2, error: 3, settle: 4 } as const;
const effects = ['ignore', 'stop', 'join', 'spawn-error', 'signal-error', 'canceled', 'timeout', 'diagnostic', 'success'] as const;
export class CanvasCutoutWorker {
  private readonly rules = generationRules();
  private state = 0;
  readonly timeout = this.rules.canvasCutoutWorker(0, 5, 0, 0, 0);
  readonly tail = this.rules.canvasCutoutWorker(0, 6, 0, 0, 0);

  next(event: keyof typeof events, aborted = false, signalFailed = false, failed = false) {
    const reply = this.rules.canvasCutoutWorker(this.state, events[event], +aborted, +signalFailed, +failed);
    this.state = reply >>> 8;
    return effects[reply & 255];
  }
}
