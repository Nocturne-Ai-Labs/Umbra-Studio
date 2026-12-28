import { lstat } from 'node:fs/promises';
import { basename } from 'node:path';
import { runBlood } from './BloodSession';

export interface SidecarOwner {
  path: string;
  ownerPath: string;
  ownerKey: string;
  bytes?: number;
  revision: string;
}

type Payload = Record<string, unknown>;
export type SidecarAssignment = { model: string; source: SidecarOwner };
type Inspection<Plan> = {
  prepare?(rows: SidecarAssignment[]): Promise<Plan[]>;
  readMetadata(path: string): Promise<Payload | null>;
  diskHash?(path: string): Promise<string>;
  revision(path: string): Promise<string | null>;
  available(model: string): Promise<boolean>;
};
type Match = { snapshot: number | null; hashes: string[] };

export async function isSidecarPathMissing(path: string): Promise<boolean> {
  try {
    // Any directory entry, including a broken link, reserves the name.
    await lstat(path);
    return false;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return true;
  }
}

function record(value: unknown): Payload {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Payload : {};
}

// Project only the identification fields. No preview images, prompts,
// workflows, training settings or model paths need to cross the pipe.
const text = (value: unknown) => String(value || '').trim();
function hashText(value: unknown) {
  const raw = text(value);
  // Keep oversized fields and ill-formed Unicode out of the IPC frame.
  return raw.length <= 128 && raw.isWellFormed() ? raw : '';
}

export function fileHashes(raw: unknown) {
  const file = record(raw);
  const hashes = record(file.hashes);
  return [hashes.SHA256, hashes.sha256, hashes.AutoV2, hashes.autov2,
    hashes.BLAKE3, hashes.blake3, file.sha256, file.hash].map(hashText).filter(Boolean);
}

type SnapshotIdentity = {
  name: string; primary: string[]; versions: []; byHash: false; verified: '';
};

function projectMetadata(metadata: Payload | null) {
  const fields: Record<string, string> = {};
  if (metadata) {
    for (const key of ['pysssss.sha256', 'easyuse.sha256', 'sha256', 'sshs_model_hash', 'modelspec.hash_sha256', 'model_hash']) {
      if (metadata[key]) fields[key] = hashText(metadata[key]);
    }
  }
  return fields;
}

async function inspectSidecars<Plan>(owners: SidecarOwner[], io: Inspection<Plan>) {
  if (!owners.length) return [];
  const indices = await runBlood<number[]>('sidecar-plan', { operation: 'owners', owners: owners.map(row => row.ownerKey) });
  const result: { source: SidecarOwner; payload: SnapshotIdentity }[] = [];
  // The reader still decodes a single bounded file at a time. Batch only
  // verified paths and small identity projections across the pipe.
  for (let i = 0; i < indices.length;) {
    const selected: SidecarOwner[] = [];
    let bytes = 0;
    // A large file gets its own request and the full read deadline.
    while (i < indices.length && selected.length < 32) {
      const index = indices[i];
      const source = owners[index];
      if (!source || !Number.isInteger(index)) throw new Error('Invalid model sidecar owner');
      const size = source.bytes ?? 0;
      if (selected.length && bytes + size > 8 * 1024 * 1024) break;
      selected.push(source);
      bytes += size;
      i++;
    }
    const page: SidecarOwner[] = [];
    for (let first = 0; first < selected.length; first += 8) {
      const verified = await Promise.all(selected.slice(first, first + 8).map(async source =>
        await isSidecarPathMissing(source.ownerPath) && await io.revision(source.path) ? source : null));
      for (const source of verified) if (source) page.push(source);
    }
    if (!page.length) continue;
    const identities = await runBlood<Array<SnapshotIdentity | null>>('model-reconcile', {
      action: 'identities', rows: page.map(row => ({ source: row.path, replacement: basename(row.ownerPath) })),
    }, { lane: 'snapshot-identities' });
    if (identities.length !== page.length) throw new Error('Invalid model snapshot identities');
    identities.forEach((payload, index) => { if (payload) result.push({ source: page[index], payload }); });
  }
  return result;
}

