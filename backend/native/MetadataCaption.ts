import { extname, join } from 'node:path';
import type { CaptionOptions } from './CaptionRules';
import type { createCaptionRuntime, NaturalCaptionRunOptions } from './CaptionRuntime';
import { datasetImageExtension } from './DatasetCatalog';
import { generationRules } from './GenerationRules';
import { runtimeSegment } from './RuntimePaths';

// Synchronous calls only. Reacquire views after every await or allocation.
// One fixed window covers both packed selection names and result flags.
const capacity = 32768;
let pointer: number | undefined;
function frame() {
  const api = generationRules();
  pointer ??= api.blood_alloc(capacity * 2, 16);
  return new Uint16Array(api.memory.buffer, pointer, capacity);
}

export function captionModelKind(model: string) {
  // Even the longest supported repository name fits in 64 ASCII units.
  if (model.length > 64) return 0;
  const words = frame();
  for (let i = 0; i < model.length; i++) words[i] = model.charCodeAt(i);
  return generationRules().metadataCaptionModel(words.byteOffset, model.length);
}

export const taggerModelAllowed = (model: string) => captionModelKind(model) === 1;

export function captionTaggerSettings(options: CaptionOptions) {
  const { modelRepo, generalThreshold, characterThreshold, ratingThreshold, generalMcutEnabled,
    characterMcutEnabled, maxTags } = options;
  return { modelRepo, generalThreshold, characterThreshold, ratingThreshold, generalMcutEnabled,
    characterMcutEnabled, maxTags };
}

type Selection = { requested: string[] } | { error: string };
export function captionSelection(options: CaptionOptions, input: unknown): Selection {
  const { metadataCaptionBatch } = generationRules();
  const flags = captionModelKind(options.modelRepo) | (captionModelKind(options.naturalModelRepo) << 2)
    | (+(input !== undefined && !Array.isArray(input)) << 4) | (+(process.platform === 'win32') << 5);
  const invalid = { error: 'Invalid image selection' };
  switch (metadataCaptionBatch(0, flags, 0, 0)) {
    case 1: return { error: 'Unsupported Data Forge caption model' };
    case 2: return invalid;
  }
  const requested: unknown[] = Array.isArray(input) ? input : [];
  let page = frame(), used = 0;
  const flush = () => !used || !metadataCaptionBatch(0, flags, page.byteOffset, used);
  for (const entry of requested) {
    if (typeof entry !== 'string') return invalid;
    if (used + entry.length + 1 > capacity) {
      if (!flush()) return invalid;
      used = 0;
      // Preserve the old response for a single name larger than a frame.
      // This path streams the same segment through the runtime path validator.
      if (entry.length >= capacity) {
        if (runtimeSegment(entry) !== entry || !datasetImageExtension(extname(entry))) return invalid;
        page = frame();
        continue;
      }
    }
    page[used++] = entry.length;
    for (let i = 0; i < entry.length; i++) page[used++] = entry.charCodeAt(i);
  }
  return flush() ? { requested: requested as string[] } : invalid;
}

export function captionSelectionIssue(
  images: string[], siblings: Map<string, string>, missing: string,
  describe: (filename: string, sibling: string) => string,
) {
  const { metadataCaptionBatch } = generationRules();
  const flags = +!!missing | (+!!images.length << 1);
  const words = frame();
  for (let offset = 0;; offset += capacity) {
    const size = siblings.size ? Math.min(capacity, images.length - offset) : 0;
    for (let i = 0; i < size; i++) words[i] = +!!siblings.get(images[offset + i]);
    const code = metadataCaptionBatch(1, flags, words.byteOffset, size);
    if (code === 3) return { status: 400, error: 'A selected image no longer exists' };
    if (code === 4) return { status: 400, error: 'No images found to caption' };
    if (code >= 5) {
      const filename = images[offset + code - 5];
      return { status: 409, error: describe(filename, siblings.get(filename)!) };
    }
    if (!size || offset + size === images.length) return null;
  }
}

export function captionResultIssue(mode: 1 | 2, flags: number) {
  const words = frame();
  words[0] = flags;
  generationRules().metadataCaptionResult(mode, words.byteOffset, 1);
  return words[0] === 2;
}

type NaturalEntry = { caption?: string; error?: string };
function indexNatural(rows: any[], results: Map<string, NaturalEntry>) {
  if (!Array.isArray(rows)) throw new Error('Caption process returned no results');
  const { metadataCaptionResult } = generationRules();
  const words = frame();
  for (let offset = 0; offset < rows.length; offset += capacity) {
    const size = Math.min(capacity, rows.length - offset);
    const filenames = new Array<string>(size);
    for (let i = 0; i < size; i++) {
      const entry = rows[offset + i];
      const name = filenames[i] = String(entry?.filename || '').trim();
      words[i] = +!!entry?.success | (+!!name << 2);
    }
    metadataCaptionResult(3, words.byteOffset, size);
    for (let i = 0; i < size; i++) {
      const entry = rows[offset + i];
      if (words[i] === 1) results.set(filenames[i], { caption: String(entry.caption || '').trim() });
      if (words[i] === 2) results.set(filenames[i], { error: String(entry.error || 'Natural caption failed') });
    }
  }
}

type Runtime = ReturnType<typeof createCaptionRuntime>;
// The reservation's Blood mode is authoritative, including preserve-only
// work. Keep process execution, file names and progress callbacks on the host.
export async function collectCaptionResults(
  mode: number, options: CaptionOptions, directory: string, files: string[],
  onProgress: NaturalCaptionRunOptions['onProgress'],
  tag: Runtime['runTaggerBatch'], caption: Runtime['caption'],
) {
  const naturalCaptionResults = new Map<string, NaturalEntry>();
  let taggerResults: Awaited<ReturnType<typeof tag>> | null = null;
  let batchError = '';
  try {
    if (mode === 2) {
      taggerResults = await tag(files.map(name => join(directory, name)), {
        ...captionTaggerSettings(options), device: options.taggerDevice, onProgress,
      });
    } else if (mode === 3) {
      const run = await caption({
        imagePaths: files.map(name => join(directory, name)), modelRepo: options.naturalModelRepo,
        device: options.naturalDevice, onProgress, maxNewTokens: options.naturalMaxNewTokens,
      });
      // The runtime verifies arrays before returning a manifest.
      indexNatural(run.results || [], naturalCaptionResults);
    }
  } catch (error: any) { batchError = String(error.message || error); }
  return { taggerResults, naturalCaptionResults, batchError };
}
