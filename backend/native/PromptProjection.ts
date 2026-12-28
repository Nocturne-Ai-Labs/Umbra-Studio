import { randomUUID } from 'node:crypto';
import { generationRules, prompterChoice } from './GenerationRules';
import { POWER_PROMPTER_MAX_QUEUE_SETS as maximum, sortPowerPrompterCards } from '../../shared/power-prompter/powerPrompter';
import type { PowerPrompterCardNode as Card, PowerPrompterCardDocument as Document } from '../../shared/power-prompter/types';
import type { PowerPrompterQueueMode, QueuePromptPreviewToken } from '../../shared/power-prompter/queueCore';

// The projection completes synchronously before opening the native session.
// Reuse one page independent of card count, text length and shuffle salt.
const chunk = 8192, capacity = chunk * 3 + 4;
let address: number | undefined;
let cache: { bytes: Buffer; numbers: Float64Array } | undefined;
function scratch() {
  const api = generationRules();
  address ??= api.blood_alloc(capacity * 2, 16);
  if (!cache || cache.bytes.buffer !== api.memory.buffer) {
    cache = {
      bytes: Buffer.from(api.memory.buffer, address, capacity * 2),
      numbers: new Float64Array(api.memory.buffer, address, capacity / 4),
    };
  }
  return cache;
}

function clean(text: string, mode = 0): string {
  if (!text) return '';
  const { bytes } = scratch();
  const api = generationRules();
  let output = '', state = 0;
  for (let i = 0; i < text.length; i += chunk) {
    const input = text.length <= chunk ? text : text.slice(i, i + chunk);
    const start = bytes.write(input, 0, input.length * 2, 'utf16le');
    const packed = api.promptText(bytes.byteOffset, capacity, input.length, mode, state);
    output += bytes.toString('utf16le', start, start + (packed & 65535) * 2);
    state = packed >>> 16;
    if (mode === 1 && output.length >= 80) return output.slice(0, 80).trim();
  }
  return output;
}

// Compose the selected text with the same bounded UTF-16 projection as queue previews.
export function normalizeProjectedPrompt(text: string) {
  return clean(text);
}

const trim = (raw: unknown) => String(raw || '').trim();
const record = (raw: unknown) => raw && typeof raw === 'object' && !Array.isArray(raw)
  ? raw as Record<string, unknown> : undefined;
function links(values: unknown, self: string): string[] {
  if (!Array.isArray(values) || !values.length) return [];
  const ids = new Set<string>();
  for (const raw of values) {
    const id = trim(raw);
    if (id && id !== self) ids.add(id);
  }
  return [...ids];
}

export function normalizeUmbraWildcardHoldSelections(values: unknown) {
  const result: Record<string, string> = {};
  const input = record(values);
  if (!input) return result;
  const { bytes } = scratch();
  for (const [rawName, rawId] of Object.entries(input)) {
    const name = trim(rawName).toLowerCase(), id = trim(rawId).toUpperCase();
    if (!name || id.length !== 22) continue;
    bytes.write(id, 0, id.length * 2, 'utf16le');
    if (generationRules().promptSelection(bytes.byteOffset, id.length)) result[name] = id;
  }
  return result;
}

function memberships(card: Card, index: number) {
  const api = generationRules(), { numbers } = scratch();
  const ids = card.queueSetIds;
  let mask = 0;
  if (!Array.isArray(ids)) {
    mask = api.promptMembers(numbers.byteOffset, 0, maximum, 0, +(card.queueEnabled === false));
  } else {
    for (let i = 0; i < ids.length; i += numbers.length) {
      const n = Math.min(numbers.length, ids.length - i);
      for (let j = 0; j < n; j++) numbers[j] = Number(ids[i + j]);
      mask |= api.promptMembers(numbers.byteOffset, n, maximum, 1, 0);
    }
  }
  const sets: { id: number; weight: number; order: number }[] = [];
  if (!mask) return sets;
  const weights = record(card.queueCycleWeights), orders = record(card.queueSetOrders);
  if (weights) {
    numbers.fill(1, 0, maximum + 1);
    for (const [rawId, value] of Object.entries(weights)) {
      // Inactive aliases must not coerce malformed weight values.
      const id = api.prompterSet(Number(rawId), maximum, 1);
      if (!(mask & (1 << id))) continue;
      const weight = api.promptWeight(Number(value));
      if (weight) numbers[id] = weight;
    }
  }
  for (let id = 1; id <= maximum; id++) {
    if (mask & (1 << id)) sets.push({
      id, weight: weights ? numbers[id] : 1, order: api.promptOrder(Number(orders?.[id]), index),
    });
  }
  return sets;
}

