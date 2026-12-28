import { collectionBatch } from './danbooru-native.mjs';

function request(posts, character) {
  return { action: 'single', character, posts: posts.map(post => ({
    general: post.rating === 'g', characters: String(post.tag_string_character || '').split(/\s+/).filter(Boolean),
    tags: String(post.tag_string_general || '').split(/\s+/),
  })) };
}

export async function singleCharacterSamples(posts, character) {
  return (await collectionBatch(request(posts, character))).map(i => posts[i]);
}
