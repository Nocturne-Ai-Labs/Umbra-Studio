export const catalogSorts = ['posts-desc', 'posts-asc', 'name-asc', 'name-desc'] as const;
export type CatalogSort = typeof catalogSorts[number];
type CatalogEntry = { tag: string; sourceId: string; type: string };
const byBaseName = new Intl.Collator(undefined, { sensitivity: 'base' });
export function sameCatalogName(left: CatalogEntry, right: CatalogEntry) {
  return byBaseName.compare(left.tag, right.tag) === 0;
}
export function compareCatalogNames(left: CatalogEntry, right: CatalogEntry) {
  return byBaseName.compare(left.tag, right.tag) || left.tag.localeCompare(right.tag)
    || String(left.sourceId || '').localeCompare(String(right.sourceId || ''))
    || String(left.type || '').localeCompare(String(right.type || ''));
}
