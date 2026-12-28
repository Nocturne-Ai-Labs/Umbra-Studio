import { closeBloodLane, runBlood } from './BloodSession';
import { CoreError } from './CoreError';

const action = 'prompt-expansion';
const lane = 'admission';
const canceled = Symbol('canceled');
let pending = Promise.resolve();

interface QueueGroup {
  prompts: string[];
  state: any;
}

interface LibraryPart {
  name: string;
  values: string[];
  choices: { id?: string; value: string; chance: number }[];
  last: boolean;
}

interface Expanded {
  missingFolds: string[];
  prompt: string;
  texts: string[];
  resolved: { name: string; id: string; value: string }[];
}

// Project only wildcard fields. The original library can carry generator
// definitions, filesystem metadata and large arrays of choices.
function* parts(library: unknown) {
  if (!Array.isArray(library)) return;
  for (const item of library) {
    const name = String(item?.name || '').trim().toLowerCase();
    if (!name || !Array.isArray(item.values) || !item.values.length) continue;
    const choices: any[] = Array.isArray(item.choices) ? item.choices : [];
    const length = Math.max(item.values.length, choices.length);
    let part: LibraryPart = { name, values: [], choices: [], last: false };
    let units = name.length;
    for (let at = 0; at < length; at++) {
      if (at < item.values.length) {
        const value = String(item.values[at] || '');
        units += value.length;
        part.values.push(value);
      }
      if (at < choices.length) {
        const choice = choices[at];
        const chance = Number(choice?.chance);
        const id = choice?.id ? String(choice.id).trim().toUpperCase() : undefined;
        const value = String(choice?.value || '');
        units += (id?.length || 0) + value.length;
        part.choices.push({ id, value, chance: Number.isFinite(chance) ? chance : 0 });
      }
      if (at + 1 === length || units >= 256 * 1024 || part.values.length + part.choices.length >= 1024) {
        part.last = at + 1 === length;
        yield { part, units };
        part = { name, values: [], choices: [], last: false };
        units = name.length;
      }
    }
  }
}

function segment(raw: any, index: number) {
  const hold = String(raw?.wildcardMode || '').trim().toLowerCase() === 'hold';
  const selections = raw?.wildcardHoldSelections;
  const held = hold && selections && typeof selections === 'object' && !Array.isArray(selections)
    ? Object.entries(selections).map(([name, id]) => ({
      name: name.trim().toLowerCase(), id: String(id || '').trim().toUpperCase(),
    }))
    : [];
  return {
    text: String(raw?.text || ''),
    slot: String(raw?.slotId || raw?.variantId || index).trim() || String(index),
    context: raw?.wildcardContextEnabled === true,
    hold,
    held,
  };
}

function* prompts(groups: QueueGroup[]) {
  for (const [group, { prompts, state }] of groups.entries()) {
    const entries = Array.isArray(state?.promptEntries) ? state.promptEntries : [];
    const base = Math.max(0, Math.floor(Number(state?.generation?.seed) || 0));
    for (const [index, prompt] of prompts.entries()) {
      const raw = entries[index];
      const entry = raw && typeof raw === 'object' ? raw : {};
      const tokens: any[] = Array.isArray(entry.tokens) ? entry.tokens : [];
      // Numeric seed strings retain ECMAScript rounding, including seeds
      // near MAX_SAFE_INTEGER. Blood hashes their UTF-16 code units.
      yield {
        group, entry, tokens,
        row: { prompt, base: String(base), seed: String(base + index), tokens: tokens.map(segment) },
      };
    }
  }
}

type Input = ReturnType<typeof prompts> extends Generator<infer T> ? T : never;

