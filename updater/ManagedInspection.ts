import { inspectionRules } from './ManagedPolicy';

const capacity = 4096;
let address: number | undefined;
function ascii(text: string, start: number, length: number) {
  const api = inspectionRules()!;
  address ??= api.blood_alloc(capacity, 8);
  const bytes = new Uint8Array(api.memory.buffer, address, length);
  for (let i = 0; i < length; i++) {
    const code = text.charCodeAt(start + i);
    bytes[i] = code > 127 ? 255 : code;
  }
  return address;
}

// Unbuilt sources still support offline inspection. Packaged and detached
// callers use the mandatory module embedded by ManagedPolicy.
export function validMetadata(kind: 'core' | 'node' | 'revision', value: string) {
  const api = inspectionRules();
  if (!api) return kind === 'revision' ? /^[a-f0-9]{40}$/.test(value) : kind === 'core'
    ? /^\d+\.\d+\.\d+$/.test(value) : /^\d+\.\d+\.\d+[A-Za-z0-9.+-]*$/.test(value);
  const mode = kind === 'core' ? 0 : kind === 'node' ? 1 : 2;
  let state = 2;
  for (let start = 0; start < value.length; start += capacity) {
    const length = Math.min(capacity, value.length - start);
    state = api.managedMetadata(mode, ascii(value, start, length), length, state, +(start + length === value.length));
    if (!state) return false;
  }
  return state === 1;
}

export const enum Source { None, CorePython, CoreToml, NodeToml, NodeJson, NodePython }
export function metadataSource(source: Source, matched: boolean, node: boolean): Source {
  const api = inspectionRules();
  if (api) return api.managedInspection(4, source, +matched, +node, 0);
  return matched ? Source.None : source === Source.None ? node ? Source.NodeToml : Source.CorePython
    : source === Source.CoreToml || source === Source.NodePython ? Source.None : source + 1;
}

export const enum Revision { Top, Head, Pin, Verified }
export function revision(stage: Revision, clean: boolean, selected: boolean, matches: boolean) {
  const api = inspectionRules();
  if (api) return api.managedRevision(stage, +clean, +selected, +matches);
  switch (stage) {
    case Revision.Top: return !clean ? 0 : selected && matches ? 2 : 1;
    case Revision.Head: return !clean || !selected ? 0 : matches ? 1 : 2;
    case Revision.Pin: return !selected ? 1 : !clean ? 0 : matches ? 1 : 2;
    case Revision.Verified: return +(clean && selected && matches);
  }
}

export type ProbeResult = { status: number | null; error?: unknown };
export async function inspectPin(head: string, pin: string | undefined, probe: (args: string[]) => Promise<ProbeResult>) {
  const action = revision(Revision.Pin, !!head, !!pin, head === pin);
  if (action !== 2 || !head || !pin) return action === 1;
  // The mutable ref might have moved while an unrelated probe completed.
  const result = await probe(['merge-base', '--is-ancestor', pin, head]);
  return revision(Revision.Verified, result.status === 0, !result.error, !!head) === 1;
}

export function patchPlan(required: boolean, present: boolean, reviewed: boolean) {
  const api = inspectionRules();
  return api ? api.managedInspection(5, +required, +present, +reviewed, 0)
    : !required ? 0 : !present ? 1 : reviewed ? 2 : 3;
}

export function classEvidence(probed: boolean, missing: boolean) {
  return inspectionRules()?.managedInspection(6, +probed, +missing, 0, 0) ?? (!probed ? 2 : missing ? 0 : 1);
}

export function requirementBudget(files: number, bytes: number, lines: number, regular = true, cycle = false) {
  const api = inspectionRules();
  const action = files >= 0
    ? api?.managedInspection(0, +cycle, +regular, files, bytes) ??
      (cycle ? 1 : !regular ? 2 : files >= 64 || bytes > 1048576 ? 3 : 0)
    : api?.managedInspection(1, bytes, lines, 0, 0) ?? (bytes > 1048576 || lines > 10000 ? 3 : 0);
  if (action === 1) throw new Error('Cyclic requirements include. Review local requirements before retrying.');
  if (action === 2) throw new Error('Requirements inspection needs regular local files.');
  if (action) throw new Error('Local requirements inspection limit exceeded.');
}

