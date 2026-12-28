import { runBlood } from './BloodSession';

type CollectionPlan = {
  mode: string;
  args: string[];
  defaultFile: string;
  corpusAt: number | null;
  ratePercent: number;
  animaArtistTokens: boolean;
  tagCategory: string;
};

// Convert JS request values before serialization, including the distinction
// between blank numeric fields and an explicit zero. The core chooses flags,
// defaults, bounds and the source. Paths remain with the HTTP handler.
function numeric(value: unknown) {
  if (value === '' || value == null) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function selector(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : Math.sign(n) * Number.MAX_SAFE_INTEGER || 0;
}

export function characterCollectionPlan(body: Record<string, unknown>, normalizeTag: (value: unknown) => string) {
  const frequency = numeric(body.minFrequency === '' ? 0 : body.minFrequency);
  return runBlood<CollectionPlan>('character-profiles', {
    action: 'command', options: {
      mode: String(body.mode || 'character-attributes'),
      language: String(body.outputLanguage || 'canonical').trim().toLowerCase(),
      category: String(body.tagCategory ?? '0'), source: String(body.characterSource || 'danbooru'),
      tag: normalizeTag(body.tag), series: normalizeTag(body.seriesTag),
      all: String(body.limit ?? '').trim().toLowerCase() === 'all', limit: selector(body.limit),
      useCorpus: body.preferCorpus !== false, append: body.appendCopyright !== false,
      resume: body.resumeExisting === true, spaces: body.removeUnderscores === true, artist: body.animaArtistTokens === true,
      sample: numeric(body.postSample), seriesSample: numeric(body.seriesPostSample),
      minTags: numeric(body.minTagPosts), minCharacters: numeric(body.minCharacterPosts),
      maxAttributes: numeric(body.maxAttributes), concurrency: numeric(body.concurrency),
      frequency, frequencyText: frequency === undefined ? undefined : String(frequency),
      filter: String(body.postFilter || '').trim(), rate: selector(body.ratePercent),
    },
  });
}
