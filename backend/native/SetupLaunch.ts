import { generationRules } from './GenerationRules';

export const enum SetupStage {
  Open, Files, Found, Health, Ready, Available, Claim, Session, Status, Shutdown, Verified, Poll,
  Preflight, ReserveShutdown, Release, Consume, Timeout, Child,
}
export const enum SetupAction {
  Invalid, Busy, Join, Check, Discover, Probe, Bundle, Source, Reuse, Bootstrap, Ignore, Track,
  Available, Unavailable, Maintenance, Status, Fresh, Job, Development, Release, Consume, Failed, Standalone,
}

export function setupStep(stage: SetupStage, a = 0, b = 0, c = 0, d = 0, elapsed = 0): number {
  const result = generationRules().setupLaunchStep(stage, a, b, c, d, elapsed);
  if (stage !== SetupStage.Poll && (result <= SetupAction.Invalid || result > SetupAction.Failed)) {
    throw new Error('Invalid Setup launch decision.');
  }
  return result;
}

// No view into shared memory survives an await. Keep a small reusable page
// for source bytes and a fixed table of (offset, length, replacement) edits.
const page = 65536, overlap = 96, capacity = 1 + 3 * 64;
const dataSize = page + overlap;
const recordSize = 8192;
let workspace: number | undefined;
function area() {
  const api = generationRules();
  const pointer = workspace ??= api.blood_alloc(dataSize + 4 * capacity, 16);
  return { api, pointer };
}

export const enum SetupTimer { Ready, Discovery, Session }
export function setupTimeout(timer: SetupTimer) {
  const ms = generationRules().setupLaunchStep(SetupStage.Timeout, timer, 0, 0, 0, 0);
  if (!(ms > 0)) throw new Error('Invalid Setup timeout.');
  return ms;
}

export const enum SetupFile { Required = 1, Source = 23 }
export function setupTemplate(kind: SetupFile | SetupAction) {
  const { api, pointer } = area();
  const size = api.setupLaunchText(kind, pointer, 512);
  if (!(size > 0 && size <= 512)) throw new Error('Invalid Setup launch template.');
  return Buffer.from(api.memory.buffer, pointer, size).toString('utf8').split('\n');
}

function parseReady(line: Buffer) {
  const { api, pointer } = area();
  const data = new Uint8Array(api.memory.buffer, pointer, line.length);
  data.set(line);
  try {
    const offset = api.setupReadyLine(pointer, line.length);
    return offset > 0 && offset < line.length ? line.toString('ascii', offset) : '';
  } finally {
    data.fill(0);
  }
}

// Discard an oversized line up to its terminator instead of parsing a
// potentially valid-looking suffix. Both launchers print a newline.
export function setupOutput() {
  const record = Buffer.alloc(recordSize + 1);
  let size = 0;
  let overflow = false;
  return (chunk: Buffer | string, receive: (url: string) => boolean) => {
    const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    for (let start = 0; start < bytes.length;) {
      const end = bytes.indexOf(10, start);
      const count = (end < 0 ? bytes.length : end) - start;
      if (size + count > record.length) overflow = true;
      if (!overflow) {
        bytes.copy(record, size, start, start + count);
        size += count;
      }
      if (end < 0) return;
      const length = size && record[size - 1] === 13 ? size - 1 : size;
      const url = !overflow && length ? parseReady(record.subarray(0, length)) : '';
      record.fill(0, 0, size);
      size = 0;
      overflow = false;
      if (url && receive(url)) return;
      start = end + 1;
    }
  };
}

const replacements = new Map<number, Buffer>();
function replacement(kind: number) {
  const cached = replacements.get(kind);
  if (cached) return cached;
  const { api, pointer } = area();
  const size = api.vhsPatchText(kind, pointer, overlap);
  if (!(size > 0 && size <= overlap)) throw new Error('Invalid VHS compatibility replacement.');
  const data = Buffer.from(new Uint8Array(api.memory.buffer, pointer, size));
  replacements.set(kind, data);
  return data;
}

export async function patchVhsSource(source: Buffer) {
  const invalid = () => new Error('Invalid VHS compatibility plan.');
  const parts: Buffer[] = [];
  let head = 0, count = 0, offset = 0;
  while (offset < source.length) {
    const { api, pointer } = area();
    const input = source.subarray(offset, offset + dataSize);
    const slots = pointer + dataSize;
    new Uint8Array(api.memory.buffer, pointer, input.length).set(input);
    const end = api.vhsPatchSite(pointer, input.length, Math.min(page, input.length), slots, capacity);
    if (end < 1 || end > capacity || (end - 1) % 3) throw invalid();
    const ops = new Uint32Array(api.memory.buffer, slots, end);
    const consumed = ops[0];
    if (!consumed || consumed > input.length) throw invalid();
    for (let i = 1; i < end; i += 3) {
      const from = offset + ops[i], width = ops[i + 1];
      if (!width || from < head || from + width > offset + consumed) throw invalid();
      parts.push(source.subarray(head, from), replacement(ops[i + 2]));
      head = from + width;
      count++;
    }
    offset += consumed;
    if (offset < source.length) await new Promise<void>(resolve => setImmediate(resolve));
  }
  if (!count) return { bytes: source, count };
  parts.push(source.subarray(head));
  return { bytes: Buffer.concat(parts), count };
}
