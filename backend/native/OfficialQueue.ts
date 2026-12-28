import { normalizeOfficialVideoWorkflowSelection as normalize } from '../../shared/umbra-ui/officialVideoWorkflow';
import { generationRules } from './GenerationRules';

const capacity = 4096;
let pointer: number | undefined;
const invalid = () => new Error('Each official queue request must use one intact native capture. Queue different captures separately.');

export function selectedQueueCapture(generations: unknown[]) {
  const raw = (row: unknown) => (row as { officialWorkflow?: unknown } | null)?.officialWorkflow;
  if (!generations.some(row => raw(row) != null)) return;
  const first = raw(generations[0]);
  const selected = normalize(first);
  if (!selected) throw invalid();
  const width = 2 + 3 * selected.bindings.length;
  const api = generationRules();
  pointer ??= api.blood_alloc(capacity * 4, 16);
  const rows = new Uint32Array(api.memory.buffer, pointer, capacity);
  const values = new Map<string, number>();
  let offset = 0;
  const write = (text: string) => {
    if (offset < width && !values.has(text)) values.set(text, values.size + 1);
    rows[offset++] = values.get(text) ?? 0;
  };
  const flush = () => {
    if (!api.officialQueue(pointer!, offset, width)) throw invalid();
    offset = width;
  };
  for (let i = 0; i < generations.length; i++) {
    if (!(i in generations)) continue;
    const item = raw(generations[i]);
    if (i && item === first) continue;
    const capture = i ? normalize(item) : selected;
    if (!capture || capture.bindings.length !== selected.bindings.length) throw invalid();
    if (offset + width > capacity) flush();
    write(capture.workflowId);
    write(capture.captureId);
    for (const binding of capture.bindings) {
      write(binding.nodeId);
      write(binding.inputName);
      write(binding.value);
    }
  }
  flush();
  return selected;
}
