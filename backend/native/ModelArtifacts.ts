import { createHash } from 'node:crypto';
import { runBlood } from './BloodSession';
import { fileHashes } from './SidecarPlan';

// Large model scans must not delay catalog and download decisions on the shared lane.
export function hashModelFile(path: string) {
  return runBlood<string>('model-artifacts', { action: 'hash', path }, { lane: 'model-hash', timeoutMs: 30 * 60_000 });
}

type Item = Record<string, unknown>;
const record = (value: unknown): Item =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Item : {};
export { record as modelRecord };
const rows = (value: unknown) => Array.isArray(value) ? value : [];

export async function modelSearchAttempts(params: URLSearchParams) {
  const search: Record<string, string> = {};
  for (const key of ['query', 'baseModels', 'favorites', 'hidden', 'limit', 'page', 'nsfw', 'username', 'tag', 'types', 'sort', 'period']) {
    search[key] = params.get(key) ?? '';
  }
  const plans = await runBlood<[string, string][][]>('model-artifacts', { action: 'search', search });
  return plans.map(fields => {
    const target = new URL('https://civitai.com/api/v1/models');
    for (const [key, value] of fields) target.searchParams.set(key, value);
    return target;
  });
}

// Keep signed URLs, prompts and provider payloads out of the worker.
// Only the file digests and identity of each candidate cross the pipe.
export async function reconcileModelSnapshot(models: unknown[], hashes: string[], by: 'name' | 'hash',
  value: string, fetchedVersion?: Item): Promise<Item | null> {
  if (!models.length) return null;
  const entries = models.map(raw => {
    const model = record(raw);
    const version = fetchedVersion ?? record(rows(model.modelVersions)[0]);
    const files = rows(version.files);
    return { model, version, files };
  });
  const positive = (v: unknown) => Number(v) > 0 ? String(Number(v)) : '';
  const hit = await runBlood<{ item: number; file: number; modelPageUrl: string } | null>('model-artifacts', {
    action: 'match', hashes, by,
    versions: entries.map(({ model, version, files }) => ({
      files: files.map(fileHashes),
      parent: by === 'hash' ? positive(version.modelId) : String(version.modelId || ''),
      model: by === 'hash' ? positive(model.id) : String(model.id || ''),
      page: positive(version.modelId || model.id), revision: positive(version.id),
    })),
  });
  if (!hit) return null;
  const { model, version, files } = entries[hit.item];
  const previewImageUrl = String(record(rows(version.images)[0]).url || '').trim();
  const capturedAt = Date.now();
  return {
    source: 'civitai', capturedAt, modelPageUrl: hit.modelPageUrl, model, version,
    file: { ...record(files[hit.file]), previewImageUrl }, reconciled: { by, value, at: capturedAt },
  };
}

// Use local slots to keep signed URLs and prompts out of the native session.
// A truthy but blank field consumes its slot on the worker's first-image path.
export async function modelPreviewUrl(snapshot: Item, action: 'download' | 'repair') {
  const urls: string[] = [''];
  const slot = (raw: unknown) => {
    if (!raw) return 0;
    if (action === 'download' && typeof raw === 'object') return -1;
    const url = String(raw).trim();
    return url ? urls.push(url) - 1 : -1;
  };
  const images = (item: Item) => rows(item.images).map(image => slot(record(image).url));
  const model = record(snapshot.model);
  const file = record(snapshot.file);
  const preview = {
    primary: slot(record(snapshot.primaryImage).url),
    nested: slot(record(file.previewImage).url),
    direct: slot(file.previewImageUrl),
    fallback: slot(snapshot.previewImageUrl),
    version: images(record(snapshot.version)),
    model: action === 'download' ? images(model) : [],
    versions: action === 'repair' ? rows(model.modelVersions).flatMap(version => images(record(version))) : [],
  };
  const index = await runBlood<number>('model-artifacts', { action, preview });
  return urls[index] || '';
}

export async function mergeModelPreviews(existing: Item[], incoming: Item[]) {
  const slots = new Map<string, number>();
  const key = (row: Item) => {
    const url = String(row?.url || '').trim().split('?', 1)[0];
    if (url && !slots.has(url)) slots.set(url, slots.size + 1);
    return { id: String(row?.id ?? '').trim(), url: slots.get(url) || 0 };
  };
  const matches = await runBlood<(number | null)[]>('model-artifacts', {
    action: 'images', images: existing.map(key), candidates: incoming.map(key),
  });
  return existing.map((raw, index) => {
    const original = record(raw);
    const i = matches[index];
    const remote = i == null ? null : incoming[i];
    return remote ? { ...remote, ...original, meta: original.meta ?? remote.meta ?? null } : original;
  });
}

type DownloadRequest = {
  downloadUrl: string; fileName: string; modelType: string;
  destinationRoot: string; allowedRootRealPath: string; useExactDestination?: boolean;
};

// Keep the URL and credentials out of durable receipts. Include the resolved
// root to avoid replaying a job after a mount or destination has changed.
export function modelDownloadIdentity(request: DownloadRequest) {
  return createHash('sha256').update(JSON.stringify([
    request.downloadUrl.trim(), request.fileName.trim(), request.modelType.trim(),
    request.destinationRoot.trim(), request.allowedRootRealPath.trim(), request.useExactDestination === true,
  ])).digest('hex');
}

export function checkModelDownloadReplay(identity: string, saved?: string) {
  return runBlood<boolean>('model-artifacts', { action: 'replay', identity, saved });
}

export function modelDownloadRecovery(input: {
  phase: string; status: string; hasPartial: boolean; hasTarget: boolean;
  linked: boolean; published: boolean; owned: boolean;
}) {
  return runBlood<'published' | 'compare' | 'interrupted' | 'cleanup'>('model-artifacts', { action: 'recover', ...input });
}

export function modelDownloadOutcome(committed: boolean, aborted: boolean, timedOut: boolean) {
  return runBlood<{ status: 'completed' | 'failed' | 'cancelled'; progress?: number; message?: string }>(
    'model-artifacts', { action: 'outcome', committed, aborted, timedOut },
  );
}
