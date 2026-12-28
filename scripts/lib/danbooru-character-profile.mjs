import { collectionSync, collectionBatch, collation, chunks } from './danbooru-native.mjs';
import { profileFlags, qualifiedCharacter } from './danbooru-collection-progress.mjs';
import { classifyDanbooruTag } from '../../shared/danbooru/tagClassifiers.ts';

export const CHARACTER_PROFILE_POLICY = Object.freeze({
  version: 13, clothingLimit: 3, accessoryLimit: 1, identityLimit: 5,
  fallbackOutfitFrequency: 0.7,
  outfitFrequency: 0.9, minimumSamples: 3, identityFrequency: 0.35,
});

// Keep Unicode tokenization, taxonomy and collation identical to the other
// Danbooru tools. Only unique tags are classified, once per sample.
function profileInput(character, posts, options) {
  const words = new Set();
  const raw = posts.map(post => {
    const tags = [...new Set(String(post?.tag_string_general || '').trim().split(/\s+/).filter(Boolean))];
    const copyrights = String(post?.tag_string_copyright || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    for (const value of tags) words.add(value);
    for (const value of copyrights) words.add(value);
    return { id: post.id == null ? '' : 'id:' + String(post.id), tags, copyrights };
  });
  const blocked = [], patterns = [], accessories = [], hair = [], clothing = [];
  // Set iteration visits added base tokens after every original token.
  // Only originals are candidates for eye patterns and accessories.
  let remaining = words.size;
  for (const tag of words) {
    const classes = classifyDanbooruTag(tag);
    const garment = classes.includes('clothing');
    if (remaining-- > 0) {
      const flags = profileFlags(tag, garment, classes.includes('accessory'));
      if (flags & 1) patterns.push(tag);
      if (flags & 2) accessories.push(tag);
      for (let i = tag.indexOf('_'); i >= 0; i = tag.indexOf('_', i + 1)) words.add(tag.slice(i + 1));
    }
    if (classes.includes('clothing_interaction')) blocked.push(tag);
    if (classes.includes('hair')) hair.push(tag);
    if (garment) clothing.push(tag);
  }
  const { minFrequency = 0, maxAttributes = 24, appendCopyright, characterSource, seriesTag } = options;
  return { character, posts: raw, order: [...collation(words).keys()], accessories, blocked, patterns, hair, clothing,
    minFrequency, maxAttributes, appendCopyright: !!appendCopyright,
    copyright: characterSource === 'series' && seriesTag ? seriesTag : '', qualified: qualifiedCharacter(character) };
}

const hits = values => values.map(({ name, count }) => [name, count || undefined]);
const profile = row => ({ attributes: hits(row.attributes), profileStatus: row.profileStatus,
  eligibleSampleCount: row.eligible.length, outfitSampleCount: row.outfitSampleCount });
export function getCharacterProfile(character, posts, options) {
  const profiles = [profileInput(character, posts, options)];
  return profile(collectionSync({ action: 'profile', profiles })[0]);
}

export async function profileBatches(samples) {
  const results = [];
  for (const chunk of chunks(samples, 8)) {
    const profiles = chunk.map(({ character, posts, options }) => profileInput(character, posts, options));
    const batch = await collectionBatch({ action: 'profile', profiles });
    for (const row of batch) results.push({ character: row.character, copyright: row.copyright, profile: profile(row) });
  }
  return results;
}

// Corpus/cache hits frequently return several characters in the same turn.
// Coalesce concurrent samples while retaining incremental checkpoints and
// allowing the last partial page to drain even at concurrency one.
export function createProfileQueue() {
  let pending = [];
  async function flush() {
    const batch = pending;
    pending = [];
    try {
      const results = await profileBatches(batch);
      for (const [index, entry] of batch.entries()) entry.resolve(results[index]);
    } catch (error) {
      for (const entry of batch) entry.reject(error);
    }
  }
  return (character, posts, options) => new Promise((resolve, reject) => {
    pending.push({ character, posts, options, resolve, reject });
    if (pending.length === 1) setImmediate(flush);
  });
}
