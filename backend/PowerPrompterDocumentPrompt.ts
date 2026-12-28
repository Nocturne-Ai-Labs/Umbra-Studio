import { generationRules } from './native/GenerationRules';
import { normalizeProjectedPrompt } from './native/PromptProjection';
import { POWER_PROMPTER_MAX_QUEUE_SETS, sortPowerPrompterCards } from '../shared/power-prompter/powerPrompter';
import type { PowerPrompterCardNode } from '../shared/power-prompter/types';

// Keep ICU ordering, JS coercion and opaque string equality on the host.
// No card text or identifiers are serialized for the layout pass.
let address = 0, capacity = 0;
const key = (v: unknown) => String(v || '').trim();
function token(table: Map<string, number>, raw: unknown): number {
  const name = key(raw);
  if (!name) return 0;
  let value = table.get(name);
  if (!value) table.set(name, value = table.size + 1);
  return value;
}

export function composePowerPrompterDocumentPrompt(document: { cards: PowerPrompterCardNode[]; activeQueueSet: number }): string {
  if (!document.cards.length) return '';
  const api = generationRules();
  const rows = sortPowerPrompterCards(document.cards);
  let end = rows.length * 10;
  let size = end, memberships = 0;
  for (const row of rows) {
    if (Array.isArray(row.chainLinks)) size += row.chainLinks.length;
    if (Array.isArray(row.blockLinks)) size += row.blockLinks.length;
    if (Array.isArray(row.queueSetIds)) memberships += row.queueSetIds.length;
  }
  // Align the numeric memberships independently of the reference count.
  const offset = size + size % 2;
  const required = offset + memberships * 2;
  if (required > 0x3fffffff) throw new RangeError('Prompt link table exceeds the WebAssembly address space.');
  if (required > capacity) {
    const next = Math.max(required, Math.min(0x3fffffff, capacity * 2), 1024);
    address = api.blood_alloc(next * 4, 16);
    capacity = next;
  }
  const page = new Uint32Array(api.memory.buffer, address, size);
  const sets = new Float64Array(api.memory.buffer, address + offset * 4, memberships);
  const ids = new Map<string, number>(), slots = new Map<string, number>();
  for (let i = 0; i < rows.length; ++i) {
    page[i * 6] = token(ids, rows[i].id);
    page[i * 6 + 1] = token(slots, rows[i].slotId);
  }
  const append = (links: unknown) => {
    if (!Array.isArray(links)) return;
    for (const raw of links) {
      const name = key(raw);
      page[end++] = name ? ids.get(name) ?? rows.length + 1 : 0;
    }
  };
  let cursor = 0;
  for (let i = 0; i < rows.length; ++i) {
    const row = rows[i], at = i * 6;
    const listed = Array.isArray(row.queueSetIds);
    page[at + 2] = +!!key(row.text) | (listed ? 2 : row.queueEnabled === false ? 4 : 0);
    if (listed) for (const id of row.queueSetIds!) sets[cursor++] = Number(id);
    page[at + 3] = cursor;
    append(row.chainLinks);
    page[at + 4] = end;
    append(row.blockLinks);
    page[at + 5] = end;
  }
  const count = api.documentLayout(address, size, sets.byteOffset, memberships, rows.length,
    Number.isFinite(document.activeQueueSet) ? document.activeQueueSet : NaN, POWER_PROMPTER_MAX_QUEUE_SETS);
  if (count < 0) throw new Error('Invalid prompt link table.');
  const text: string[] = [];
  for (let i = 0; i < count; ++i) text.push(key(rows[page[i]].text));
  return normalizeProjectedPrompt(text.join(', '));
}
