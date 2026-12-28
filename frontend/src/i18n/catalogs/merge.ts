import { FEATURE_UI_TEXT } from '../featureUiCatalog';
import { RECENT_UI_TEXT, type RecentUiLanguage } from '../recentUiCatalog';

// Preserve the lookup order of maintained features, recent additions, then
// the base catalog. Production serializes each merged map as its own chunk.
export function mergeCatalog(language: RecentUiLanguage, base: ReadonlyMap<string, string>) {
  const merged = new Map(base);
  for (const layer of [RECENT_UI_TEXT[language], FEATURE_UI_TEXT[language]]) {
    for (const [key, value] of layer) if (value) merged.set(key, value);
  }
  return merged;
}
