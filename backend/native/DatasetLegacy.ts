import type { Dirent } from 'node:fs';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import type { BooruApiConfig } from '../booruApi';
import { CoreError } from './CoreError';
import { datasetText, datasetWindow } from './DatasetImportRules';
import { generationRules } from './GenerationRules';

const failures: Record<number, [string, number]> = {
  1: ['Dataset and image name required', 400],
  2: ['Invalid dataset name', 400],
  3: ['Invalid concept name', 400],
  4: ['Invalid dataset path', 400],
  5: ['Dataset/concept not found', 404],
  6: ['Invalid image filename', 400],
  7: ['Image not found', 404],
  8: ['Please reload this image before saving its caption.', 409],
  9: ['Invalid batch download request', 400],
  10: ['Dataset and images required', 400],
};

const phases = { caption: 0, folder: 1, filename: 2, revision: 3, selection: 4, format: 5, path: 6, failure: 7 } as const;
export function datasetGate(phase: keyof typeof phases, facts: unknown[], count = 0, field = '') {
  const api = generationRules();
  const text = datasetText(api, field.slice(0, 16));
  let flags = 0;
  for (let i = 0; i < facts.length; i++) if (facts[i]) flags |= 1 << i;
  const result = api.datasetLegacyGate(phases[phase], flags, count, text.byteOffset, text.length);
  if (result < 0) throw new CoreError(...failures[-result]);
  return result;
}

export function verifiedDatasetExtension(contentType: string) {
  const code = datasetGate('format', [], 0, contentType);
  const extension = ['', '.jpg', '.png', '.webp', '.gif', '.bmp', '.avif'][code];
  if (!extension) throw new Error('Unsupported dataset import image');
  return extension;
}

// The scratch page is shared only between synchronous pack/call/unpack
// operations. Never retain a view while awaiting I/O or yielding a turn.
let pointer: number | undefined;
function scratch(api: ReturnType<typeof generationRules>) {
  pointer ??= api.blood_alloc(2 * datasetWindow, 16);
  return new Uint16Array(api.memory.buffer, pointer, datasetWindow);
}

const accounts = [
  ['danbooru', 'username'], ['gelbooru', 'userId'], ['rule34', 'userId'], ['e621', 'username'],
] as const;
type Account = { username?: string; userId?: string; apiKey?: string };
type Site = typeof accounts[number][0];
type KeyMode = 'read' | 'merge' | 'delete';

function selectors(mode: KeyMode, current: BooruApiConfig, incoming: BooruApiConfig, remove?: string) {
  const api = generationRules();
  const page = scratch(api);
  for (const [i, [site, id]] of accounts.entries()) {
    const before: Account | undefined = current[site];
    const after: Account | undefined = incoming[site];
    page[i] = +!!before?.[id] | (+!!before?.apiKey << 1) | (+!!after << 2)
      | (+!!after?.[id] << 3) | (+!!after?.apiKey << 4) | (+(remove === site) << 7);
  }
  const before = current.civitai;
  const after = incoming.civitai;
  page[4] = (+!!before?.apiKey << 1) | (+!!after << 2) | (+!!after?.apiKey << 4)
    | (+!!before?.apiToken << 5) | (+!!after?.apiToken << 6) | (+(remove === 'civitai') << 7);
  if (!api.datasetLegacyKeys({ read: 0, merge: 1, delete: 2 }[mode], page.byteOffset, 5)) {
    throw new Error('Invalid dataset credential policy');
  }
  return page.slice(0, 5);
}

function selectedToken(choice: number, current: BooruApiConfig, incoming?: BooruApiConfig) {
  return String(['', current.civitai?.apiKey, current.civitai?.apiToken,
    incoming?.civitai?.apiKey, incoming?.civitai?.apiToken][choice]).trim();
}

export function maskedDatasetKeys(current: BooruApiConfig, mask: (token: string) => string) {
  const choices = selectors('read', current, {});
  const masked: Record<string, unknown> = {};
  for (const [i, [site, id]] of accounts.entries()) {
    const account: Account | undefined = current[site];
    if (choices[i]) masked[site] = { [id]: account?.[id], hasApiKey: !!(choices[i] & 2) };
  }
  if (choices[4]) {
    const token = selectedToken(choices[4], current);
    masked.civitai = { hasApiKey: Boolean(token), maskedKey: mask(token) };
  }
  return masked;
}

