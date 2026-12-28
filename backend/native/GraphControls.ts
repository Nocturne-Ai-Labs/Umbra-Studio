import { generationRules } from './GenerationRules';

// The host retains opaque ComfyUI graph objects and exact user strings.
// Consume scratch results synchronously before another call or memory grow.
let pointer = 0, capacity = 0;
function reserve(bytes: number) {
  const api = generationRules();
  if (bytes > capacity || !capacity) {
    capacity = Math.max(256, capacity * 2, bytes);
    pointer = api.blood_alloc(capacity, 16);
  }
  return api;
}

export const graphClipDepth = (raw: unknown) => generationRules().graphClipDepth(Number(raw));

const modes = { clip: 0, upscale: 1, h3: 2 };
const operations = [undefined, 'configure', 'clip', 'upscale', 'model'] as const;

export function graphOperation(mode: keyof typeof modes, raw: unknown, depth = 0, disabled = false) {
  if (mode === 'upscale' && typeof raw !== 'string') return;
  const name = mode === 'clip' ? String(raw || '').trim() : String(raw || '');
  if (!name || name.length > 32) return;
  const api = reserve(32);
  const token = new Uint8Array(api.memory.buffer, pointer, name.length);
  for (let i = 0; i < name.length; i++) {
    const char = name.charCodeAt(i);
    if (char > 127) return;
    token[i] = char;
  }
  return operations[api.graphControl(pointer, name.length, modes[mode], depth, +(name === raw), +disabled)];
}

export function planGraphLinks(id: string, operation: 'clip' | 'upscale', connected: boolean, self: boolean, slots: number[]) {
  const api = reserve(slots.length * 8);
  const words = new Float64Array(api.memory.buffer, pointer, slots.length);
  words.set(slots);
  const status = api.graphLinks(pointer, slots.length, operations.indexOf(operation), +connected, +self);
  if (status === 1) throw new Error(`CLIPSetLastLayer node ${id} cannot be bypassed because its clip input is not connected.`);
  if (status === 2) throw new Error(`Disabled upscale node ${id} has no connected image input.`);
  if (status >= 5) throw new Error(`Disabled upscale node ${id} has an unsupported output ${slots[status - 5]}.`);
  for (let i = 0; i < slots.length; i++) slots[i] = words[i];
  return status === 4;
}

// Scan each catalog once, copying only entries of a requested length.
// Never send unrelated paths, prompts, or the catalog to a subprocess.
export function matchH3Catalog(choices: unknown[], wanted: Set<string>) {
  const groups = new Map<number, { names: string[]; offset: number }>();
  let used = 0, width = 0;
  for (const name of wanted) {
    let group = groups.get(name.length);
    if (!group) {
      group = { names: [], offset: 0 };
      groups.set(name.length, group);
    }
    group.names.push(name);
    used += name.length;
    width = Math.max(width, name.length);
  }
  const api = reserve((used + width) * 2);
  const units = new Uint16Array(api.memory.buffer, pointer, used + width);
  const write = (name: string, offset: number) => {
    for (let i = 0; i < name.length; i++) units[offset + i] = name.charCodeAt(i);
  };
  let cursor = 0;
  for (const group of groups.values()) {
    group.offset = cursor;
    for (const name of group.names) {
      write(name, cursor);
      cursor += name.length;
    }
  }
  const found = new Set<string>();
  for (const value of choices) {
    if (typeof value !== 'string') continue;
    const group = groups.get(value.length);
    if (!group) continue;
    write(value, used);
    const row = api.h3CatalogMatch(pointer + 2 * used, value.length,
      pointer + 2 * group.offset, group.names.length * value.length);
    if (row) found.add(group.names[row - 1]);
    if (found.size === wanted.size) break;
  }
  return found;
}
