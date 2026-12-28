import { generationRules } from './GenerationRules';
import { readComfyInputChoices } from '../../shared/umbra-ui/comfyInputChoices';

export type CatalogKind = 'checkpoint' | 'lora';
const capacity = 256;
let pointer: number | undefined;
function workspace() {
  const api = generationRules();
  pointer ??= api.blood_alloc(capacity * 2, 16);
  return { api, pointer, text: new Uint16Array(api.memory.buffer, pointer, capacity) };
}
type Workspace = ReturnType<typeof workspace>;
const inputs = [[], ['checkpoint_name', 'ckpt_name'], ['lora_name', 'selected_lora']];
function nodeKeys(label: string, lora: boolean, { text, api, pointer }: Workspace) {
  if (!lora && label.length > capacity) return inputs[0];
  // Keep the last three units for a token split between windows.
  for (let i = 0; i < label.length; i += capacity - 3) {
    const n = Math.min(capacity, label.length - i);
    for (let j = 0; j < n; ++j) text[j] = label.charCodeAt(i + j);
    const type = api.studioCatalogNode(pointer, n, +lora);
    if (type) return inputs[type];
    if (n < capacity) break;
  }
  return inputs[0];
}

export function catalogName(value: unknown): string {
  return String(value || '').trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/{2,}/g, '/');
}
export function addCatalogChoices(items: Set<string>, choices: unknown[], extension: boolean, scratch = workspace()) {
  const { api, pointer, text } = scratch;
  for (const value of choices) {
    const item = catalogName(value);
    const n = Math.min(12, item.length);
    for (let i = 0; i < n; ++i) text[i] = item.charCodeAt(item.length - n + i);
    const action = api.studioCatalogChoice(pointer, n, item.length, +extension);
    if (action) items.add(action === 2 ? item + '.safetensors' : item);
  }
}

export function catalogItems(kind: CatalogKind, info: Record<string, unknown>) {
  const scratch = workspace(), items = new Set<string>();
  for (const name of Object.keys(info)) {
    const keys = nodeKeys(name, kind === 'lora', scratch);
    if (!keys.length) continue;
    const raw = (info[name] as { input?: { required?: object; optional?: object } } | null)?.input;
    for (const section of [raw?.required, raw?.optional]) {
      if (!section || typeof section !== 'object' || Array.isArray(section)) continue;
      for (const key of keys) {
        const choices = readComfyInputChoices((section as Record<string, unknown>)[key]);
        if (choices) addCatalogChoices(items, choices, false, scratch);
      }
    }
  }
  return items;
}

const roots = ['', 'loras/', 'checkpoints/', 'diffusion_models/', 'unet/'];
export function metadataCandidates(kind: CatalogKind, name: string) {
  name = catalogName(name);
  if (!name) return new Set<string>();
  const leaf = name.slice(name.lastIndexOf('/') + 1) || name;
  const stem = (value: string) => value.replace(/\.(?:bin|ckpt|pt|pth|safetensors)$/i, '');
  const parts = [name, stem(name), leaf, stem(leaf)];
  const out = new Set<string>();
  const { studioCatalogCandidate } = generationRules();
  for (let i = 0; ; ++i) {
    const mode = studioCatalogCandidate(+(kind === 'lora'), i);
    if (!mode) break;
    const value = parts[mode & 3];
    if (kind === 'lora') {
      const path = catalogName(value);
      if (path) out.add(roots[mode >> 2] + path);
    } else out.add(catalogName(roots[mode >> 2] + value));
  }
  return out;
}