type Slot = { slot: number; label: string; type: Card['type']; kind: number; role: number };

// Only project fields consumed by prompt-build. Locale collation, case
// folding, UUID generation and the exact JSON shuffle input stay in JS.
export function projectPromptBuild(
  document: Pick<Document, 'activeQueueSet' | 'cards' | 'styleSeedMode'>,
  mode: PowerPrompterQueueMode, options: Record<string, unknown>,
) {
  const api = generationRules();
  const now = new Date().toISOString();
  const cards = sortPowerPrompterCards(document.cards);
  const dates = [...new Set(cards.map(card => String(card.createdAt || now)))].sort((a, b) => a.localeCompare(b));
  const ages = new Map<string, number>();
  let rank = 0;
  dates.forEach((date, i) => {
    if (i && date.localeCompare(dates[i - 1]) !== 0) rank++;
    ages.set(date, rank);
  });
  const slots = new Map<string, Slot>();
  const tokens: QueuePromptPreviewToken[] = [];
  const countOnly = options.countOnly === true, prompt = +(mode === 'prompt');
  const plan = api.promptPlan(prompterChoice(options.traversalMode), Number(options.diversity),
    prompt, +(options.shuffleEnabled === true), +countOnly);
  // The shared selector may allocate its first WASM page. Obtain views
  // after that allocation so a memory growth cannot detach them.
  const { bytes } = scratch();
  const salted: { id: string; text: string; skipVariant: boolean; queueSetIds: number[] }[] = [];
  const input = cards.map((card, index) => {
    const label = trim(card.label) || (card.type === 'custom' ? 'Custom' : card.type[0].toUpperCase() + card.type.slice(1));
    const id = trim(card.id) || randomUUID();
    const slotId = trim(card.slotId) || 'pp-slot-' + (label.toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || String(card.type)) + '-' + randomUUID();
    let first = slots.get(slotId);
    if (!first) {
      const prefix = label.slice(0, 16).toLowerCase();
      bytes.write(prefix, 0, prefix.length * 2, 'utf16le');
      const kind = api.promptSlot(bytes.byteOffset, prefix.length, +(card.type === 'custom'),
        +(card.type === 'style'), +(card.utilityKind === 'wildcard'));
      first = { slot: slots.size, label, type: card.type, kind, role: 3 };
      slots.set(slotId, first);
    }
    const role = trim(card.queueTraversalRole).toLowerCase().slice(0, 5);
    bytes.write(role, 0, role.length * 2, 'utf16le');
    const skip = card.skipVariant === true;
    const flags = api.promptVariant(bytes.byteOffset, role.length, first.kind, first.role,
      prompt, +skip, Number(card.wildcardRerolls));
    first.role = flags & 3;
    const raw = String(card.text || '');
    const text = flags & 8 ? '' : raw.trim();
    const sets = memberships(card, index);
    if (plan & 2) salted.push({ id, text: raw, skipVariant: skip, queueSetIds: sets.map(set => set.id) });
    const name = clean(String(card.variantName || ''), 1);
    const hold = !!(flags & 4);
    tokens.push({
      slotId, slotLabel: first.label, slotType: first.type, variantId: id, variantName: name, text,
      ...(first.kind === 1 ? {
        wildcardMode: hold ? 'hold' as const : 'reroll' as const,
        wildcardRerolls: (flags >>> 4) & 1023,
        wildcardHoldSelections: normalizeUmbraWildcardHoldSelections(card.wildcardHoldSelections),
        ...(card.wildcardContextEnabled === true ? { wildcardContextEnabled: true } : {}),
      } : {}),
    });
    return {
      slot: first.slot, id, text, clean: clean(text), name, folder: clean(name, 2) || 'Style',
      style: first.kind === 2, role: first.role, age: ages.get(String(card.createdAt || now)), skip,
      rerolls: flags >>> 14,
      links: links(card.chainLinks, id), blocks: links(card.blockLinks, id), sets,
    };
  });
  const salt = plan & 2 ? clean(JSON.stringify({
    shuffleSeed: api.prompterShuffle(Number(options.shuffleSeed)),
    activeQueueSet: document.activeQueueSet,
    cards: salted,
  })) : '';
  return {
    tokens, request: {
      mode, countOnly, cards: input, salt, maximum,
      active: api.prompterSet(Number(options.setIdOverride ?? document.activeQueueSet), maximum, 0),
      limit: api.prompterLimit(Number(options.promptLimit)), all: options.includeAllSets === true,
      same: document.styleSeedMode !== 'different', exhaustive: !!(plan & 1),
    },
  };
}
