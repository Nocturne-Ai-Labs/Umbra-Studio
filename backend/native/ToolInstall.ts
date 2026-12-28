import { generationRules } from './GenerationRules';

// One synchronous scratch area for these rules. Do not retain any view
// across a call that can allocate in the shared WebAssembly instance.
let address = 0, capacity = 0;
function input(text: string, lines = 0) {
  const api = generationRules();
  const offset = Math.ceil(text.length / 2) * 4;
  const required = offset + lines * 4;
  if (!address || required > capacity) {
    capacity = Math.max(1024, capacity * 2, required);
    address = api.blood_alloc(capacity, 8);
  }
  const units = new Uint16Array(api.memory.buffer, address, text.length);
  for (let i = 0; i < text.length; i++) units[i] = text.charCodeAt(i);
  return { api, pointer: address, output: address + offset };
}

export function selectDirectory(names: string[], toolkit: boolean): string | undefined {
  const list = names.join('\0').toLowerCase();
  const { api, pointer } = input(list);
  const chosen = api.installDirectory(pointer, list.length, +toolkit);
  return names[chosen - 1];
}

export function selectRoot(tool: 'comfyui' | 'aitoolkit' | 'manager', configured: boolean, kind: number, preferred: boolean) {
  const index = { comfyui: 0, aitoolkit: 1, manager: 2 };
  const source = generationRules().installRoot(index[tool], +configured, kind, +preferred);
  return (['detect', 'configured', 'parent', 'preferred'] as const)[source];
}

export function chooseLayout(toolkit: boolean, directory: boolean, entries: number, python: number) {
  const value = generationRules().installLayout(+toolkit, +directory, entries, python);
  return { detected: !!(value & 32), ui: !!(value & 16), entry: ((value >>> 2) & 3) - 1, python: (value & 3) - 1 };
}

export function launchReady(busy: boolean, official: boolean, managed: boolean,
  tool: { detected: boolean; pythonPath?: string; mainScript?: string }) {
  return !!generationRules().installReady(+busy, +official, +managed, +tool.detected, +!!tool.pythonPath, +!!tool.mainScript);
}

export function reuseCapability(type: 'sage' | 'node', available: boolean, launch: boolean, age: number) {
  return !!generationRules().installCache(+(type === 'sage'), +available, +launch, age);
}

export function useLegacyConfig(modern: boolean, legacy: boolean) {
  return !!generationRules().installConfig(+modern, +legacy);
}

function settingCode(raw: unknown, attention: boolean) {
  const value = String(raw ?? '').trim().toLowerCase();
  const { api, pointer } = input(value);
  return api.installSetting(pointer, value.length, +attention);
}

export function normalizeComfySecurityLevel(raw: unknown): string | null {
  return [null, 'strong', 'normal', 'normal-', 'weak'][settingCode(raw, false)];
}

export function normalizeComfyAttentionBackend(raw: unknown): string {
  return ['default', 'sage', 'flash', 'pytorch', 'split', 'quad'][settingCode(raw, true)];
}

export function upsertComfySecurityLevelInIni(raw: string, level: string) {
  const lines = raw ? raw.split(/\r?\n/) : [];
  const { api, pointer, output } = input(raw, lines.length);
  const action = api.installIni(pointer, raw.length, output, lines.length);
  const value = 'security_level = ' + level;
  if (action < 0 || action > lines.length + 2) throw new Error('Invalid Manager configuration line count.');
  if (action === 0) {
    const replace = new Uint32Array(api.memory.buffer, output, lines.length);
    for (let i = 0; i < lines.length; i++) if (replace[i]) lines[i] = value;
  } else if (action >= 3) {
    lines.splice(action - 2, 0, value);
  } else {
    if (action === 2) lines.push('');
    lines.push('[default]', value);
  }
  return lines.join(raw.includes('\r\n') ? '\r\n' : '\n');
}
