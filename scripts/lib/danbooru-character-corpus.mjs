import { resolve } from 'node:path';
import { collectionStorage, collectionStorageSync, createCollectionQueue } from './danbooru-native.mjs';

function search(character, postFilter, limit) {
  // Keep Unicode word boundaries and character classes identical to the CLI.
  // The core handles operators, rating aliases, negation, scores and SQL.
  const words = String(postFilter || '').replaceAll(',', ' ').split(/\s+/).filter(Boolean);
  return { character, limit, tokens: words.map(word => ({ word, literal: /^-?[\p{L}\p{N}_()\-]+$/u.test(word) })) };
}

// Existing single-query export for direct offline callers. The actual CLI
// uses the coalescing reader below, including for fully local collections.
export function readCharacterCorpus(databasePath, character, postFilter, limit) {
  const path = databasePath ? resolve(databasePath) : '';
  return collectionStorageSync({ action: 'corpus', path, searches: [search(character, postFilter, limit)] })[0];
}

export function createCharacterCorpusReader(databasePath) {
  const path = databasePath ? resolve(databasePath) : '';
  const query = createCollectionQueue(searches => collectionStorage({ action: 'corpus', path, searches }, 'corpus'), 8);
  return (character, postFilter, limit) => query(search(character, postFilter, limit));
}