type Api = NonNullable<ReturnType<typeof inspectionRules>>;
let base = 0, reserved = 0;

// One instance, no asynchronous boundary or callback while its scratch
// space is borrowed. Support arbitrary UTF-16, including split surrogates.
function input(api: Api, value: string, words = 0) {
  const size = 32 + words * 4 + value.length * 2;
  if (size > reserved) {
    const next = Math.max(4096, reserved * 2, size);
    if (next > 0x7fff_ffff) throw new Error('Managed inspection input is too large.');
    const ptr = api.blood_alloc(next, 8);
    if (!ptr) throw new Error('Insufficient managed inspection memory.');
    base = ptr;
    reserved = next;
  }
  const text = base + words * 4;
  Buffer.from(api.memory.buffer, text, value.length * 2).write(value, 'utf16le');
  return text;
}

// Operands use the shared release comparator's normalized version format.
export function compareReviewedVersions(left: string, right: string) {
  const api = inspectionRules();
  if (!api) return;
  const text = left + right;
  return api.releaseCompare(input(api, text), text.length, left.length, 0);
}

export function reviewedPins(commits: string[]) {
  if (!commits.every(commit => typeof commit === 'string' && commit.length === 40)) return false;
  const api = inspectionRules();
  if (!api) return commits.every(commit => validMetadata('revision', commit));
  const pins = commits.join('');
  return api.managedCheckoutPins(0, input(api, pins), pins.length, 0, 0) === 1;
}

export function reviewedCoreVersion(source: string) {
  return metadataVersion(source, Source.CorePython);
}