export function mergeDatasetKeys(current: BooruApiConfig, incoming: BooruApiConfig) {
  const choices = selectors('merge', current, incoming);
  const result: BooruApiConfig = { ...current };
  for (const [i, [site, id]] of accounts.entries()) {
    const choice = choices[i];
    if (!(choice & 16)) continue;
    const before: Account | undefined = current[site];
    const after: Account | undefined = incoming[site];
    const account: Account = {
      [id]: ['', before?.[id], after?.[id]][choice & 3],
      apiKey: ['', before?.apiKey, after?.apiKey][(choice >> 2) & 3],
    };
    (result as Partial<Record<Site, Account>>)[site] = account;
  }
  const apiToken = selectedToken(choices[4], current, incoming);
  if (apiToken) result.civitai = { apiToken };
  return result;
}

export function deleteDatasetKeys(current: BooruApiConfig, site: string) {
  const choices = selectors('delete', current, {}, site);
  const result = { ...current };
  for (const [i, [name]] of accounts.entries()) if (choices[i]) delete result[name];
  if (choices[4]) delete result.civitai;
  return result;
}

export type SelectedImage = { id: string; url: string; fullUrl?: string; tags?: string[] };
export function datasetSelection(images: SelectedImage[]) {
  const api = generationRules();
  const page = scratch(api);
  if (images.length * 130 > page.length) throw new Error('Invalid dataset selection');
  for (let i = 0; i < images.length; i++) {
    const row = images[i];
    const id = typeof row?.id === 'string' ? row.id : '';
    const tags = row?.tags;
    const valid = tags === undefined || (Array.isArray(tags) && tags.every(tag => typeof tag === 'string'));
    const start = i * 130;
    page[start] = Math.min(id.length, 129);
    page[start + 1] = +valid | (+!!tags?.length << 1) | (+!!row?.fullUrl << 2);
    for (let j = 0; j < Math.min(id.length, 128); j++) page[start + 2 + j] = id.charCodeAt(j);
  }
  const count = api.datasetLegacySelection(page.byteOffset, images.length * 130);
  if (count !== images.length) throw new Error('Invalid dataset selection');
  return page.slice(0, count);
}

export async function datasetTagCaption(tags: string[]) {
  const api = generationRules();
  let result = '';
  let index = 0;
  let offset = 0;
  for (let n = 0; index < tags.length; n++) {
    if (n && n % 8 === 0) await yieldTurn();
    const page = scratch(api);
    let used = 0;
    while (index < tags.length && used + 2 < page.length) {
      const tag = tags[index];
      const count = Math.min(tag.length - offset, page.length - used - 2);
      page[used++] = count;
      page[used++] = +(index > 0 && offset === 0);
      for (let j = 0; j < count; j++) page[used++] = tag.charCodeAt(offset + j);
      offset += count;
      if (offset === tag.length) { offset = 0; index++; }
    }
    const length = api.datasetLegacyTags(page.byteOffset, used);
    if (length < 0 || length > used) throw new Error('Invalid dataset caption');
    result += String.fromCharCode(...page.subarray(0, length));
  }
  return result;
}

export async function legacyCatalog(entries: Dirent[] | string[]) {
  const api = generationRules();
  const folders: string[] = [];
  let images = 0;
  for (let offset = 0; offset < entries.length; offset += 2048) {
    if (offset && offset % 32768 === 0) await yieldTurn();
    const page = scratch(api);
    const count = Math.min(2048, entries.length - offset);
    for (let i = 0; i < count; i++) {
      const item = entries[offset + i];
      const name = typeof item === 'string' ? item : item.name;
      page[i * 6] = typeof item === 'string' || item.isFile() ? 1 : item.isDirectory() ? 2 : 0;
      for (let j = 0; j < 5; j++) page[i * 6 + 1 + j] = name.charCodeAt(name.length - 5 + j);
    }
    const result = api.datasetLegacyCatalog(page.byteOffset, count * 6);
    images += result & 65535;
    for (let i = 0; i < result >>> 16; i++) folders.push((entries[offset + page[i]] as Dirent).name);
  }
  return { folders, images };
}
