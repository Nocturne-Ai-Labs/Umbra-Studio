import { basename } from 'node:path';
import { runBlood } from './BloodSession';

type Row = Record<string, unknown>;
const row = (value: unknown): Row => value && typeof value === 'object' ? value as Row : {};

// Transport UTF-16 units separately. This preserves isolated surrogates in
// imported prompts and when the gallery's 48-unit cutoff splits a pair.
const wire = (value: unknown) => String(value || '').replace(/[\ud800-\udfff]/g,
  unit => String.fromCodePoint(0xf0000 + unit.charCodeAt(0) - 0xd800));
const read = (value: string) => value.replace(/[\u{f0000}-\u{f07ff}]/gu,
  unit => String.fromCharCode(unit.codePointAt(0)! - 0xf0000 + 0xd800));
const optional = (value: unknown) => value ? wire(value) : undefined;

type Segment = {
  order: number; slotId: string; slotLabel: string; slotType: string; variantId: string; variantName: string; text: string;
  moss?: { enabled: boolean; purpose: string; label: string; text: string };
  preserveRepeatedTerms?: true;
};

export async function buildPowerPrompterMetadataSegments(
  promptEntry: unknown, editorSnapshot: unknown, fallbackPrompt: string,
): Promise<Row[]> {
  const entry = row(promptEntry);
  const original = Array.isArray(entry.originalPromptSegments) && entry.originalPromptSegments.length > 0;
  const tokens = original ? entry.originalPromptSegments as unknown[] : Array.isArray(entry.tokens) ? entry.tokens : [];
  const cards = row(row(editorSnapshot).document).cards;
  // Send only the fields used for segment reconstruction. The workflow,
  // full editor document and generation parameters stay on the host.
  const segments = await runBlood<Segment[]>('output-metadata', {
    action: 'segments', original, fallback: wire(fallbackPrompt || entry.prompt),
    cards: tokens.length && Array.isArray(cards) ? cards.filter(item => item && typeof item === 'object').map(card => ({
      id: wire(card.id), slotId: wire(card.slotId), label: wire(card.label), kind: wire(card.type),
      variantName: wire(card.variantName), text: original ? '' : wire(card.text),
    })) : [],
    tokens: Array.from(tokens, value => {
      const token = row(value);
      const moss = token.moss && typeof token.moss === 'object' ? row(token.moss) : undefined;
      return {
        variantId: wire(token.variantId), slotId: optional(token.slotId), slotLabel: optional(token.slotLabel),
        slotType: optional(token.slotType), variantName: optional(token.variantName),
        text: original ? wire(String(token.text ?? '')) : optional(token.text),
        repeated: token.preserveRepeatedTerms === true,
        moss: moss && {
          enabled: moss.enabled === true, purpose: typeof moss.purpose === 'string' ? wire(moss.purpose) : '',
          label: wire(moss.label), text: wire(moss.text),
        },
      };
    }),
  }, { lane: 'segments' });
  return segments.map(segment => ({
    order: segment.order, slotId: read(segment.slotId), slotLabel: read(segment.slotLabel), slotType: read(segment.slotType),
    variantId: read(segment.variantId), variantName: read(segment.variantName), text: read(segment.text),
    ...(segment.moss ? { moss: { ...segment.moss, label: read(segment.moss.label), text: read(segment.moss.text) } } : {}),
    ...(segment.preserveRepeatedTerms ? { preserveRepeatedTerms: true } : {}),
  }));
}

type Publication = {
  paths: string[]; publish: boolean; imageInpaint: boolean; lastFrame: boolean; tag: string;
  fields: string[]; includePrompt: boolean;
};

export async function planOutputPublication(
  outputs: Row[], generation: unknown, metadata: Row | null | undefined, root: string, setId: number, sourceFile: string,
) {
  const controls = row(generation);
  const video = row(controls.video);
  const route = await runBlood<Publication>('output-metadata', {
    action: 'route', root: wire(root), owner: typeof controls.outputOwner === 'string' ? wire(controls.outputOwner) : '',
    media: typeof controls.mediaType === 'string' ? wire(controls.mediaType) : '',
    folder: !!controls.outputFolder, official: !!controls.officialWorkflow,
    saveLastFrame: row(metadata?.umbra_official_workflow).saveLastFrame === true,
    family: typeof video.family === 'string' ? wire(video.family) : '',
    imageInpaint: !!row(row(video.minimaxH3).director).imageInpaint,
    setId: String(setId),
    fields: Object.keys(metadata ?? {}).filter(key => metadata?.[key] !== undefined).map(wire),
    files: outputs.map(item => ({
      direct: wire(item.fullpath || item.fullPath || item.path),
      leaf: wire(basename(String(item.filename || item.name || '').trim())),
      subfolder: wire(item.subfolder), kind: wire(item.type),
    })),
  });
  if (route.paths.length !== outputs.length) throw new Error('Incomplete saved output paths.');
  return {
    sources: outputs.map((raw, index) => ({ raw, fullpath: read(route.paths[index]) })),
    publish: route.publish, imageInpaint: route.imageInpaint, lastFrame: route.lastFrame,
    tag: read(route.tag), includePrompt: route.includePrompt,
    labels: { promptSetId: setId, setId, sourceFile, source_file: sourceFile },
    shared: Object.fromEntries(route.fields.map(key => [key, metadata?.[key]])),
  };
}

type TagBatch = { tags: string[]; indices: number[]; common: boolean };
type TagPlan = { eventSetTag: string; folders: number[][]; paths: number[]; batches: TagBatch[] };
type FileFacts = { path: string; folderPath: string };
type TagSource = { setId?: number; tags: string[] };

function tagSource(input: Row, fallback?: number): TagSource {
  const raw = input.promptSetId ?? input.setId ?? fallback;
  const set = Number(raw);
  const tags = Array.isArray(input.tags) ? Array.from(input.tags, value => {
    const text = String(value || '');
    // JavaScript supplies contextual Unicode lowercasing, e.g. final sigma.
    return wire(/[^\x00-\x7f]/.test(text) ? text.toLowerCase() : text);
  }) : [];
  return { setId: raw == null ? undefined : Number.isFinite(set) ? set : 1, tags };
}

export function captureOutputTagEvent(data: Row, pendingSets?: number[]) {
  const index = Number(data.promptIndex);
  const promptIndex = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0;
  return tagSource(data, pendingSets?.[promptIndex] ?? 1);
}

export async function planOutputTags<T extends FileFacts>(
  event: TagSource, resolved: { file: T; item: Row }[], ceiling: number,
) {
  const result = await runBlood<TagPlan>('output-metadata', {
    action: 'tags', ...event, ceiling,
    files: resolved.map(({ file, item }) => ({
      path: wire(file.path), folder: wire(file.folderPath), ...tagSource(item),
    })),
  });
  const common = result.paths.map(i => resolved[i].file.path);
  return {
    eventSetTag: result.eventSetTag,
    folders: result.folders.map(indices => ({
      folder: resolved[indices[0]].file.folderPath, files: indices.map(i => resolved[i].file),
    })),
    batches: result.batches.map(batch => ({
      tags: batch.tags.map(read), paths: batch.common ? common : batch.indices.map(i => resolved[i].file.path),
    })),
  };
}
