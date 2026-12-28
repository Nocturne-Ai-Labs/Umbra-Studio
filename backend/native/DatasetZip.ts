import type { ArchiveEntry } from './Archive';
import { generationRules } from './GenerationRules';

export type DatasetZipMember = ArchiveEntry & {
  fullPath: string;
  width: number;
  mode: number;
  crc: number;
  packed: number;
  offset: number;
};

// WASM memory is shared across jobs. Only synchronous calls borrow the
// scratch space. Each archive owns its counters and all returned bytes.
let address: number | undefined;
const capacity = 131072;
function scratch() {
  const api = generationRules();
  address ??= api.blood_alloc(capacity, 16);
  return address;
}

function reject(code: number, name = '', count = 0): never {
  if (code === 1) throw new Error('Dataset has too many files for a portable ZIP (' + count.toLocaleString() + ').');
  if (code === 2) throw new Error('Compressed dataset exceeds the 4 GB portable ZIP limit.');
  if (code === 3) throw new Error('Dataset archive path exceeds the portable ZIP limit.');
  if (code === 4) throw new Error('Dataset file exceeds the portable ZIP limit: ' + name);
  if (code === 6) throw new Error('Source changed while packing: ' + name);
  throw new Error('Inconsistent dataset archive layout.');
}

export function datasetZipName(name: string, directory: boolean) {
  const api = generationRules();
  const bytes = Buffer.byteLength(name);
  if (bytes >= capacity) return reject(3);
  const start = scratch();
  const view = Buffer.from(api.memory.buffer, start, bytes + 1);
  view.write(name, 0, bytes, 'utf8');
  const width = api.datasetZipName(start, view.length, +directory);
  if (width === -1) throw new Error('Unsafe dataset archive path');
  if (width === -2) throw new Error('Dataset archive entry has no name');
  if (width <= 0 || width > view.length) return reject(3);
  return Buffer.from(view.subarray(0, width));
}

export class DatasetZipLayout {
  private readonly state = new Float64Array(7);

  private borrow() {
    const start = scratch();
    const view = new Float64Array(generationRules().memory.buffer, start, this.state.length);
    view.set(this.state);
    return view;
  }

  add(file: ArchiveEntry, fullPath: string, path: string): DatasetZipMember {
    const wire = datasetZipName(path, file.directory);
    const mode = file.directory ? 2 : +file.store;
    const state = this.borrow();
    const code = generationRules().datasetZipLayout(state.byteOffset, state.length, mode, wire.length, file.size);
    if (code) return reject(code, path, state[0] + state[1] + 1);
    this.state.set(state);
    return { ...file, fullPath, name: wire.toString('utf8'), width: wire.length, mode, offset: 0, crc: 0, packed: 0 };
  }

  private advance(event: number, bytes: number, entry?: DatasetZipMember, observed = 0) {
    const state = this.borrow();
    const code = generationRules().datasetZipBudget(state.byteOffset, state.length, event, bytes, observed, entry?.size ?? 0);
    if (code) return reject(code, entry?.name);
    this.state.set(state);
  }

  private record(kind: number, entry?: DatasetZipMember) {
    const api = generationRules();
    const start = scratch();
    const date = new Date(entry?.mtimeMs ?? 0);
    const width = api.datasetZipRecord(start, 46, kind, entry?.mode ?? 0, entry?.width ?? this.state[0] + this.state[1],
      entry?.crc ?? 0, entry?.packed ?? this.state[4], entry?.size ?? 0, entry?.offset ?? this.state[5] - this.state[4],
      date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds());
    if (!width || width > 46) return reject(5);
    const member = kind === 0 || kind === 2 ? entry : undefined;
    const buffer = Buffer.allocUnsafe(width + (member?.width ?? 0));
    buffer.set(new Uint8Array(api.memory.buffer, start, width));
    if (member && buffer.write(member.name, width, member.width, 'utf8') !== member.width) return reject(5);
    this.advance(0, buffer.length);
    return buffer;
  }

  local(entry: DatasetZipMember) {
    entry.offset = this.state[5];
    return this.record(0, entry);
  }

  payload(entry: DatasetZipMember, length: number, observed: number) {
    this.advance(entry.store ? 1 : 2, length, entry, observed);
  }

  descriptor(entry: DatasetZipMember, observed: number) {
    entry.packed = this.state[6];
    this.advance(3, 0, entry, observed);
    return this.record(1, entry);
  }

  central(entry: DatasetZipMember) {
    return this.record(2, entry);
  }

  end() {
    const record = this.record(3);
    this.advance(4, 0);
    return record;
  }

  summary() {
    const [fileCount, directoryCount, sourceBytes, , , archiveBytes] = this.state;
    return { fileCount, directoryCount, sourceBytes, archiveBytes };
  }
}
