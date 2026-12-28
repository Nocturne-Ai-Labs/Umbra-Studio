import { generationRules } from './GenerationRules';

// One synchronous scratch area shared by the dataset catalog and job
// history. Only container rows enter it, never every image or output.
let pointer = 0;
let capacity = 0;
export function timeOrder<T, K extends keyof T>(rows: T[], key: K) {
  if (rows.length < 2) return { ordered: rows, visible: rows.length };
  const rules = generationRules();
  if (capacity < rows.length) {
    const next = 2 ** Math.ceil(Math.log2(Math.max(64, rows.length)));
    pointer = rules.blood_alloc(3 * next * 8, 16);
    capacity = next;
  }
  const data = new Float64Array(rules.memory.buffer, pointer, 3 * rows.length);
  const history = key === 'createdAt';
  let legacy = false;
  for (let i = 0; i < rows.length; i++) {
    data[i] = Number(rows[i][key]);
    if (history && Number.isNaN(data[i])) legacy = true;
  }
  const visible = rules.timestampOrder(pointer, data.length, +history);
  if (!visible || visible > rows.length) throw new Error('Invalid timestamp order.');
  // Old ledgers can omit creation times. With incomparable values the
  // original engine's sort order is implementation-defined. Retain it
  // only for those malformed records so opening a file cannot reorder it.
  const ordered = legacy
    ? rows.slice().sort((a, b) => Number(b[key]) - Number(a[key]))
    : rows.map((_, i) => rows[data[rows.length + i]]);
  return { ordered, visible };
}
