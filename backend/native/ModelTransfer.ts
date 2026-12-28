import { generationRules } from './GenerationRules';
import type { DownloadReceipt } from '../ModelDownloadJournal';
import { recordDownloadChunk, withModelAscii } from './DownloadRules';
import { moveRetry } from './FileWorker';

type Progress = { bytesDownloaded: number; bytesTotal: number; progress: number };
type Transfer = {
  signal: AbortSignal;
  wait(): void;
  stop(): void;
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  write(value: Uint8Array, offset: number, length: number): Promise<{ bytesWritten: number }>;
  checkpoint(): Promise<unknown>;
};

// Keep bytes in their original buffers. Blood selects read/write/EOF and
// checkpoint actions. Only a nonempty read can renew the idle deadline.
export async function streamModelDownload(job: Progress, io: Transfer) {
  const rules = generationRules();
  let saved = Date.now();
  try {
    io.wait();
    for (;;) {
      const { value, done } = await io.read();
      io.signal.throwIfAborted();
      const length = value?.byteLength ?? 0;
      const action = rules.modelTransferStep(+done, length, job.bytesDownloaded, job.bytesTotal);
      if (!action) {
        // A synchronously resolved empty stream must yield to cancellation.
        await new Promise<void>(resolve => setImmediate(resolve));
        continue;
      }
      io.stop();
      if (action === 2) return;
      if (action === -2) throw new Error('Empty model download');
      if (action < 0) throw new Error('Incomplete model download');
      let offset = 0;
      do {
        io.signal.throwIfAborted();
        const { bytesWritten } = await io.write(value!, offset, length - offset);
        offset = rules.modelTransferWrite(offset, bytesWritten, length);
        if (offset < 0) throw new Error('Download destination stopped accepting data');
      } while (offset < length);
      if (recordDownloadChunk(job, length, Date.now() - saved)) {
        await io.checkpoint();
        saved = Date.now();
      }
      io.signal.throwIfAborted();
      io.wait();
    }
  } finally {
    io.stop();
  }
}

export function transferFolder(exact: boolean, directory: boolean) {
  const result = generationRules().modelTransferJob(3, 1, +exact, +directory, 0);
  if (result < 0) throw new Error('Download destination is no longer a folder');
  return result;
}

export function transferReplay(current: boolean, completed: boolean, verified: boolean) {
  const result = generationRules().modelTransferJob(0, +current, +completed, +!verified, 0);
  if (result < 0) throw new Error('Download job ID changed during replay');
  return result === 2;
}

export function transferGuard(current: boolean, unchanged: boolean, signal: AbortSignal) {
  const result = generationRules().modelTransferJob(1, +current, +unchanged, +signal.aborted, 0);
  if (result === -1) throw new Error('Download job changed before publication');
  if (result === -2) throw new Error('Model download partial changed before publication');
  if (result === -3) signal.throwIfAborted();
}

export function transferFinish(current: boolean, committed: boolean, durable: boolean, copying: boolean, target: boolean) {
  return generationRules().modelTransferJob(2, +current, committed ? (durable ? 2 : 1) : 0, +copying, +target);
}

const phases = ['downloading', 'ready', 'copying', 'published'] as const;
const publicationEvents = { synced: 1, created: 2, renamed: 3, installed: 4 } as const;

// The host compares exact descriptor sizes and file identities. Blood
// advances the journal only for a legal event on the current generation.
export function publicationPhase(phase: DownloadReceipt['phase'], current: boolean,
  event: keyof typeof publicationEvents, matches: boolean) {
  const next = generationRules().modelTransferJob(4, +current, phases.indexOf(phase) + 1, publicationEvents[event], +matches);
  if (next === -1) throw new Error('Download job changed before publication');
  if (next === -5) throw new Error('Model download partial size changed before publication');
  if (next === -6) throw new Error('Model changed during publication');
  if (!phases[next - 1]) throw new Error('Invalid model publication transition');
  return phases[next - 1];
}

type Publication<T> = {
  signal: AbortSignal;
  guard(): Promise<void>;
  link(): Promise<T>;
  copy(): Promise<T>;
  created(): boolean;
  reserve(): Promise<void>;
};

// File effects always run through host containment and identity checks.
// A collision discovered after an exclusive copy has created its target
// belongs to the recovery path. It must not acquire another destination.
export async function publishModelDownload<T>(io: Publication<T>) {
  const rules = generationRules();
  let copy = false;
  for (;;) {
    await io.guard();
    io.signal.throwIfAborted();
    try {
      return copy ? await io.copy() : await io.link();
    } catch (error: any) {
      const action = rules.modelTransferRetry(+copy, +(moveRetry(error?.code, 0, 0, true) === -1),
        +(error?.code === 'EEXIST'), +io.created(), +io.signal.aborted);
      if (!action) throw error;
      copy = action === 1;
      if (!copy) await io.reserve();
    }
  }
}

type SnapshotRecord = Record<string, unknown>;
export function downloadSnapshotTime(snapshot: SnapshotRecord, now: number) {
  const captured = snapshot.capturedAt;
  return generationRules().downloadSnapshot(Object.keys(snapshot).length,
    typeof captured === 'number' || typeof captured === 'string' ? Number(captured) : 0, now);
}

// Filter on the serialization pass. Repeated metadata keys share an action
// within this snapshot, without retaining keys or provider values afterward.
export function serializeDownloadSnapshot(payload: SnapshotRecord, thumbnail: string) {
  const rules = generationRules();
  const root = { ...payload, localThumbnailPath: undefined };
  const nested = new Map<string, number>();
  return JSON.stringify(root, function (key, value) {
    if (!key || Array.isArray(this)) return value;
    const top = this === root;
    let action = top ? undefined : nested.get(key);
    if (action === undefined) {
      const name = key.toLowerCase().replace(/[_-]/g, '');
      // Exact matches only. A long arbitrary key cannot grow the WASM scratch buffer.
      action = withModelAscii(name.slice(0, 64), (ptr, length) => rules.downloadSnapshotField(ptr, length, +top));
      if (!top) nested.set(key, action);
    }
    if (action === 2) return key === 'localThumbnailPath' ? thumbnail || undefined : undefined;
    return action === 1 ? value : undefined;
  }, 2);
}
