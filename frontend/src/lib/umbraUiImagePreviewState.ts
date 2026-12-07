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

export function imagePreviewQueueState(
  snapshot: PreviewSnapshot | null, kinds: ReadonlyMap<string, string>, previousCompleted: PreviewPrompt | null,
) {
  let running: PreviewPrompt | undefined;
  let pending: PreviewPrompt | undefined;
  let completed = previousCompleted;
  for (const request of snapshot?.requests ?? []) {
    if (request.origin !== 'umbra_ui' || kinds.get(request.requestId) !== 'image') continue;
    for (const prompt of request.prompts) {
      if (prompt.status === 'running' || prompt.status === 'submitting') {
        if (prompt.requestId === snapshot?.activeRequestId && prompt.promptIndex === snapshot.activePromptIndex) running = prompt;
        else running ??= prompt;
      } else if (prompt.status === 'pending') {
        pending ??= prompt;
      } else if (prompt.status === 'completed' && (!completed || prompt.updatedAt > completed.updatedAt
        || (prompt.requestId === completed.requestId && prompt.updatedAt === completed.updatedAt && prompt.promptIndex > completed.promptIndex))) {
        completed = prompt;
      }
    }
  }
  // Queue history can be pruned or cleared while the last output is still on screen.
  return { target: running ?? pending ?? completed, completed };
}

function samePreviewPrompt(a: PreviewIdentity, b: PreviewIdentity): boolean {
  return a.requestId === b.requestId && a.promptIndex === b.promptIndex
    && (!a.promptId || !b.promptId || a.promptId === b.promptId);
}

export function recordImagePreviewCompletion(
  queue: ReturnType<typeof imagePreviewQueueState>, saved: PreviewIdentity,
): typeof queue {
  const target = queue.target;
  if (!target || !target.promptId || (target.status !== 'running' && target.status !== 'submitting')
    || !samePreviewPrompt(target, saved)) return queue;
  // The saved file can arrive before the terminal snapshot, including immediately before Clear Queue.
  return { target, completed: { ...target, promptId: saved.promptId || target.promptId, status: 'completed' } };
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
  const saved = target && !awaitingSubmission
    ? recent.find((image) => samePreviewPrompt(image, target)) ?? null : null;
  const running = target?.status === 'running' || target?.status === 'submitting';
  const live = !awaitingSubmission && !saved && running && preview && samePreviewPrompt(preview, target) ? preview : null;
  return {
    showingLivePreview: !!live?.imageDataUrl,
    imagePreviewUrl: saved?.imageUrl || live?.imageDataUrl || '',
    imagePreviewIsNsfw: (saved ?? live)?.privacyClass === 'nsfw',
    saved,
  };
}
