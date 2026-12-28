import { runBlood } from './BloodSession';
import { CardRuleError } from './CardRules';

// Legacy JS limits count UTF-16 units, including isolated surrogates.
// Encode every surrogate independently so the private range cannot collide
// with a literal supplementary character in a user-supplied title.
const wire = (raw: unknown) => String(raw || '').replace(/[\ud800-\udfff]/g,
  unit => String.fromCodePoint(0xf0000 + unit.charCodeAt(0) - 0xd800));
const fromWire = (text: string) => text.replace(/[\u{f0000}-\u{f07ff}]/gu,
  unit => String.fromCharCode(unit.codePointAt(0)! - 0xf0000 + 0xd800));
const finite = (raw: unknown) => {
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
};

function plan<T>(action: string, input: object, lane?: string) {
  return runBlood<T>('saved-policy', { action, ...input }, { lane });
}

export async function savedQueueNames(values: readonly unknown[]) {
  const names: string[] = [];
  for (let offset = 0; offset < values.length; offset += 512) {
    const page = values.slice(offset, offset + 512).map(wire);
    const normalized = await plan<string[]>('names', { names: page });
    if (normalized.length !== page.length) throw new Error('Incomplete saved queue name list.');
    names.push(...normalized.map(fromWire));
  }
  return names;
}

export const normalizePPSavedQueueId = (id: unknown) => plan<string>('id', { value: wire(id) });

export function normalizePPQueueHistoryId(id: unknown) {
  // IDs derived from backend request hashes are canonical. Per-prompt
  // progress writes never need an extra round trip to normalize them.
  if (typeof id === 'string' && /^request-[0-9a-f]{64}$/.test(id)) return Promise.resolve(id);
  return plan<string>('history', { value: wire(id) });
}

export async function createSavedIdentity(name: unknown, suffix: string, stamp = '') {
  const row = await plan<{ name: string; id: string }>('create', { value: wire(name), suffix, stamp });
  return { name: fromWire(row.name), id: row.id };
}

type Preview = {
  id: string; name: string; path: string; type: 'image' | 'video' | 'gif'; mediaKind?: string;
  promptIndex?: number; promptId?: string; setId?: number; modified?: number;
};
type PlannedPreview = Omit<Required<Preview>, 'type'> & { kind: Preview['type'] };

export async function normalizePPQueueHistoryPreviewImages(value: unknown): Promise<Preview[]> {
  const output: Preview[] = [];
  if (!Array.isArray(value)) return output;
  let keys: string[] = [];
  for (let offset = 0; offset < value.length; offset += 128) {
    const previews = [];
    for (const row of value.slice(offset, offset + 128)) {
      if (!row || typeof row !== 'object') continue;
      const path = String(row.path || row.fullpath || row.fullPath || '');
      previews.push({
        path: wire(path), lower: /[^\x00-\x7f]/.test(path) ? wire(path.toLowerCase()) : undefined,
        id: row.id ? wire(row.id) : undefined, name: wire(row.name || row.filename),
        kind: wire(row.type || row.mediaKind), mediaKind: wire(row.mediaKind || row.type),
        promptId: wire(row.promptId), promptIndex: finite(row.promptIndex),
        setId: finite(row.setId ?? row.promptSetId), modified: finite(row.modified ?? row.mtime ?? row.updatedAt),
      });
    }
    if (!previews.length) continue;
    const result = await plan<{ keys: string[]; rows: PlannedPreview[]; full: boolean }>('previews', { previews, keys });
    keys = result.keys;
    for (const row of result.rows) output.push({
      id: fromWire(row.id), path: fromWire(row.path), name: fromWire(row.name), type: row.kind,
      ...(row.mediaKind ? { mediaKind: fromWire(row.mediaKind) } : {}),
      ...(row.promptIndex != null ? { promptIndex: row.promptIndex } : {}),
      ...(row.promptId ? { promptId: fromWire(row.promptId) } : {}),
      ...(row.setId != null ? { setId: row.setId } : {}),
      ...(row.modified != null ? { modified: row.modified } : {}),
    });
    if (result.full) break;
  }
  return output;
}

