import type { GalleryDb } from '../../gallery/GalleryDb';
import { galleryStrings } from './GalleryHandlers';
import { generationRules } from './GenerationRules';

export type TagEdit = 'add' | 'remove' | 'set';
export type TagTarget = [uid: string, path: string | null];
type TagDb = Pick<GalleryDb, 'resolveUidsForPaths' | 'resolveTagTargets' | 'applyTagEdit'>;
const actions = ['add-tags', 'remove-tags', 'set-tags'] as const;
const modes = { add: 0, remove: 1, set: 2 };
const errors = [
  'Invalid tag edit', 'Expected a tags array of strings.', 'Access denied', 'Missing uids or paths',
  'Missing tags', 'Tags cannot contain only blank values. Use an empty array to clear tags.',
];
const yieldTurn = () => new Promise<void>(resolve => setImmediate(resolve));

// ECMAScript Unicode case conversion and UTF-16 length are part of the
// existing tag format. The same normalizer is used for legacy DB rows.
let tagLength: number | undefined;
export function normalizeTag(value: string) {
  return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, tagLength ??= generationRules().galleryTagLimit(0));
}

export function normalizeTagList(values: string[]) {
  const tags = new Set<string>();
  const limit = generationRules().galleryTagLimit(1);
  for (const value of values || []) {
    const tag = normalizeTag(value);
    if (tag) tags.add(tag);
    if (tags.size >= limit) break;
  }
  return [...tags];
}

type TagResult =
  | { error: string; status: number; updated?: never; tagsByUid?: never }
  | { error?: never; status?: never; success: true; updated: number; tagsByUid: Record<string, string[]> };

export async function editStudioTags(kind: TagEdit, body: Record<string, unknown> | null, db: TagDb,
  normalizePath: (value: string) => string, allowed?: (paths: string[]) => Promise<boolean>): Promise<TagResult> {
  const api = generationRules();
  const mode = modes[kind];
  const values = body?.tags;
  const tags = new Set<string>();
  const invalid = () => ({ error: errors[api.galleryTagEdit(mode, 0, 0, 0, 0, 0)], status: 400 });
  if (!Array.isArray(values)) return invalid();
  for (let i = 0; i < values.length; ++i) {
    if (i && i % 1024 === 0) await yieldTurn();
    if (typeof values[i] !== 'string') return invalid();
    const tag = normalizeTag(values[i]);
    if (tag) tags.add(tag);
  }
  const direct = await galleryStrings(body?.uids, 4);
  const paths = await galleryStrings(body?.paths, 4, normalizePath);
  const ids = paths.length ? [...new Set([...direct, ...await db.resolveUidsForPaths(paths)])] : direct;
  const checked = allowed ? await db.resolveTagTargets(ids) : undefined;
  const permitted = !allowed || await allowed([...paths, ...checked!.flatMap(([, path]) => path === null ? [] : [path])]);
  const action = api.galleryTagEdit(mode, 1, +permitted, ids.length, values.length, tags.size);
  if (action < 6) return { error: errors[action], status: action === 2 ? 403 : 400 };
  const rows = await db.applyTagEdit(actions[action - 6], ids, [...tags], checked);
  const tagsByUid: Record<string, string[]> = Object.create(null);
  let index = 0;
  for (const [uid, names] of rows) {
    if (++index % 512 === 0) await yieldTurn();
    const key = String(uid || '').trim();
    if (key) tagsByUid[key] = [...new Set(names.map(normalizeTag).filter(Boolean))];
  }
  return { success: true, updated: Object.keys(tagsByUid).length, tagsByUid };
}
