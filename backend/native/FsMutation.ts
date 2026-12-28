import { runBlood } from './BloodSession';
import { generationRules } from './GenerationRules';

type WritePlan = { kind: 'card' | 'image' | 'text' | 'denied'; prompt: boolean; logical: string };
export function rawMutationPlan(path: string, binary: boolean) {
  return runBlood<WritePlan>('fs-mutation', { action: 'write', path, binary });
}

type Item = { sourcePath: string; sourceFullPath: string; targetFullPath?: string };
type Invalid = { path: string; success: false; error: string };
type Batch = { items: Item[]; invalid: Invalid[]; probes: { path: string; source: boolean }[] };
type Resolver = (path: string) => { fullPath: string } | null | undefined;
type Authorizer = (path: string) => Promise<boolean>;
type Background = {
  moving: boolean;
  restoreTargets?: Record<string, string>;
  signal: AbortSignal;
  progress(path: string): void;
};

// Authorize unique physical paths with bounded concurrency. Deduplication
// is scoped to this batch, never to the job or its retries. A cancelled
// job can stop immediately because no worker owns these paths yet.
export async function prepareGalleryTransfer(
  paths: string[], resolve: Resolver, authorize: Authorizer, remote: boolean, job?: Background,
) {
  const items: Item[] = [];
  const invalid: Invalid[] = [];
  const rules = generationRules();
  for (let offset = 0; offset < paths.length; offset += 128) {
    if (job?.signal.aborted) break;
    const sources = paths.slice(offset, offset + 128).map(sourcePath => {
      const source = typeof sourcePath === 'string' && resolve(sourcePath);
      const target = job?.moving && job.restoreTargets && Object.hasOwn(job.restoreTargets, sourcePath)
        ? job.restoreTargets[sourcePath] : undefined;
      return { sourcePath: typeof sourcePath === 'string' ? sourcePath : '', sourceFullPath: source ? source.fullPath : '',
        ...(target ? { targetFullPath: target } : {}) };
    });
    const batch = await runBlood<Batch>('fs-mutation', {
      action: 'transfer', sources, moving: !!job?.moving, background: !!job,
    }, { lane: 'upload' });
    if (!rules.fsMutationRoute(4, +remote, +!!job, +(batch.items.length === sources.length))) {
      throw new TransferAccessError('A transfer source resolves outside allowed roots');
    }
    items.push(...batch.items);
    invalid.push(...batch.invalid);
    if (batch.items.length) job?.progress(batch.items[0].sourcePath);
    for (let i = 0; i < batch.probes.length; i += 8) {
      if (job?.signal.aborted) break;
      const probes = batch.probes.slice(i, i + 8);
      const allowed = await Promise.all(probes.map(row => authorize(row.path)));
      let denied = 0, sourceMask = 0;
      for (let k = 0; k < probes.length; k++) {
        if (!allowed[k]) denied |= 1 << k;
        if (probes[k].source) sourceMask |= 1 << k;
      }
      const denial = rules.fsMutationRoute(1, denied, sourceMask, 0);
      if (denial === 1) throw new TransferAccessError('A transfer source resolves outside allowed roots');
      if (denial === 2) throw new TransferAccessError('A transfer restore target resolves outside allowed roots');
    }
  }
  return { items, invalid };
}

export class TransferAccessError extends Error {}

// Route 1 executes now, 2 authorizes remote sources before enqueueing,
// 3 enqueues locally (still requires checks at execution).
export function galleryTransferRoute(paths: unknown, destination: unknown, track: unknown, remote: boolean) {
  return generationRules().fsMutationRoute(0, +(Array.isArray(paths) && !!destination), +!!track, +remote);
}

export function galleryExecutionRoute(cancelled: boolean, count: number, moving: boolean) {
  return generationRules().fsMutationRoute(3, +cancelled, count, +moving);
}

type Result = Record<string, unknown>;
export type GalleryPairs = { sourcePath: string; targetPath: string }[];

// Apply the confirmed-result rule once to each source and target, feeding
// identical normalized client paths to the sidecar and metadata passes.
export function galleryTransferPairs(results: Result[], normalize: (path: unknown) => string) {
  const pairs: GalleryPairs = [];
  const targets: string[] = [];
  const rules = generationRules();
  for (const row of results) {
    if (row?.success !== true) continue;
    const sourcePath = normalize(row.path);
    const targetPath = normalize(row.newPath);
    const action = rules.fsMutationRoute(2, +(typeof row.newPath === 'string' && !!row.newPath),
      +!!targetPath, +(!sourcePath || sourcePath === targetPath));
    if (action & 1) targets.push((row.newPath as string).trim());
    if (action & 2) pairs.push({ sourcePath, targetPath });
  }
  return { pairs, targets };
}
