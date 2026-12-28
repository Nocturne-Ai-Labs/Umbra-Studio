import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { runBlood } from './BloodSession';
import { mergeModelPreviews } from './ModelArtifacts';

type Item = Record<string, unknown>;
type LookupKind = 'model' | 'version' | 'parent' | 'saved' | 'edit' | 'preview' | 'hash' | 'name' | 'refresh' | 'lora' | 'checkpoint';
type Lookup = { search: string; status: number; message: string; name: string; kind: string; value: number };
type Download = { status: number; message: string; index: number; fileName: string; modelType: string; folder: string };
const numeric = (input: unknown) => {
  const value = Number(input);
  return Number.isFinite(value) ? value : 0;
};

export function catalogLookup(kind: LookupKind, name: string, input?: unknown, context?: {
  expected?: number; count?: number; path?: string; add?: boolean; replace?: boolean;
}) {
  return runBlood<Lookup>('civitai-catalog', { action: 'lookup', kind, name, value: numeric(input), ...context });
}

// Project only metadata presence, never prompts or signed image URLs.
// Bound each row to the maximum size of the entire clipboard preview.
export async function prepareCatalogModel(payload: Item, slim: boolean, signal: AbortSignal,
  metadata: (id: number) => Promise<Item[]>) {
  if (slim) return { ...payload, communityMedia: [] };
  const versions: Item[] = Array.isArray(payload.modelVersions) ? payload.modelVersions : [];
  const slots = versions.map(version => ({
    id: numeric(version?.id),
    missing: (Array.isArray(version?.images) ? version.images : []).slice(0, 5)
      .map(image => image == null || !Object.prototype.hasOwnProperty.call(image, 'meta') || image.meta == null),
  }));
  const plan = await runBlood<{ take: number; enrich: boolean }[]>('civitai-catalog', { action: 'previews', versions: slots });
  const enriched: Item[] = [];
  for (const [i, version] of versions.entries()) {
    const row = plan[i];
    let images: Item[] = row?.take ? (version.images as Item[]).slice(0, row.take) : [];
    if (row?.enrich && !signal.aborted) {
      const candidates = await metadata(slots[i].id).catch(() => []);
      if (candidates.length) images = await mergeModelPreviews(images, candidates);
    }
    enriched.push({ ...version, images });
  }
  return { ...payload, modelVersions: enriched, communityMedia: [] };
}

export function catalogDownload(
  roots: Array<{ key: string; user: boolean }>, exact: boolean, path: string, directory: boolean,
  fileName: string, modelType: string, suppliedId: string, now = Date.now(),
) {
  // A caller-supplied id without a file name must replay identically.
  const suffix = suppliedId && !fileName.trim()
    ? createHash('sha256').update(suppliedId).digest('hex').slice(0, 16) : String(now);
  return runBlood<Download>('civitai-catalog', {
    action: 'download', roots, exact, path, directory, name: fileName, kind: modelType, suffix,
  });
}

export async function validCatalogHistory(ids: unknown): Promise<boolean> {
  if (!Array.isArray(ids)) return false;
  // A single overflow slot is sufficient to reject the whole request. Keep
  // actual ids with the journal holder and avoid serializing malformed trees.
  const jobs = ids.slice(0, 513).map(value => typeof value === 'string' ? '' : null);
  return runBlood<boolean>('civitai-catalog', { action: 'history', jobs });
}

type StatusRule = { invalidate: boolean; retain: number };
type DownloadState = {
  status?: string; generation?: string; createdAt?: number; destinationPath?: string; destinationRoot?: string;
};

export class CatalogDownloadChanges {
  private readonly rules = new Map<string, Promise<StatusRule>>();
  private readonly seen = new Set<string>();
  private readonly pending = new Map<string, Promise<void>>();

  constructor(private readonly invalidate: (paths: string[]) => Promise<unknown>) {}

  private rule(status: string) {
    const cached = this.rules.get(status);
    if (cached) return cached;
    const plan = runBlood<StatusRule>('civitai-catalog', { action: 'event', name: status });
    if (this.rules.size < 8) {
      this.rules.set(status, plan);
      void plan.catch(() => this.rules.delete(status));
    }
    return plan;
  }

  async observe(jobId: string, job: DownloadState) {
    const rule = await this.rule(String(job.status || '').trim());
    if (!rule.invalidate) return;
    const key = JSON.stringify([jobId, job.generation ?? job.createdAt]);
    if (this.seen.has(key)) return;
    const previous = this.pending.get(key);
    if (previous) return previous;
    const paths = [];
    const file = String(job.destinationPath || '').trim();
    const root = String(job.destinationRoot || '').trim();
    if (file) paths.push(file, dirname(file));
    if (root) paths.push(root);
    // Only acknowledge after invalidation. Concurrent observers of this
    // generation share a promise and a failure is retryable on the next poll.
    const work = (async () => {
      if (paths.length) await this.invalidate(paths);
      this.seen.add(key);
      if (this.seen.size > rule.retain) this.seen.delete(this.seen.values().next().value!);
    })();
    this.pending.set(key, work);
    try { await work; }
    finally { this.pending.delete(key); }
  }
}
