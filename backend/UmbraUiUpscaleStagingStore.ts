import { dirname, join, resolve } from 'node:path';
import { mediaStagePath } from './native/MediaLease';
import { stage, readStagedImage, writeStagedImage, type StageLease } from './native/UpscaleStaging';

export { watchUpscaleUpload } from './native/UpscaleStaging';

export interface UmbraUiUpscaleStagingLease {
  read(): Promise<Uint8Array>;
  cleanup(): Promise<void>;
  release(): Promise<void>;
}

export class UmbraUiUpscaleStagingStore {
  private readonly root: string;
  private readonly tails = new Map<string, Promise<void>>();
  private readonly owners = new Map<string, Set<StageLease>>();

  constructor(root: string) {
    this.root = stagingPath(root);
  }

  batchFolder(value: unknown) {
    const batchId = String(value || '').trim();
    return mediaStagePath(batchId) ? { batchId, path: join(this.root, batchId) } : null;
  }

  // Reserve all queues before yielding so overlapping selections cannot
  // deadlock. Other batches remain available during a large file transfer.
  private async locked<T>(folders: string[], action: (groups: string[]) => Promise<T>): Promise<T> {
    const groups = [...new Set(folders.map(key))];
    const previous = groups.map(group => this.tails.get(group));
    let done!: () => void;
    const next = new Promise<void>(resolve => { done = resolve; });
    for (const group of groups) this.tails.set(group, next);
    try {
      await Promise.all(previous);
      return await action(groups);
    } finally {
      done();
      for (const group of groups) if (this.tails.get(group) === next) this.tails.delete(group);
    }
  }

  private held(groups: string[]) {
    return groups.flatMap(group => [...(this.owners.get(group) ?? [])]);
  }

  async write(input: string, bytes: Uint8Array): Promise<void> {
    const path = stagingPath(input);
    await this.locked([dirname(path)], groups => writeStagedImage(this.root, path, bytes, this.held(groups)));
  }

  async cleanupBatch(folder: string): Promise<void> {
    const batch = stagingPath(folder);
    await this.locked([batch], groups => stage(this.root, 'clear', { paths: [batch], held: this.held(groups) }));
  }

  async claim(input: string[]): Promise<Map<string, UmbraUiUpscaleStagingLease>> {
    if (!input.length) return new Map();
    const paths = input.map(stagingPath);
    return this.locked(paths.map(dirname), async groups => {
      const claims = await stage<StageLease[]>(this.root, 'claim', { paths, held: this.held(groups) });
      // Publish the entire selection in one turn. Object identity is the
      // capability, so a reused filename cannot revive a stale callback.
      return new Map(claims.map(lease => [lease.path, this.publish(lease)]));
    });
  }

  private publish(lease: StageLease): UmbraUiUpscaleStagingLease {
    const folder = dirname(lease.path), group = key(folder);
    let members = this.owners.get(group);
    if (!members) this.owners.set(group, members = new Set());
    members.add(lease);
    const read = () => this.locked([folder], () => readStagedImage(this.root, lease, members.has(lease)));
    const finish = (cleanup: boolean) => this.locked([folder], async () => {
      if (!members.delete(lease)) return;
      if (!members.size) this.owners.delete(group);
      if (cleanup) await stage(this.root, 'cleanup', { lease, current: true });
    });
    return { read, cleanup: () => finish(true), release: () => finish(false) };
  }
}

// Bun normalizes an unpaired surrogate to a different filename in resolve().
function stagingPath(path: string) {
  if (!path.isWellFormed()) throw new Error('Invalid upscale staging path.');
  return resolve(path);
}

function key(path: string) {
  return process.platform === 'win32' ? path.toLowerCase() : path;
}
