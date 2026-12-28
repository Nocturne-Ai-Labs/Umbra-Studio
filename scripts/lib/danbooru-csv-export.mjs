import { classifyDanbooruTag } from '../../shared/danbooru/tagClassifiers.ts';
import { getLocalizedTag } from './danbooru-localization.mjs';
import { collectionSync } from './danbooru-native.mjs';
import { writeCollectionCheckpoint } from './danbooru-checkpoint-file.mjs';
import { collectionOrder } from './danbooru-collection-progress.mjs';

export function sortRowsByCopyright(rows) {
  if (rows.length < 2) return [...rows];
  return Array.from(collectionOrder(rows), index => rows[index]);
}

export async function rankCatalog(rows, mode, minimum, limit) {
  return Array.from(collectionOrder(rows, mode, minimum, limit), index => rows[index]);
}

export function rankSeriesTags(records, minimum, limit) {
  return collectionOrder(records, 'series', minimum, limit, true);
}

const text = value => String(value ?? '');
function materialize(row, mode, localized) {
  const options = row.options || {};
  const characters = mode === 'characters';
  const attrs = (row.attributes || []).map(([tag]) => String(tag || ''));
  const name = String((characters ? row.character : row.tag) || '');
  const lookup = tag => getLocalizedTag(options.localizationMap, tag).aliases;
  const aliases = localized ? lookup(characters ? row.localizationTag || name : name) : [];
  return { name, category: text(row.category), color: text(row.color), posts: text(row.postCount),
    classifiers: characters ? [] : row.classifiers || classifyDanbooruTag(row.tag, row.category),
    character: row.category === 4, series: row.category === 3, attributes: attrs, collected: !!row.attributesCollected,
    samples: text(row.sampleCount), status: text(row.attributeStatus), profile: text(row.profileStatus),
    eligible: text(row.eligibleSampleCount), outfit: text(row.outfitSampleCount), copyright: text(row.copyright),
    spaces: !!options.removeUnderscores, aliases, others: localized && characters ? attrs.flatMap(lookup) : [] };
}

// Only a page of materialized CSV cells crosses IPC. No options objects,
// cache handles, paths or complete localization maps enter the worker.
function* pages(rows, fallback, characters, chunkSize, rankTags = false) {
  const options = rows[0]?.options || fallback;
  const mode = characters ? 'characters' : options.mode === 'combined' ? 'combined' : 'tags';
  const localized = options.outputLanguage !== 'canonical';
  const indices = rows.length > 1 && (mode !== 'tags' || rankTags)
    ? collectionOrder(rows, mode === 'tags' ? 'tags' : 'copyright') : null;
  const length = rows.length;
  for (let start = 0; start < length || !start; start += chunkSize) {
    const end = Math.min(start + chunkSize, length);
    const cells = [];
    for (let i = start; i < end; i++) {
      cells.push(materialize(rows[indices ? indices[i] : i], mode, localized));
    }
    yield { action: 'csv', mode, localized, header: !start, cells, count: start };
  }
}

function executeSync(iterator) {
  return Array.from(iterator, page => collectionSync(page)).join('');
}

export const toCsv = (rows, fallback = {}) => executeSync(pages(rows, fallback, true, 2048));
export const tagRowsToCsv = (rows, fallback = {}) => executeSync(pages(rows, fallback, false, 2048));

// Keep intermediate tag checkpoints in discovery order. Only the final
// tag publication requests ranked pages.
export function saveCollectionCsv(destination, rows, options, { characters = false, ranked = false, chunkSize = 2048 } = {}) {
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1) throw new RangeError('Invalid CSV batch size.');
  return writeCollectionCheckpoint(destination, rows.length, pages(rows, options, characters, chunkSize, ranked));
}
