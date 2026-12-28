import { generationRules } from './native/GenerationRules';

export function resolveUmbraUiInpaintBaseSeed(
  requestedSeed: unknown,
  seedIncrement: number,
  samples: number,
  randomSeed: () => number,
): number {
  const seed = requestedSeed === null || requestedSeed === undefined || requestedSeed === ''
    ? NaN
    : Number(requestedSeed);
  const rules = generationRules();
  const base = rules.inpaintSeed(seed, seedIncrement, samples);
  // Reserve the complete range even when a random draw is near MAX_SAFE_INTEGER.
  return base >= 0 ? base : rules.inpaintSeed(randomSeed(), seedIncrement, samples);
}
