import { readdir } from 'node:fs/promises';
import { runBloodInventory } from './BloodSession';
import { stableGallerySort } from './GalleryPlan';

type Selection = { images: string[]; collisions: string[]; sidecars: string[]; conflict: string; missing: string };
const compareNames = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// Keep the host's directory order for the first conflicting sibling. Only
// caption jobs impose numeric ordering. File bytes never cross this boundary.
export async function datasetSelection(directory: string, action: 'recover' | 'caption' | 'delete', selected: string[] = []) {
  const files = await readdir(directory);
  const folds: { text: string; lower: string }[] = [];
  const selection = selected.slice();
  for (let i = 0; i < files.length; ++i) {
    if (i && i % 4096 === 0) await new Promise<void>(resolve => setImmediate(resolve));
    const file = files[i];
    if (file.includes('Σ')) {
      const text = file.slice(0, file.lastIndexOf('.'));
      folds.push({ text, lower: text.toLowerCase() });
    }
  }
  const { images, collisions, sidecars, conflict, missing } = await runBloodInventory<Selection>('dataset-selection',
    { action, files, selected: selection, directory, folds }, { timeoutMs: 120_000 });
  const siblings = new Map<string, string>();
  for (let i = 0; i < collisions.length; i += 2) {
    if (i && i % 8192 === 0) await new Promise<void>(resolve => setImmediate(resolve));
    siblings.set(collisions[i], collisions[i + 1]);
  }
  const ordered = action === 'caption' ? await stableGallerySort(images, compareNames.compare) : images;
  return { images: ordered, siblings, sidecars, conflict, missing };
}
