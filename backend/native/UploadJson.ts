import { generationRules, prepareGenerationRules } from './GenerationRules';

const capacity = 65536;
const inputBytes = capacity * 2;
const markCount = 4 + capacity * 2;
let pointer: number | undefined;
let input: Buffer | undefined;
let marks: Uint32Array | undefined;

function invalid(): never {
  throw new SyntaxError('Invalid JSON input.');
}

// Preserve raw UTF-16 code units, including surrogate halves split across
// wire frames. No JS per-character scan. Copy just the structural cuts
// out of shared WASM memory before invoking callbacks or yielding.
const plainString = Uint32Array.of(1, 0, 0, 0);
function scan(part: string, carry: number): Uint32Array {
  if (carry === 1 && !/["\\\u0000-\u001F]/.test(part)) return plainString;
  const api = generationRules();
  pointer ??= api.blood_alloc(inputBytes + markCount * 4, 16);
  if (!input || !marks || input.buffer !== api.memory.buffer) {
    input = Buffer.from(api.memory.buffer, pointer, inputBytes);
    marks = new Uint32Array(api.memory.buffer, pointer + inputBytes, markCount);
  }
  try {
    if (input.write(part, 0, inputBytes, 'utf16le') !== 2 * part.length) invalid();
    const size = api.uploadWindow(pointer, part.length, pointer + inputBytes, markCount, carry);
    if (size < 4 || size > markCount || size % 2) invalid();
    return marks.slice(0, size);
  } finally {
    input.fill(0, 0, part.length * 2);
  }
}

type Container = {
  value: any[] | Record<string, unknown>;
  array: boolean;
  // 0 empty, 1 after a separator (must see a new item), 2 after a child.
  phase: 0 | 1 | 2;
};
const space = /^[\t\n\r ]*$/;
const delimiter = /^[\t\n\r ]*,/;

function assign(target: object, key: string, value: unknown) {
  // JSON.parse creates ordinary, writable data properties even for the
  // name "__proto__". Duplicate names overwrite without changing order.
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

// Only cut at a separator or the closing delimiter of the same container.
// JSON.parse still validates every token, escape, number and nested value.
function siblings(parent: Container, text: string, close: boolean) {
  if (space.test(text)) {
    if (parent.phase === 2 || (close && parent.phase === 0)) return;
    invalid();
  }
  if (parent.phase === 2) {
    const prefix = delimiter.exec(text);
    if (!prefix) invalid();
    text = text.slice(prefix[0].length);
  }
  if (parent.array) {
    const values: unknown[] = JSON.parse('[' + text + ']');
    if (!values.length) invalid();
    const target = parent.value as unknown[];
    for (let i = 0; i < values.length; ++i) target.push(values[i]);
  } else {
    const values = JSON.parse('{' + text + '}');
    const keys = Object.keys(values);
    if (!keys.length) invalid();
    for (const key of keys) assign(parent.value, key, values[key]);
  }
}

class JsonDocument {
  private readonly parents: Container[] = [];
  private readonly fragments: string[] = [];
  private root: unknown;
  private stringPrefix = '';
  private stringValue = '';
  private escape = '';

  private take(part: string) {
    if (!this.fragments.length) return part;
    if (part) this.fragments.push(part);
    const text = this.fragments.join('');
    this.fragments.length = 0;
    return text;
  }

  append(part: string) {
    if (part) this.fragments.push(part.length >= 1024 && space.test(part) ? ' ' : part);
  }

  private accept(text: string, value: unknown) {
    const parent = this.parents.at(-1);
    if (!parent) {
      if (this.root !== undefined || !space.test(text)) invalid();
      this.root = value;
    } else {
      if (parent.phase === 2) invalid();
      if (parent.array) {
        if (!space.test(text)) invalid();
        (parent.value as unknown[]).push(value);
      } else {
        // The previous sibling separator was already emitted. The text
        // before this opening delimiter must consist of a key and colon.
        const field = JSON.parse('{' + text + 'null}');
        const keys = Object.keys(field);
        if (keys.length !== 1 || field[keys[0]] !== null) invalid();
        assign(parent.value, keys[0], value);
      }
      parent.phase = 2;
    }
  }

  startString(prefix: string) {
    this.stringPrefix = this.take(prefix);
  }

  stringPart(part: string, carry: number) {
    const raw = this.escape + part;
    const complete = raw.length - Math.max(0, carry - 1);
    this.escape = raw.slice(complete);
    const piece = raw.slice(0, complete);
    this.stringValue += piece.includes('\\') ? JSON.parse('"' + piece + '"') : piece;
    if (!carry) {
      const parent = this.parents.at(-1);
      if (parent && !parent.array && parent.phase !== 2 && space.test(this.stringPrefix)) {
        // A property name straddled the window. Leave colon validation to
        // JSON.parse along with the rest of this object member.
        this.append(JSON.stringify(this.stringValue));
      } else {
        this.accept(this.stringPrefix, this.stringValue);
      }
      this.stringValue = this.stringPrefix = '';
    }
  }

  cut(prefix: string, code: number) {
    const text = this.take(prefix);
    const parent = this.parents.at(-1);
    if (code === 91 || code === 123) {
      const array = code === 91;
      const value = array ? [] : {};
      this.accept(text, value);
      this.parents.push({ array, value, phase: 0 });
      return;
    }
    if (!parent) invalid();
    if (code === 44) {
      siblings(parent, text, false);
      parent.phase = 1;
      return;
    }
    if (code !== (parent.array ? 93 : 125)) invalid();
    siblings(parent, text, true);
    this.parents.pop();
  }

  finish() {
    if (this.parents.length) invalid();
    const rest = this.take('');
    if (this.root === undefined) return JSON.parse(rest);
    if (!space.test(rest)) invalid();
    return this.root;
  }
}

// Issue one parse quantum per event-loop turn, even when multiple
// clients finish large submissions together. Controls bypass this queue.
const turns: Array<() => void> = [];
function nextTurn() {
  const done = turns.shift()!;
  if (turns.length) setImmediate(nextTurn);
  done();
}
export function uploadTurn() {
  return new Promise<void>(resolve => {
    if (turns.push(resolve) === 1) setImmediate(nextTurn);
  });
}

// Local snapshots and legacy notification caches can contain many MiB
// of nested JSON. Keep the same wire format and yield between windows.
export async function parseStoredJson<T = any>(text: string): Promise<T> {
  if (text.length < 1024 * 1024) return JSON.parse(text);
  await prepareGenerationRules();
  return parseUploadJson([text], () => true);
}

// Consume, then release, the source chunks in wire order. The scanner is
// stateless across clients. Even very deep JSON uses an explicit stack.
export function parseUploadJson(chunks: string[], alive: () => boolean) {
  let index = 0;
  return parseWindows(() => {
    const value = chunks[index];
    if (value !== undefined) chunks[index++] = '';
    return value;
  }, alive);
}

// Native sessions can deliver a whole response in a single read, or
// split the final JSON scalar, UTF-8 code point or frame terminator. Feed
// at most one window per call and release consumed buffers as we go.
export async function parseByteJson(chunks: Uint8Array[], length: number, source: 'session' | 'request' = 'session') {
  await prepareGenerationRules();
  const decoder = new TextDecoder('utf-8', { fatal: source === 'session', ignoreBOM: source === 'request' });
  const empty = Buffer.alloc(0);
  let index = 0, offset = 0;
  return parseWindows(() => {
    if (!length) return undefined;
    const chunk = chunks[index];
    if (!chunk) throw new SyntaxError('Incomplete JSON input.');
    const n = Math.min(capacity, chunk.length - offset, length);
    const text = decoder.decode(chunk.subarray(offset, offset + n), { stream: n !== length });
    length -= n;
    offset += n;
    if (offset === chunk.length || !length) {
      chunks[index++] = empty;
      offset = 0;
    }
    return text;
  }, () => true);
}

async function parseWindows(read: () => string | undefined, alive: () => boolean): Promise<any> {
  const document = new JsonDocument();
  let carry = 0;
  let deadline = performance.now() + 4;
  for (;;) {
    const chunk = read();
    if (chunk === undefined) break;
    for (let offset = 0; offset < chunk.length; offset += capacity) {
      const part = chunk.slice(offset, offset + capacity);
      const cuts = scan(part, carry);
      if (carry) {
        if (cuts[2]) document.stringPart(part.slice(0, cuts[2] - 1), 0);
        else document.stringPart(part, cuts[0]);
      }
      let start = carry && !cuts[2] ? part.length : cuts[2];
      carry = cuts[0];
      for (let j = 4; j < cuts.length; j += 2) {
        if (cuts[j + 1]) {
          document.cut(part.slice(start, cuts[j + 1] - 1), 44);
          start = cuts[j + 1];
        }
        document.cut(part.slice(start, cuts[j] - 1), part.charCodeAt(cuts[j] - 1));
        start = cuts[j];
        if ((j & 1023) === 0 && performance.now() >= deadline) {
          await uploadTurn();
          if (!alive()) return null;
          deadline = performance.now() + 4;
        }
      }
      if (cuts[1]) {
        document.cut(part.slice(start, cuts[1] - 1), 44);
        start = cuts[1];
      }
      if (cuts[3]) {
        document.startString(part.slice(start, cuts[3] - 1));
        document.stringPart(part.slice(cuts[3]), carry);
      } else document.append(part.slice(start));
      if (performance.now() >= deadline) {
        await uploadTurn();
        if (!alive()) return null;
        deadline = performance.now() + 4;
      }
    }
  }
  if (carry) invalid();
  return document.finish();
}
