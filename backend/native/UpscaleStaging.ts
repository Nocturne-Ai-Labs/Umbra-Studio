import { constants } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { resolve } from 'node:path';
import { runBlood } from './BloodSession';
import { CoreError } from './CoreError';

// Native-issued receipts are private to this store. Keep their complete
// representation across calls without turning native IDs into JS numbers.
export type StageLease = { path: string };
type StageWrite = { path: string; scratch: { descriptor: string } };
type Action = 'claim' | 'read' | 'cleanup' | 'clear' | 'write' | 'publish' | 'discard'
  | 'prepare' | 'observe' | 'probe' | 'retire';

export async function stage<T = void>(root: string, action: Action, fields: object): Promise<T> {
  try {
    // The provider input may live on a disconnected share. Its probes
    // must not queue local staging work behind a network filesystem.
    const provider = action === 'prepare' || action === 'observe' || action === 'probe' || action === 'retire';
    return await runBlood<T>('upscale-staging', { root, action, ...fields }, { lane: provider ? 'provider' : undefined });
  } catch (error) {
    if (error instanceof CoreError && error.status === 404) Object.assign(error, { code: 'ENOENT' });
    throw error;
  }
}

// Only the Bun descriptor can attest to the object it actually opened.
// Do not block on a FIFO or truncate a file before checking its identity.
const guarded = (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
async function check(handle: FileHandle, expected: string) {
  const stat = await handle.stat({ bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n || [stat.dev, stat.ino, stat.size, stat.mtimeNs].join('/') !== expected) {
    throw new Error('The staged image has changed or is no longer owned by this upscale job.');
  }
}

export async function writeStagedImage(root: string, path: string, bytes: Uint8Array, held: StageLease[]) {
  const id = crypto.randomUUID();
  const write = await stage<StageWrite>(root, 'write', { id, paths: [path], held });
  try {
    const handle = await open(write.path, constants.O_WRONLY | guarded);
    try {
      await check(handle, write.scratch.descriptor);
      await handle.writeFile(bytes);
    } finally { await handle.close(); }
    await stage(root, 'publish', { id, write, size: bytes.byteLength });
  } catch (error) {
    await stage(root, 'discard', { id, write }).catch(() => undefined);
    throw error;
  }
}

export async function readStagedImage(root: string, lease: StageLease, current: boolean) {
  const verify = () => stage<string>(root, 'read', { lease, current });
  const descriptor = await verify();
  const handle = await open(lease.path, constants.O_RDONLY | guarded);
  try {
    await check(handle, descriptor);
    const bytes = await handle.readFile();
    await check(handle, await verify());
    return bytes;
  } finally { await handle.close(); }
}

export async function watchUpscaleUpload(
  input: () => string | undefined, id: string, name: string, size: number, owns: () => boolean,
) {
  const configured = () => String(input() || '').trim();
  const base = configured();
  if (!base || !base.isWellFormed() || !owns()) return;
  const root = resolve(base);
  const current = () => owns() && configured() === base;
  const request = { id, name, size };
  const prepared = await stage<StageLease | null>(root, 'prepare', request);
  if (!prepared || !current()) return;
  let observed: Promise<StageLease | null> | undefined;
  let finished = false;
  return {
    async observe(confirmed: boolean) {
      if (finished) return;
      observed ??= current()
        ? stage<StageLease | null>(root, 'observe', { ...request, lease: prepared, confirmed })
          .then(lease => current() ? lease : null, () => null)
        : Promise.resolve(null);
      await observed;
    },
    async cleanup() {
      if (finished) return;
      finished = true;
      const lease = await observed;
      if (!lease || !current()) return;
      try {
        // Probe first so a job or configuration change while inspecting
        // the provider prevents dispatch of the destructive operation.
        const fields = { ...request, lease };
        if (await stage<boolean>(root, 'probe', fields) && current()) await stage(root, 'retire', fields);
      } catch { /* local provider cleanup is best effort */ }
    },
  };
}
