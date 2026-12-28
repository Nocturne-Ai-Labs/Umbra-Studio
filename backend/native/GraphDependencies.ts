import { generationRules } from './GenerationRules';

// The graph and opaque tuple tails stay in JS. Buffer ownership spans a
// complete synchronous bypass. Even a reentrant getter gets a fresh slot.
// Reacquire typed views after callbacks that could have grown memory.
type Scratch = { ptr: number; bytes: number };
const free: Scratch[] = [];

function reserve(slot: Scratch, bytes: number) {
  if (bytes <= slot.bytes) return;
  const size = Math.max(bytes, slot.bytes * 2, 256);
  if (size > 0xffffffff) throw new RangeError('Workflow dependency buffer is too large.');
  const api = generationRules();
  const ptr = api.blood_alloc(size, 16) >>> 0;
  if (!ptr || ptr % 16 || ptr + size > api.memory.buffer.byteLength) {
    throw new RangeError('Failed to allocate workflow dependency buffer.');
  }
  slot.ptr = ptr;
  slot.bytes = size;
}

const eventWords = 3 * 1024;

export function withGraphDependencies<T>(
  ids: string[], stages: { id: string }[], run: (index: {
    consumers(id: string): string[];
    observe(target: string, reader: string): void;
    created(id: string): void;
    pending(): boolean;
  }) => T,
): T {
  const api = generationRules();
  const nodeIds = new Map(ids.map((id, i) => [id, i]));
  const stageIds = new Map(stages.map(({ id }, i) => [id, i + 1]));
  const count = stages.length;
  const capacity = ids.length + count;
  const marks = 1 + count;
  const aliases = marks + capacity;
  const output = aliases + capacity;
  const table = output + capacity * 2;
  const slot = free.pop() ?? { ptr: 0, bytes: 0 };
  const events: number[] = [];
  let stage = 0, slots = 32;
  const words = () => table + 3 * slots;
  const view = () => new Uint32Array(api.memory.buffer, slot.ptr, slot.bytes / 4);
  const allocate = () => reserve(slot, 4 * (words() + Math.max(eventWords, 3 * slots / 2)));

  function project(length: number) {
    if (api.graphDependencies(slot.ptr, words(), slot.ptr + 4 * words(), length, count, capacity, stage, 0, 0) < 0) {
      throw new Error('Invalid graph dependency index.');
    }
  }

  function flush() {
    if (!events.length) return;
    const required = 2 * (view()[0] + events.length / 3);
    if (required > slots) {
      const old = slot.ptr, previous = words();
      while (slots < required) slots *= 2;
      allocate();
      const memory = view();
      const prior = new Uint32Array(api.memory.buffer, old, previous);
      // Reinsert only live edges. Reader identities and retired aliases
      // survive table growth, which never holds an object reference.
      memory.set(prior.subarray(table), words());
      if (old !== slot.ptr) memory.set(prior.subarray(marks, output), marks);
      memory.fill(0, 0, marks);
      memory.fill(0, table, words());
      project(previous - table);
    }
    view().set(events, words());
    project(events.length);
    events.length = 0;
  }

  try {
    allocate();
    view().fill(0, 0, words());
    return run({
      consumers(id) {
        flush();
        const n = api.graphDependencies(slot.ptr, words(), 0, 0, count, capacity, ++stage, nodeIds.get(id)!, 1);
        if (n < 0 || n > capacity) throw new Error('Invalid graph dependency readers.');
        return Array.from(view().subarray(output, output + n), index => ids[index]);
      },
      observe(target, reader) {
        if (stage === count) return;
        const destination = stageIds.get(target);
        if (!destination) return;
        events.push(destination, nodeIds.get(reader)!, 0);
        if (events.length === eventWords) flush();
      },
      created(id) {
        const old = nodeIds.get(id);
        if (old !== undefined) view()[aliases + old] = ids.length + 1;
        nodeIds.set(id, ids.length);
        ids.push(id);
      },
      pending: () => stage < count,
    });
  } finally {
    free.push(slot);
  }
}

type VideoNode = { class_type?: string; _meta?: { umbra_role?: string } };

// Pass fixed-size ASCII identifiers and the original JS numeric coercion.
// No workflow, prompt, seed, node ID text or extension object is serialized.
export function graphVideoInventory(graph: Record<string, unknown>, inpaint: boolean, outputId?: string) {
  const ids = Object.keys(graph);
  const nodes: VideoNode[] = [];
  const numeric = new Float64Array(ids.length + 2);
  const tags = new Uint8Array(inpaint ? ids.length * 32 : 0);
  const put = (i: number, name: string) => {
    if (name.length > 31) return;
    const at = i * 32;
    tags[at] = name.length;
    for (let j = 0; j < name.length; j++) tags[at + 1 + j] = Math.min(name.charCodeAt(j), 255);
  };
  let output = 0;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    numeric[i + 2] = Number(id);
    if (!inpaint) continue;
    const node = graph[id] as VideoNode;
    nodes.push(node);
    if (id === outputId) output = i + 1;
    else {
      const kind = node?.class_type;
      if (typeof kind === 'string') put(i, kind);
    }
  }
  const api = generationRules();
  const slot = free.pop() ?? { ptr: 0, bytes: 0 };
  try {
    reserve(slot, numeric.byteLength + tags.byteLength);
    const ptr = slot.ptr + numeric.byteLength;
    const numbers = () => new Float64Array(api.memory.buffer, slot.ptr, numeric.length);
    const names = () => new Uint8Array(api.memory.buffer, ptr, tags.length);
    const plan = (phase: number) => {
      names().set(tags);
      const result = api.graphVideoInventory(slot.ptr, numeric.length, ptr, tags.length, output, phase);
      if (result < 0) throw new Error('Invalid graph inventory.');
      return result;
    };
    numbers().set(numeric);
    if (inpaint) {
      plan(0);
      tags.set(names());
      for (let i = 0; i < ids.length; i++) {
        if (tags[i * 32]) continue;
        const node = nodes[i];
        put(i, String(node?._meta?.umbra_role || '').trim().toLowerCase());
      }
    }
    const removed = plan(inpaint ? 1 : 2);
    const result = numbers();
    const discarded = removed ? ids.filter((_, i) => result[i + 2] === 1) : [];
    return { next: result[0], stillNext: result[1], discarded };
  } finally {
    free.push(slot);
  }
}
