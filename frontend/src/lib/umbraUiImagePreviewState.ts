interface PreviewIdentity {
  requestId: string;
  promptIndex: number;
  promptId: string;
}

interface PreviewPrompt extends PreviewIdentity {
  status: string;
  updatedAt: number;
}

interface PreviewSnapshot {
  activeRequestId: string;
  activePromptIndex: number;
  requests: { requestId: string; origin: string; prompts: PreviewPrompt[] }[];
}

export function currentImagePreviewPrompt(snapshot: PreviewSnapshot | null, kinds: ReadonlyMap<string, string>) {
  let running: PreviewPrompt | undefined;
  let pending: PreviewPrompt | undefined;
  let completed: PreviewPrompt | undefined;
  for (const request of snapshot?.requests ?? []) {
    if (request.origin !== 'umbra_ui' || kinds.get(request.requestId) !== 'image') continue;
    for (const prompt of request.prompts) {
      if (prompt.status === 'running' || prompt.status === 'submitting') {
        if (prompt.requestId === snapshot?.activeRequestId && prompt.promptIndex === snapshot.activePromptIndex) return prompt;
        running ??= prompt;
      } else if (prompt.status === 'pending') {
        pending ??= prompt;
      } else if (prompt.status === 'completed' && (!completed || prompt.updatedAt >= completed.updatedAt)) {
        completed = prompt;
      }
    }
  }
  return running ?? pending ?? completed ?? null;
}

function samePreviewPrompt(a: PreviewIdentity, b: PreviewIdentity): boolean {
  return a.requestId === b.requestId && a.promptIndex === b.promptIndex
    && (!a.promptId || !b.promptId || a.promptId === b.promptId);
}

interface SavedImagePreview extends PreviewIdentity {
  imageUrl: string;
  privacyClass: string;
}

export function rememberSavedImage<T extends SavedImagePreview>(recent: T[], saved: T): T[] {
  // Keep only lightweight output records so late save events cannot evict the displayed result.
  return [saved, ...recent.filter((image) => !samePreviewPrompt(image, saved))].slice(0, 16);
}

export function selectUmbraUiImagePreviewState<T extends SavedImagePreview>(
  target: PreviewPrompt | null,
  preview: (PreviewIdentity & { imageDataUrl: string; privacyClass: string }) | null,
  recent: T[],
) {
  const awaitingSubmission = target?.status === 'pending' || (target?.status === 'submitting' && !target.promptId);
  const saved = awaitingSubmission ? null
    : (target ? recent.find((image) => samePreviewPrompt(image, target)) : recent[0]) ?? null;
  const running = target?.status === 'running' || target?.status === 'submitting';
  const live = !awaitingSubmission && !saved && running && preview && samePreviewPrompt(preview, target) ? preview : null;
  return {
    showingLivePreview: !!live?.imageDataUrl,
    imagePreviewUrl: saved?.imageUrl || live?.imageDataUrl || '',
    imagePreviewIsNsfw: (saved ?? live)?.privacyClass === 'nsfw',
    saved,
  };
}