export function metadataVersion(source: string, kind: Source.CorePython | Source.CoreToml | Source.NodePython) {
  const api = inspectionRules();
  if (!api) {
    if (kind === Source.CoreToml) return source.match(/^version\s*=\s*["'](\d+\.\d+\.\d+)["']/m)?.[1];
    return source.match(kind === Source.NodePython
      ? /__version__\s*=\s*["'](\d+\.\d+\.\d+[A-Za-z0-9.+-]*)["']/
      : /__version__\s*=\s*["'](\d+\.\d+\.\d+)["']/)?.[1];
  }
  const text = input(api, source, 2);
  if (api.managedCheckoutPins(kind, text, source.length, base, 2) !== 1) return;
  const span = new Uint32Array(api.memory.buffer, base, 2);
  return source.slice(span[0], span[1]);
}

// Only called for the reviewed DaSiWa receipt. The text used for its
// fingerprint must stay intact. Blood emits ranges in the original string.
export function specialRequirements(content: string): { text: string; constraint: boolean }[] {
  const api = inspectionRules();
  if (!api) return content.split(/\r?\n/)
    .map(text => ({ text: text.replace(/\s+#.*$/, '').trim(), constraint: false }))
    .filter(entry => directive(entry.text, true) === Directive.Package);
  const result = [];
  const words = 1 + 2 * 128;
  const text = input(api, content, words);
  const rows = new Uint32Array(api.memory.buffer, base, words);
  let cursor = 0;
  while (cursor < content.length) {
    rows[0] = cursor;
    const used = api.managedSpecialRequirements(text, content.length, base, words);
    if (used < 1 || used > words || used % 2 !== 1 || rows[0] <= cursor || rows[0] > content.length) {
      throw new Error('Invalid managed requirements page.');
    }
    for (let i = 1; i < used; i += 2) {
      result.push({ text: content.slice(rows[i], rows[i + 1]), constraint: false });
    }
    cursor = rows[0];
  }
  return result;
}

function bootstrapInput(value: string) {
  const unsafe = /\$\{|^(?:[\\/]{2})/.test(value);
  const scheme = /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value), drive = /^[A-Za-z]:[\\/]/.test(value);
  return unsafe ? 1 : scheme && !drive ? value.startsWith('file:') ? 2 : 3 : 0;
}

export function localInput(value: string) {
  const api = inspectionRules();
  const code = api ? api.managedLocalPath(input(api, value), value.length) : bootstrapInput(value);
  if (code === 1) throw new Error('Remote or environment-dependent requirements cannot be verified. Use inspectable local inputs.');
  if (code !== 0 && code !== 2) throw new Error('Remote requirements cannot be verified. Use inspectable local inputs.');
  return code === 2;
}

export const enum Directive { Ignore, Package, Unsupported, Include, Constraint, LongInclude, LongConstraint }
export function directive(line: string, special = false): Directive {
  const api = inspectionRules();
  if (api) {
    // First 32 units cover every supported directive and its delimiter.
    const prefix = line.slice(0, 32).replace(/\s/g, ' ');
    return api.managedRequirements(ascii(prefix, 0, prefix.length), prefix.length, +special);
  }
  if (!line || line.startsWith('#')) return Directive.Ignore;
  if (special || !line.startsWith('-')) return Directive.Package;
  if (/^-r.+/.test(line)) return Directive.Include;
  if (/^-c.+/.test(line)) return Directive.Constraint;
  if (/^--requirement(?:\s|=).+/.test(line)) return Directive.LongInclude;
  if (/^--constraint(?:\s|=).+/.test(line)) return Directive.LongConstraint;
  return /^--(?:index-url|extra-index-url|find-links|trusted-host|only-binary|no-binary|prefer-binary|no-index|require-hashes|pre)(?:[=\s]|$)/.test(line)
    ? Directive.Ignore : Directive.Unsupported;
}

type RequirementLine = { kind: Directive; text: string };

// Keep the source-only bootstrap available prior to the first native build.
function* bootstrapLines(content: string): Generator<RequirementLine> {
  for (let text of content.replace(/\\\r?\n/g, '').split(/\r?\n/)) {
    text = text.replace(/\s+#.*$/, '').trim();
    const kind = directive(text);
    if (kind === Directive.Package) text = text.replace(/\s+--hash(?:=|\s+)\S+/g, '');
    else if (kind >= Directive.Include && kind <= Directive.LongConstraint) {
      const offset = kind === Directive.LongInclude ? 13 : kind === Directive.LongConstraint ? 12 : 2;
      const start = kind >= Directive.LongInclude && text[offset] === '=' ? offset + 1 : offset;
      text = text.slice(start).trim().replace(/^(['"])(.*)\1$/, '$2');
    }
    yield { kind, text };
  }
}

export function* requirementLines(content: string): Generator<RequirementLine> {
  const api = inspectionRules();
  if (!api) return yield* bootstrapLines(content);
  const words = 3 * Math.min(content.length + 1, 10001);
  const text = input(api, content, words);
  const count = api.managedRequirementPage(text, content.length, text + content.length * 2, 32, base, words);
  if (count <= 0 || count * 3 > words) throw new Error('Invalid local requirements page.');
  // Includes and concurrent inspections may reuse or grow the module memory
  // before this generator resumes. Own both snapshots before yielding.
  const rows = new Uint32Array(api.memory.buffer, base, count * 3).slice();
  const body = Buffer.from(api.memory.buffer, text, content.length * 2).toString('utf16le');
  for (let i = 0; i < rows.length; i += 3) {
    const start = rows[i + 1];
    yield { kind: rows[i], text: body.slice(start, start + rows[i + 2]) };
  }
}

export function receiptValid(kind: number, marker: string, input: string) {
  let schema = false, platform = false, matched = false;
  if (kind === 1) {
    try {
      const data = JSON.parse(marker);
      schema = data.schema === 3;
      platform = data.platform === process.platform;
      matched = data.inputs === input;
    } catch { /* Invalid ordinary receipts cannot admit a probe. */ }
  } else matched = marker === Bun.hash(input).toString();
  const api = inspectionRules();
  return api ? api.managedInspection(3, kind, +schema, +platform, +matched) === 1
    : matched && (kind !== 1 || (schema && platform));
}
