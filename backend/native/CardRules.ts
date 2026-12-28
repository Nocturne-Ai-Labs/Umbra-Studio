import { runBlood } from './BloodSession';

type Card = {
  type?: string; label?: string; utilityKind?: string; variantTags?: string[];
  randomSetIds?: number[]; queueSetIds?: number[]; queueEnabled?: boolean;
  queueSetOrders?: Record<string, number>; queueCycleWeights?: Record<string, number>;
  queueTraversalRole?: string; wildcardRerolls?: number; chainLinks?: string[]; blockLinks?: string[];
};
type Setting = { key: number; value: number };
type Rule = {
  typeName: 'character' | 'location' | 'expression' | 'action' | 'style' | 'custom';
  wildcard: boolean; queueTraversalRole: 'cycle' | 'fast' | 'hold'; wildcardRerolls: number;
  queueSetIds: number[]; randomSetIds: number[]; weights: Setting[]; orders: Setting[];
  chain: number[]; block: number[]; tags: number[];
};

export class CardRuleError extends Error {}

const text = (value: unknown) => String(value || '').trim();
const key = (value: unknown) => text(value).toLowerCase();
const values = (value: unknown) => Array.isArray(value) ? Array.from(value, text) : [];
// A tag limit counts UTF-16 code units and may split a surrogate pair.
// Use an escaped comparison key in that case and retain the source text.
const wire = (s: string) => /[\uD800-\uDFFF]/u.test(s) || s.startsWith('\0') ? '\0' + JSON.stringify(s) : s;
const ids = (value: unknown) => Array.isArray(value) ? value.map(Number).filter(Number.isFinite) : undefined;
function settings(value: unknown, order: boolean) {
  const result: Setting[] = [];
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [name, raw] of Object.entries(value)) {
      const k = Number(name);
      if (!Number.isFinite(k) || (order && String(k) !== name)) continue;
      const v = Number(raw);
      if (Number.isFinite(v)) result.push({ key: k, value: v });
      else if (!order && v === Infinity) result.push({ key: k, value: 999 });
    }
  }
  return result;
}
const fields = (pairs: Setting[]) => Object.fromEntries(pairs.map(pair => [pair.key, pair.value]));

async function page(cards: { card: Card; id: string }[], active: number, ceiling: number, offset: number) {
  const original = cards.map(({ card }) => ({
    chain: values(card.chainLinks), block: values(card.blockLinks),
    tags: values(card.variantTags).map(s => s.replace(/\s+/g, ' ').slice(0, 32)),
  }));
  const rows = cards.map(({ card, id }, i) => {
    const rerolls = Number(card.wildcardRerolls);
    return {
      typeName: wire(key(card.type)), utility: wire(key(card.utilityKind)), label: wire(key(card.label)),
      role: wire(key(card.queueTraversalRole)), rerolls: Number.isFinite(rerolls) ? rerolls : 1,
      enabled: card.queueEnabled !== false, sets: ids(card.queueSetIds), random: ids(card.randomSetIds) ?? [],
      orders: settings(card.queueSetOrders, true), weights: settings(card.queueCycleWeights, false),
      id: wire(id), chain: original[i].chain.map(wire), block: original[i].block.map(wire),
      tags: original[i].tags.map(tag => wire(tag.toLowerCase())),
    };
  });
  const rules = await runBlood<Rule[]>('card-rules', { active, ceiling, offset, cards: rows });
  if (rules.length !== cards.length) throw new Error('Unexpected card count.');
  return rules.map((rule, i) => ({
    type: rule.typeName, utilityKind: rule.wildcard ? 'wildcard' as const : undefined,
    variantTags: rule.tags.map(index => original[i].tags[index]),
    chainLinks: rule.chain.map(index => original[i].chain[index]),
    blockLinks: rule.block.map(index => original[i].block[index]),
    queueEnabled: rule.queueSetIds.length > 0, queueSetIds: rule.queueSetIds, randomSetIds: rule.randomSetIds,
    queueTraversalRole: rule.queueTraversalRole, wildcardRerolls: rule.wildcardRerolls,
    queueSetOrders: fields(rule.orders), queueCycleWeights: fields(rule.weights),
  }));
}

export async function planCardRules(cards: { card: Card; id: string }[], active: number, ceiling: number) {
  const result: Awaited<ReturnType<typeof page>> = [];
  try {
    for (let offset = 0; offset < cards.length; offset += 128) {
      result.push(...await page(cards.slice(offset, offset + 128), active, ceiling, offset));
    }
  } catch (cause) {
    // Never mistake a failed worker for evidence of a corrupt document.
    throw new CardRuleError('Could not normalize Power Prompter cards.', { cause });
  }
  return result;
}
