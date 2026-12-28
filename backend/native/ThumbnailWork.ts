import { mediaFileRevision, type MediaFileRevisionStats } from '../mediaFileRevision';
import { createVariantEtag } from '../../shared/httpCache';
import { generationRules } from './GenerationRules';

export type ThumbnailOperation = { valid: boolean; deferred: boolean };
type Wake = (admitted: boolean) => void;

// Entries are object identities. A clear can immediately release a queued
// request without waking a later request for the same cache key.
export class ThumbnailSlots {
  private readonly visible = new Map<ThumbnailOperation, Wake>();
  private readonly deferred = new Map<ThumbnailOperation, Wake>();
  private active = 0;
  private burst = 0;

  constructor(private readonly slots: number) {}

  private pump() {
    const rules = generationRules();
    while (this.visible.size || this.deferred.size) {
      const decision = rules.thumbnailDispatch(this.active, this.slots, this.visible.size, this.deferred.size, this.burst);
      if (!decision) return;
      this.burst = decision >>> 8;
      const queue = (decision & 255) === 1 ? this.visible : this.deferred;
      const [owner, wake] = queue.entries().next().value!;
      queue.delete(owner);
      this.active++;
      wake(true);
    }
    this.burst = 0;
  }

  promote(owner: ThumbnailOperation) {
    if (!owner.deferred) return;
    owner.deferred = false;
    const wake = this.deferred.get(owner);
    if (!wake) return;
    this.deferred.delete(owner);
    this.visible.set(owner, wake);
  }

  cancel(owner: ThumbnailOperation) {
    owner.valid = false;
    const queue = owner.deferred ? this.deferred : this.visible;
    const wake = queue.get(owner);
    if (!wake) return;
    queue.delete(owner);
    wake(false);
  }

  async run<T>(owner: ThumbnailOperation, task: () => Promise<T>): Promise<T | null> {
    if (!owner.valid) return null;
    const acquired = await new Promise<boolean>(wake => {
      (owner.deferred ? this.deferred : this.visible).set(owner, wake);
      this.pump();
    });
    if (!acquired) return null;
    try { return owner.valid ? await task() : null; }
    finally { this.active--; this.pump(); }
  }
}

const stages = { barrier: 0, read: 1, generate: 2, plan: 3 };
export function thumbnailCacheAction(stage: keyof typeof stages, valid: boolean, hit: boolean, pending: boolean, deferred = false) {
  return generationRules().thumbnailCacheAction(stages[stage], +valid, +hit, +pending, +deferred);
}

export function galleryPreloadAction(background: boolean, filmstrip: boolean, media: boolean, cached: boolean, active: boolean) {
  return generationRules().galleryPreloadAction(+background, +filmstrip, +media, +cached, +active);
}

export function galleryPageRetention(cached: boolean, fast: boolean, more: boolean) {
  return generationRules().galleryPageAction(+cached, +fast, +more);
}

// Gallery's original HTTP tag did not include the inode. Never use that
// projection to look up an entry in the versioned thumbnail cache.
export function galleryImageTag({ size, mtimeMs, ctimeMs, birthtimeMs }: MediaFileRevisionStats) {
  return `W/"media-${mediaFileRevision({ size, mtimeMs, ctimeMs, birthtimeMs })}"`;
}

export function galleryThumbnailTag(revision: string, size: number, quality: number, fit: 'cover' | 'contain') {
  return `W/"thumb-${size}-${quality}-${fit}-${revision}"`;
}

export function galleryGridPlan(source: MediaFileRevisionStats, width: number, quality: number) {
  const revision = mediaFileRevision(source);
  return {
    revision,
    thumbnailTag: galleryThumbnailTag(revision, width, quality, 'contain'),
    validator: createVariantEtag(galleryImageTag(source), `grid-${width}-${quality}`),
  };
}
