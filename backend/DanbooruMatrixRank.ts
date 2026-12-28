import { setTimeout as delay } from 'node:timers/promises';
import { corpusCatalog, corpusLocaleOrder } from './DanbooruRelatedQuery';
import { runBlood } from './native/BloodSession';
import { generationRules } from './native/GenerationRules';

export type CorpusBatchInput = { posts: readonly object[] } | { window: object; payloads: string[] };
type Prepared = { id: string; complete: boolean; sampledPosts: number; lastPostId: number | null };
type Frame = Prepared | { id: string; locale: string[] };

// The native pipe owns all records, counts, rank decisions and classifiers.
// Only a single equal-support ICU page is live in the host at a time.
export async function prepareCorpusBatch(
  request: { directory: string; expected: string; revision: string } & CorpusBatchInput,
  lane: { sourceRoot: string; lane: string },
  canceled: () => boolean,
): Promise<Prepared | undefined> {
  const exchange = (input: object) => runBlood<Frame>('corpus-ingest', input, { ...lane, keepAlive: true });
  let frame = await exchange({ ...request, catalog: corpusCatalog() });
  let turn = performance.now();
  for (;;) {
    if (canceled()) return;
    if (frame.id !== request.revision) throw new Error('Stale tag matrix response.');
    if (!('locale' in frame)) return frame;
    const order = corpusLocaleOrder(frame.locale);
    if (generationRules().corpusMatrixWork(0, performance.now() - turn)) {
      await delay(0);
      if (canceled()) return;
      turn = performance.now();
    }
    frame = await exchange({ order });
  }
}