async function expand<T extends QueueGroup>(groups: T[], library: unknown, stopped: () => boolean): Promise<T[]> {
  if (!groups.length || stopped()) return [];
  const version = crypto.randomUUID();
  let offset = 0;
  async function send<R>(request: object) {
    if (stopped()) throw canceled;
    const result = await runBlood<R>(action, { version, offset, ...request }, { lane, keepAlive: true });
    if (stopped()) throw canceled;
    return result;
  }

  const result = groups.map(group => ({
    ...group,
    prompts: [] as string[],
    state: { ...(group.state && typeof group.state === 'object' ? group.state : {}), promptEntries: [] },
  }));
  // Both passes can be shortened by the Blood reply budget. The second
  // pass contains only rows that require context-sensitive Unicode casing.
  async function expandRows(rows: Input['row'][]) {
    let size = rows.length;
    const outputs: Expanded[] = [];
    while (outputs.length < rows.length) {
      const batch = rows.slice(outputs.length, outputs.length + size);
      let reply: Expanded[];
      try {
        reply = await send<Expanded[]>({ action: 'expand', rows: batch });
      } catch (error) {
        if (!(error instanceof CoreError) || error.status !== 413 || batch.length <= 1) throw error;
        size = Math.ceil(batch.length / 2);
        continue;
      }
      if (!Array.isArray(reply) || !reply.length || reply.length > batch.length) {
        throw new Error('Incomplete wildcard expansion page.');
      }
      outputs.push(...reply);
      if (reply.length < batch.length) size = reply.length;
    }
    return outputs;
  }

  async function expandPage(page: Input[]) {
    const reply = await expandRows(page.map(input => input.row));
    const slots: number[] = [];
    const retry = [];
    for (const [i, output] of reply.entries()) {
      if (!output.missingFolds?.length) continue;
      const folds = [...new Set(output.missingFolds)].map(text => ({ text, lower: text.toLowerCase() }));
      retry.push({ ...page[i].row, folds });
      slots.push(i);
    }
    if (retry.length) {
      const corrected = await expandRows(retry);
      for (const [i, output] of corrected.entries()) {
        if (!output || output.missingFolds?.length) throw new Error('Incomplete wildcard case mapping.');
        reply[slots[i]] = output;
      }
    }
    for (const [index, output] of reply.entries()) {
      const { group, entry, tokens, row } = page[index];
      const { prompt, resolved, texts } = output;
      if (!Array.isArray(texts) || texts.length !== tokens.length || !Array.isArray(resolved) || typeof prompt !== 'string') {
        throw new Error('Invalid wildcard expansion result.');
      }
      const target = result[group];
      target.prompts.push(prompt);
      target.state.promptEntries.push({
        ...entry, originalPrompt: row.prompt, prompt,
        tokens: tokens.map((token, index) => ({
          ...(token && typeof token === 'object' ? token : {}), text: texts[index],
        })),
        wildcardResolutions: resolved,
      });
    }
  }

  async function upload(chunk: LibraryPart[]) {
    const ack = await send<number>({ action: offset ? 'append' : 'open', library: chunk });
    if (ack !== offset + chunk.length) throw new Error('Incomplete wildcard library upload.');
    offset = ack;
  }

  try {
    let chunk: LibraryPart[] = [];
    let items = 0;
    let content = 0;
    for (const { part, units } of parts(library)) {
      content += units;
      chunk.push(part);
      items += part.values.length + part.choices.length;
      if (chunk.length >= 128 || items >= 2048 || content >= 256 * 1024) {
        await upload(chunk);
        content = 0;
        chunk = [];
        items = 0;
      }
    }
    if (chunk.length || !offset) await upload(chunk);

    let page: Input[] = [];
    let units = 0;
    for (const input of prompts(groups)) {
      page.push(input);
      units += input.row.prompt.length;
      for (const token of input.row.tokens) {
        units += token.text.length + token.slot.length + 64;
        for (const item of token.held) units += item.id.length + item.name.length + 16;
      }
      if (page.length >= 128 || units >= 256 * 1024) {
        await expandPage(page);
        page = [];
        units = 0;
      }
    }
    if (page.length) await expandPage(page);
    for (const group of result) {
      group.state.activePrompt = group.prompts[0] || '';
      group.state.prompts = group.prompts;
      group.state.joinedPrompt = group.prompts.join(', ');
    }
    return result;
  } catch (error) {
    if (error === canceled) return [];
    throw error;
  } finally {
    await closeBloodLane(action, lane);
  }
}

// Serialize admissions on one private lane. Do not retain a library after
// its admission, publish partial groups or mix pages across simultaneous requests.
export function expandPrompterWildcardGroups<T extends QueueGroup>(
  groups: T[], library: unknown, stopped: () => boolean = () => false,
): Promise<T[]> {
  const task = pending.then(() => expand(groups, library, stopped));
  pending = task.then(() => {}, () => {});
  return task;
}
