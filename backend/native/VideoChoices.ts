import { runBlood } from './BloodSession';
import { readComfyInputChoices } from '../../shared/umbra-ui/comfyInputChoices';

export function videoLoraChoices(info: Record<string, unknown> | null) {
  const loader = info?.LoraLoaderModelOnly as { input?: { required?: { lora_name?: unknown } } } | undefined;
  return readComfyInputChoices(loader?.input?.required?.lora_name);
}

const slash = (name: string) => name.replace(/\\/g, '/');
type Hit = { index: number; count: number };

// Compare JS strings with the runtime's original spelling. Index only
// requested keys and preserve duplicates so Linux ambiguities stay visible.
export function videoChoiceMatches(choices: unknown[], names: string[], keys = names.map(slash)) {
  const exact = new Map<string, Hit>();
  const folded = new Map<string, Hit>();
  for (const key of keys) {
    exact.set(key, { index: 0, count: 0 });
    folded.set(key.toLowerCase(), { index: 0, count: 0 });
  }
  let catalog = false;
  choices.forEach((item, index) => {
    if (typeof item !== 'string') return;
    catalog = true;
    const key = slash(item);
    const a = exact.get(key);
    if (a) { a.index = index; a.count++; }
    const b = folded.get(key.toLowerCase());
    if (b) { b.index = index; b.count++; }
  });
  const matches = keys.map((key, i) => {
    const a = exact.get(key)!;
    const b = folded.get(key.toLowerCase())!;
    return { name: names[i], exact: a.count, exactIndex: a.index, folded: b.count, foldedIndex: b.index };
  });
  return { catalog, matches };
}

export async function resolveVideoChoices(names: string[], choices: unknown[], ltx: boolean, keys?: string[]) {
  const { catalog, matches } = videoChoiceMatches(choices, names, keys);
  return runBlood<{ indices: number[]; issue: string }>('video-workflow', { action: 'names', ltx, catalog, names: matches });
}
