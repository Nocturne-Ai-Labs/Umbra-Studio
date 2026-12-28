import { runBlood } from './BloodSession';
import { miniMaxH3DirectorMode, normalizeMiniMaxH3Director } from './VideoTimeline';

type DirectorPlan = {
  issue: string;
  media: { index: number; slot: number; dual: boolean; audioSlot: number }[];
  notes: number[];
  continuity: boolean;
  refmods: boolean;
};

// Persisted editor values and the serializer's property order are shared
// contracts. Validate and assign all media lanes in the same native pass.
export async function planH3Director(raw: unknown, mode: string, frameGuideMode: string) {
  const controls = normalizeMiniMaxH3Director(raw);
  const directorMode = miniMaxH3DirectorMode(mode, frameGuideMode, controls);
  const { continuity, promptBuilder: builder } = controls;
  const source = continuity.sourceKind === 'video' ? continuity.sourceVideoId : continuity.sourceId;
  const plan = await runBlood<DirectorPlan>('video-workflow', { action: 'director', director: {
    enabled: controls.enabled, mode: directorMode, middle: mode === 'image_to_video' && frameGuideMode === 'first_middle_last',
    session: continuity.session, capture: continuity.capture, source, hasSource: !!(continuity.sourceId || continuity.sourceVideoId),
    references: continuity.useReferences,
    items: controls.items.map(item => ({
      kind: item.kind, stream: item.mediaMode, enabled: item.enabled, note: !!item.note.trim(),
      selected: !!(item.sourcePath || item.sourceName), staged: !!item.sourceName, trimmed: item.trimEnd !== null,
      duration: item.trimEnd === null ? 0 : Math.min(16, item.trimEnd - item.trimStart),
    })),
    refs: controls.refMods.map(ref => ({
      slot: Number.isSafeInteger(ref.slot) && ref.slot > 0 ? ref.slot : 0,
      enabled: ref.enabled, named: !!ref.name, positive: ref.strength > 0, valid: ref.strength >= 0 && ref.strength <= 1,
    })),
  } });
  if (plan.issue) throw new Error(plan.issue);
  const items = plan.media.map(({ index, slot, dual, audioSlot }, order) => {
    const item = controls.items[index];
    return {
      id: item.id, type: item.kind, value: item.sourceName, order, slot, ...(dual ? { audioSlot } : {}),
      enabled: true, media_mode: item.mediaMode, trim_start: item.trimStart,
      ...(item.trimEnd === null ? {} : { trim_end: item.trimEnd }),
    };
  });
  const notes = plan.notes.map(index => controls.items[index]);
  const promptBlocks = builder.structured || !items.length ? [] : notes.map((item, order) =>
    ({ id: 'attached-' + item.id, text: item.note.trim(), enabled: true, start: 0, order }));
  const timeline = JSON.stringify({
    version: 1, items, prompt_blocks: promptBlocks, refmods: plan.refmods ? controls.refMods : [],
    resolution: { input_scaling: controls.inputScaling },
    ...(plan.continuity ? { continuity: {
      version: 3, source_kind: continuity.sourceKind, source_id: continuity.sourceId, source_video_id: continuity.sourceVideoId,
      capture: continuity.capture, session: continuity.session, overlap_frames: continuity.overlapFrames,
      idea: continuity.idea, use_references: continuity.useReferences,
    } } : {}),
  });
  if (!builder.structured) return { directorMode, timeline, builderState: '' };
  const directions = notes.map((item, index) => item.kind + ' ' + (index + 1) + ': ' + item.note.trim()).join('\n');
  const description = [builder.description.trim(), directions].filter(Boolean).join('\n\n');
  const builderState = JSON.stringify({
    version: 2, mode: directorMode, prompt_mode: 'structured', imd: description, soundscape: builder.soundscape, music: builder.music,
    ref: {
      subject_definitions: builder.subjects, summary: builder.summary, retention_analysis: builder.retention,
      detailed_description: description, soundscape: builder.soundscape, music: builder.music,
    },
  });
  return { directorMode, timeline, builderState };
}
