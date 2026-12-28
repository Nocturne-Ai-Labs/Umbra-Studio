import { runThumbnailIo } from './BloodSession';
import type { ThumbnailOperation } from './ThumbnailWork';

function lane(id: string) {
  return { id, pending: 0, tail: Promise.resolve() };
}

// Keep misses independent of slow writes and eviction scans. One warm pipe
// per direction handles serial requests. A second opens only on contention.
export class ThumbnailDisk {
  private readonly readers: ReturnType<typeof lane>[];
  private readonly writers: ReturnType<typeof lane>[];

  constructor(private readonly directory: string, owner: string) {
    this.readers = [lane(owner + ':r0'), lane(owner + ':r1')];
    this.writers = [lane(owner + ':w0'), lane(owner + ':w1')];
  }

  private transfer(key: string, operation: ThumbnailOperation, payload?: Buffer) {
    const [first, second] = payload ? this.writers : this.readers;
    const target = first.pending <= second.pending ? first : second;
    target.pending++;
    const task = target.tail.then(async () => {
      if (!operation.valid) return null;
      const reply = await runThumbnailIo({
        action: payload ? 'publish' : 'read', directory: this.directory, key,
      }, target.id, payload);
      return reply.length ? reply : null;
    });
    const done = () => { target.pending--; };
    target.tail = task.then(done, done);
    return task;
  }

  read(key: string, operation: ThumbnailOperation) {
    return this.transfer(key, operation);
  }

  async publish(key: string, data: Buffer, operation: ThumbnailOperation) {
    const ack = await this.transfer(key, operation, data);
    return ack?.length === 1 && ack[0] === 49;
  }

  // Full and targeted clears, and each bounded eviction batch, fence both
  // publication lanes. A failed mutation cannot poison subsequent writes.
  mutate<T>(mutate: () => Promise<T>) {
    const next = Promise.all(this.writers.map(writer => writer.tail)).then(mutate);
    const barrier = next.then(() => {}, () => {});
    for (const writer of this.writers) writer.tail = barrier;
    return next;
  }
}
