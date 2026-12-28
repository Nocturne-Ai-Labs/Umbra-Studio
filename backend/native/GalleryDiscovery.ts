import { relative } from 'node:path';
import { generationRules } from './GenerationRules';

let capacity = 0;
let address = 0;
// The server applies ECMAScript contextual lowercase. The two strings and
// prefix workspace live only through this synchronous call.
export function discoveryMatch(query: string, text: string, gallery: boolean) {
  const value = text.toLowerCase();
  if (query.length > value.length) return false;
  const rules = generationRules();
  const length = query.length + value.length;
  const prefix = Math.ceil(length / 2) * 4;
  const bytes = prefix + 4 * query.length;
  if (bytes > capacity || !capacity) {
    capacity = Math.max(512, capacity * 2, bytes);
    address = rules.blood_alloc(capacity, 16);
  }
  const units = new Uint16Array(rules.memory.buffer, address, length);
  for (let i = 0; i < query.length; i++) units[i] = query.charCodeAt(i);
  for (let i = 0; i < value.length; i++) units[i + query.length] = value.charCodeAt(i);
  return !!rules.galleryDiscoveryMatch(address, length, query.length, +gallery, address + prefix, query.length);
}

const modes = { editor: 0, gallery: 1, roots: 2, media: 3 };
type Access = { key: string; authorized: string | null; expected?: string; present: boolean };
let selectionAddress = 0;
export function discoverySelection(rows: Access[], mode: keyof typeof modes, used = 0, limit = 0) {
  if (rows.length > 64) throw new RangeError('Oversize discovery batch');
  const rules = generationRules();
  selectionAddress ||= rules.blood_alloc(64 * 8, 16);
  const pairs = new Uint32Array(rules.memory.buffer, selectionAddress, rows.length * 2);
  const ids = new Map<string, number>();
  for (const [index, { key, authorized, expected, present }] of rows.entries()) {
    let id = ids.get(key);
    if (id === undefined) { id = ids.size; ids.set(key, id); }
    // Filesystem identity uses host separators and case. Never trim a
    // physical name or conflate literal backslashes on POSIX.
    const changed = !!(expected && authorized && relative(expected, authorized));
    pairs[index * 2] = id;
    pairs[index * 2 + 1] = +!!authorized | (+changed << 1) | (+present << 2);
  }
  const count = rules.galleryDiscoverySelect(selectionAddress, pairs.length, modes[mode], used, limit);
  return pairs.slice(0, count);
}