type Snapshot = {
  file?: string | null; targetBridgeId?: string; dispatchDelayMs?: number; snapshotSchemaVersion?: number;
  promptEntries?: unknown[]; promptOutputSubfolders?: string[]; promptStyleNames?: string[];
};
type Annotation = { folder: string; style: string; shape: string; prompt?: string | null };
type Page = { file: string; targetBridgeId: string; dispatchDelayMs: number; schema: number; rows: Annotation[] };

// Source indices come from the compacted queue plan. Keep token objects,
// generation controls, opaque entry fields and editor data in the host.
export async function savedSnapshotFields(snapshot: Snapshot, sourceIndices: number[], prompts: string[], grouped: boolean) {
  const entries = Array.isArray(snapshot.promptEntries) ? snapshot.promptEntries : undefined;
  const promptEntries: unknown[] | undefined = entries ? [] : undefined;
  const promptOutputSubfolders: string[] = [], promptStyleNames: string[] = [];
  const delay = Number(snapshot.dispatchDelayMs) || 0;
  const schema = grouped ? Number(snapshot.snapshotSchemaVersion) || 2 : undefined;
  let header: Page | undefined;
  for (let offset = 0; offset < sourceIndices.length; offset += 512) {
    const rows = sourceIndices.slice(offset, offset + 512).map((index, i) => {
      const entry = entries?.[index] as Record<string, unknown> | undefined;
      const prompt = entry?.prompt;
      return {
        folder: wire(snapshot.promptOutputSubfolders?.[index]), style: wire(snapshot.promptStyleNames?.[index]),
        shape: Array.isArray(entry?.tokens) ? 'tokens' : entry == null ? '' : typeof entry,
        prompt: prompt && prompt !== prompts[offset + i] ? wire(prompt) : undefined,
      };
    });
    const metadata = offset ? {} : {
      file: typeof snapshot.file === 'string' ? wire(snapshot.file) : '',
      targetBridgeId: wire(snapshot.targetBridgeId), dispatchDelayMs: finite(delay),
      grouped, schema: finite(schema),
    };
    const page = await plan<Page>('snapshot', { snapshot: { ...metadata, rows } }, 'snapshot');
    if (page.rows.length !== rows.length) throw new Error('Incomplete saved queue metadata.');
    header ??= page;
    page.rows.forEach((row, i) => {
      promptOutputSubfolders.push(fromWire(row.folder));
      promptStyleNames.push(fromWire(row.style));
      if (promptEntries) {
        const source = entries![sourceIndices[offset + i]] as Record<string, unknown>;
        promptEntries.push({
          ...(row.shape ? source : {}),
          prompt: row.prompt == null ? prompts[offset + i] : fromWire(row.prompt),
          tokens: row.shape === 'tokens' ? source.tokens : [],
        });
      }
    });
  }
  if (!header) throw new Error('Missing saved queue metadata.');
  return {
    file: fromWire(header.file) || null, targetBridgeId: fromWire(header.targetBridgeId),
    dispatchDelayMs: delay === Infinity ? delay : header.dispatchDelayMs,
    schema: schema === Infinity ? schema : header.schema || null, promptEntries, promptOutputSubfolders, promptStyleNames,
  };
}

type CardSource = { label?: unknown; variantName?: unknown; order?: unknown };
type CardPlan = {
  indices: number[]; duplicates: number[]; labels: string[]; variants: string[]; model: string; color: string;
};

export async function savedCardLayout(
  inputs: { id: string; card: CardSource; createdAt: string }[], rules: { type: string }[],
  model: unknown, color: unknown,
) {
  try {
    const cards = inputs.map(({ id, card, createdAt }, index) => ({
      id: wire(id), kind: rules[index].type, label: wire(card.label), variant: wire(card.variantName),
      order: finite(card.order), created: createdAt.replace(/^-/, '!'),
    }));
    const result = await plan<CardPlan>('cards', { cards, value: wire(model), color: wire(color) }, 'cards');
    if ([result.indices, result.labels, result.variants].some(rows => rows.length !== cards.length)) {
      throw new Error('Incomplete card layout.');
    }
    return { ...result, model: fromWire(result.model), labels: result.labels.map(fromWire), variants: result.variants.map(fromWire) };
  } catch (cause) {
    // A worker fault must never trigger corrupt-sidecar repair.
    throw new CardRuleError('Could not normalize Power Prompter card layout.', { cause });
  }
}

