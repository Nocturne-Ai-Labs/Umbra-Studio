import { generationRules } from './native/GenerationRules';

export interface PowerPrompterAdmissionGate {
  settled: Promise<void>;
  status: 'pending' | 'accepted' | 'rejected';
  settle: (accepted: boolean) => void;
}

export function createPowerPrompterAdmissionGate(): PowerPrompterAdmissionGate {
  let release = () => {};
  const settled = new Promise<void>((resolve) => { release = resolve; });
  const gate: PowerPrompterAdmissionGate = {
    settled,
    status: 'pending',
    settle(accepted) {
      if (gate.status !== 'pending') return;
      gate.status = accepted ? 'accepted' : 'rejected';
      release();
    },
  };
  return gate;
}

type Placement = 'next' | 'interrupt' | 'end';

const priority = { interrupt: 0, next: 1, end: 2, '': 3 } as const;
const page = 128;
let headRows: number | undefined;

function compact<T>(queue: T[], removed: number[]) {
  if (!removed.length) return;
  if (removed.length === 1) {
    queue.splice(removed[0], 1);
    return;
  }
  let write = removed[0], drop = 0;
  for (let i = write; i < queue.length; i++) {
    if (i === removed[drop]) drop++;
    else queue[write++] = queue[i];
  }
  queue.length = write;
}

/** Give a priority insertion in the same turn a chance to land. Each
 * selection then inspects and consumes one coherent prefix synchronously.
 * A pending gate always restarts selection from the live queue. */
export async function takeAdmittedQueueHead<T extends { admissionGate?: PowerPrompterAdmissionGate }>(
  queue: T[], placement: (item: T) => Placement, held: (item: T) => boolean, before: Placement | '' = '',
): Promise<T | null> {
  if (!queue.length) return null;
  await Promise.resolve();
  const rules = generationRules();
  headRows ??= rules.blood_alloc(page * 4, 8);
  const buffer = new Uint32Array(page);
  while (queue.length) {
    const removed: number[] = [];
    let offset = 0;
    let action = 0;
    let head: T | undefined;
    while (offset < queue.length) {
      const size = Math.min(offset ? page : 8, queue.length - offset);
      for (let i = 0; i < size; i++) {
        const item = queue[offset + i];
        const status = item.admissionGate?.status ?? 'accepted';
        buffer[i] = priority[placement(item)] | (+held(item) << 4)
          | (status === 'accepted' ? 0 : status === 'pending' ? 4 : status === 'rejected' ? 8 : 12);
      }
      const data = new Uint32Array(rules.memory.buffer, headRows, size);
      data.set(buffer.subarray(0, size));
      const result = rules.queueHead(headRows, size, priority[before]);
      action = result & 255;
      if (action === 4) throw new Error('Invalid admission gate.');
      for (let i = 0; i < ((result >>> 8) & 255); i++) removed.push(offset + data[i]);
      if (action) {
        const index = offset + (result >>> 16);
        head = queue[index];
        if (action === 1) removed.push(index);
        break;
      }
      offset += size;
    }
    compact(queue, removed);
    if (action === 1) return head!;
    if (action !== 2) return null;
    await head!.admissionGate!.settled;
  }
  return null;
}