type ModelObservation = { path: string; revision: string; identity: { metadata: Record<string, string>; disk: string } };

export async function* planSidecarRepairs<Plan = never>(owners: SidecarOwner[], paths: string[], io: Inspection<Plan>) {
  const snapshots = await inspectSidecars(owners, io);
  if (!snapshots.length && !io.diskHash) return;
  const consumed = new Set<SidecarOwner>();
  let models: ModelObservation[] = [];
  let started = performance.now();
  for (const path of paths) {
    if (!await io.available(path)) continue;
    const revision = await io.revision(path);
    if (!revision) continue;
    const metadata = projectMetadata(await io.readMetadata(path));
    const disk = io.diskHash ? await io.diskHash(path) : '';
    models.push({ path, revision, identity: { disk, metadata } });
    // A single opt-in disk hash can take minutes. Advance recovery
    // incrementally instead of hashing the entire folder before any repair.
    if (models.length >= 2048 || (io.diskHash && performance.now() - started >= 250)) {
      yield* matchBatch(snapshots, models, consumed, io);
      models = [];
      started = performance.now();
    }
  }
  if (models.length) yield* matchBatch(snapshots, models, consumed, io);
}

async function* matchBatch<Plan>(
  snapshots: Awaited<ReturnType<typeof inspectSidecars>>,
  models: ModelObservation[],
  consumed: Set<SidecarOwner>,
  io: Inspection<Plan>,
) {
  // In the common case this is a single folder join. A reservation counts
  // only after the caller acknowledges a successful move. If a file changed
  // during the scan, recompute the remaining suffix with the actual results.
  let available = snapshots;
  let matches: Match[] = [];
  let offset = 0;
  const plans = new Map<number, Plan>();
  for (let i = 0; i < models.length; i++) {
    if (!matches.length) {
      offset = i;
      plans.clear();
      available = snapshots.filter(row => !consumed.has(row.source));
      matches = await runBlood<Match[]>('sidecar-plan', {
        operation: 'match', snapshots: available.map(row => row.payload),
        models: models.slice(i).map(row => row.identity),
      });
      if (matches.length !== models.length - i) throw new Error('Invalid model sidecar plan');
    }
    const { path, revision } = models[i];
    const { snapshot, hashes } = matches[i - offset];
    const source = snapshot === null ? null : available[snapshot]?.source;
    if (snapshot !== null && (!Number.isInteger(snapshot) || !source || consumed.has(source))) {
      throw new Error('Invalid model sidecar reservation');
    }
    const unchanged = async () => await io.revision(path) === revision;
    const current = async () => (await Promise.all([unchanged(), io.available(path)])).every(Boolean);
    if ((!source && !io.diskHash) || !await current()) {
      if (source) matches = [];
      continue;
    }
    if (source && io.prepare && !plans.has(i)) {
      // Keep preparations scoped to one reservation page. If a reservation
      // fails, recomputing the suffix also discards all speculative plans.
      plans.clear();
      const slots: number[] = [];
      const rows: SidecarAssignment[] = [];
      for (let j = i; j < models.length && rows.length < 32; j++) {
        const ordinal = matches[j - offset].snapshot;
        if (ordinal === null) continue;
        const owner = available[ordinal]?.source;
        if (!owner || !Number.isInteger(ordinal)) throw new Error('Invalid model sidecar reservation');
        slots.push(j);
        rows.push({ model: models[j].path, source: owner });
      }
      const ready = await io.prepare(rows);
      if (ready.length !== rows.length) throw new Error('Invalid model repair batch');
      ready.forEach((plan, index) => plans.set(slots[index], plan));
    }
    const local = source && {
      path: source.path, ownerPath: source.ownerPath, prepared: plans.get(i),
      canMove: async () => {
        const [valid, observed, orphan] = await Promise.all([
          current(), io.revision(source.path), isSidecarPathMissing(source.ownerPath),
        ]);
        return valid && observed === source.revision && orphan;
      },
      moved: () => { consumed.add(source); },
    };
    yield { modelFullPath: path, candidateHashes: hashes, local, current, unchanged };
    if (source && !consumed.has(source)) matches = [];
  }
}
