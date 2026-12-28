import { generationRules } from './GenerationRules';

// The server creates path helpers during startup. Allocate only on first
// use, after module initialization. Views never survive a memory growth
// and no prior result is reused for another input.
const pageSize = 32768;
let address: number | undefined;
let bytes: Buffer | undefined;
let units: Uint16Array | undefined;

function frame(value: string, start: number, length: number, mode: number, prior = 0) {
  const api = generationRules();
  address ||= api.blood_alloc(pageSize * 2, 16);
  if (!address) throw new Error('Unable to allocate runtime path storage.');
  if (!bytes || bytes.buffer !== api.memory.buffer) {
    bytes = Buffer.from(api.memory.buffer, address, pageSize * 2);
    units = new Uint16Array(api.memory.buffer, address, pageSize);
  }
  if (length < 256) {
    const target = units!;
    for (let i = 0; i < length; i++) target[i] = value.charCodeAt(start + i);
  } else {
    bytes.write(value.slice(start, start + length), 0, length * 2, 'utf16le');
  }
  return api.runtimePath(address, length, mode, prior);
}

// 0 relative, 1 absolute, 2 bare drive. The platform parser remains
// authoritative for absolute native names including UNC paths.
export function runtimeDrive(value: string, absolute = false) {
  return generationRules().runtimeScope(0, value.charCodeAt(0), value.charCodeAt(1),
    value.length === 2 ? 65536 : value.charCodeAt(2), +absolute);
}

export function runtimeUnder(target: string, root: string) {
  return generationRules().runtimeScope(1, +target.startsWith(root), root.length, target.length,
    target.charCodeAt(root.length));
}

export function runtimeRoot(trash: number, workspace: number, allowOutside: boolean, external?: boolean) {
  return generationRules().runtimeScope(2, trash, workspace, +allowOutside, external === undefined ? 0 : external ? 1 : 2);
}

export function runtimeSpelling(value: string, mode: 'slashes' | 'compare' | 'directory') {
  if (!value) return '';
  if (mode !== 'directory' && !value.includes('\\') && (mode === 'slashes' || !value.endsWith('/'))) return value;
  let end = 0, text = '';
  for (let start = 0; start < value.length; start += pageSize) {
    const size = Math.min(pageSize, value.length - start);
    const flags = frame(value, start, size, 0);
    if (mode === 'directory' && (flags & 131072)) return '';
    if (flags & 65535) end = start + (flags & 65535);
    text += flags & 65536 ? bytes!.toString('utf16le', 0, size * 2) : value.slice(start, start + size);
  }
  if (mode === 'slashes') return text;
  const path = text.slice(0, end);
  if (mode === 'compare') return path;
  if (end === 2 && runtimeDrive(path) === 2) return path + '/';
  return path || '/';
}

export function runtimeSegment(input: unknown) {
  const value = String(input ?? '').trim();
  for (let start = 0; start < value.length; start += pageSize) {
    const prior = value.length === 1 ? 2 : +(value.charCodeAt(start - 1) === 46);
    if (!frame(value, start, Math.min(pageSize, value.length - start), 1, prior)) return '';
  }
  return value;
}

export function runtimeDatasetPath(input: unknown) {
  const value = String(input ?? '');
  if (!value) return '';
  if (value.length <= pageSize) {
    const size = frame(value, 0, value.length, 2);
    return size ? bytes!.toString('utf16le', 0, size * 2) : '';
  }
  // For inputs larger than one frame stream individual names through the
  // same segment validator. Never allocate WASM memory based on input size.
  let start = 0, end = value.length;
  const slash = (c: string) => c === '/' || c === '\\';
  while (start < end && slash(value[start])) start++;
  while (end > start && slash(value[end - 1])) end--;
  const names = [];
  for (const part of value.slice(start, end).trim().split(/[\\/]/)) {
    if (!part) continue;
    const safe = runtimeSegment(part);
    if (!safe) return '';
    names.push(safe);
  }
  return names.join('/');
}
