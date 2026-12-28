import { useSyncExternalStore } from 'react';

type Draft = { caption: string; original: string; revision: string; saving: boolean; error: string };
export type SavedCaption = { caption: string; captionRevision: string };

// The panel and lightbox share only dirty drafts within this tab. Switching
// images, collapsing a pane or leaving Data Forge never publishes a draft.
const drafts = new Map<string, Draft>();
const listeners = new Set<() => void>();
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

function protectDrafts(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}

function change(key: string, value?: Draft) {
  const hadDrafts = drafts.size > 0;
  if (value && (value.saving || value.caption !== value.original)) drafts.set(key, value);
  else drafts.delete(key);
  if (!hadDrafts && drafts.size) window.addEventListener('beforeunload', protectDrafts);
  if (hadDrafts && !drafts.size) window.removeEventListener('beforeunload', protectDrafts);
  for (const notify of listeners) notify();
}

export function useCaptionDraft(
  key: string,
  savedCaption: string,
  revision: string,
  persist?: (caption: string, revision: string) => Promise<SavedCaption>,
) {
  const draft = useSyncExternalStore(subscribe, () => drafts.get(key));
  const conflict = !!draft && !draft.saving && draft.revision !== revision;
  return {
    caption: draft?.caption ?? savedCaption,
    isDirty: !!draft,
    isSaving: draft?.saving ?? false,
    conflict,
    error: draft?.error || (conflict ? 'The saved caption changed. Your draft has been kept.' : ''),
    discard() {
      if (!drafts.get(key)?.saving) change(key);
    },
    setCaption(caption: string) {
      const current = drafts.get(key);
      change(key, {
        caption,
        original: current?.original ?? savedCaption,
        revision: current?.revision ?? revision,
        saving: current?.saving ?? false,
        error: '',
      });
    },
    async save() {
      const current = drafts.get(key);
      if (!persist || !current || current.saving) return;
      change(key, { ...current, saving: true, error: '' });
      try {
        const saved = await persist(current.caption, current.revision);
        const edited = drafts.get(key);
        if (edited && edited.caption !== current.caption) {
          change(key, { ...edited, saving: false, original: saved.caption, revision: saved.captionRevision });
        } else change(key);
      } catch (error) {
        change(key, { ...(drafts.get(key) ?? current), saving: false,
          error: error instanceof Error ? error.message : 'Could not save the caption. Your draft is still here.' });
      }
    },
  };
}
