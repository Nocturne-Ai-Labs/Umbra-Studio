// Media pipes have a single outstanding request. A reply is exactly one
// length-prefixed body. Empty replies represent a miss or a skipped write.
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_METADATA = 256 * 1024;

export type ThumbnailMessage = { action: 'read' | 'publish'; directory: string; key: string };

export function thumbnailFrame(metadata: ThumbnailMessage, body?: Buffer) {
  const json = JSON.stringify(metadata);
  const length = Buffer.byteLength(json);
  if (length > MAX_METADATA || (body?.length ?? 0) > MAX_BYTES) throw new RangeError('Thumbnail frame too large.');
  const head = Buffer.allocUnsafe(8 + length);
  head.writeUInt32LE(length, 0);
  head.writeUInt32LE(body?.length ?? 0, 4);
  head.write(json, 8, length, 'utf8');
  return { head, body };
}

export class ThumbnailReply {
  private readonly prefix = Buffer.allocUnsafe(4);
  private header = 0;
  private body?: Buffer;
  private offset = 0;
  private yielded = 0;

  // Copy incrementally for fragmented replies. A large frame never needs a
  // second blocking concat on the UI server after the final chunk arrives.
  accept(chunk: Buffer, pipe?: NodeJS.ReadableStream): Buffer | undefined {
    if (this.header < 4) {
      const taken = chunk.copy(this.prefix, this.header, 0, Math.min(4 - this.header, chunk.length));
      this.header += taken;
      if (this.header < 4) return;
      chunk = chunk.subarray(taken);
    }
    if (!this.body) {
      const length = this.prefix.readUInt32LE(0);
      if (length > MAX_BYTES) throw new RangeError('Oversized thumbnail reply.');
      if (length === chunk.length) return chunk;
      if (!chunk.length) return;
      this.body = Buffer.allocUnsafe(length);
    }
    if (chunk.length > this.body.length - this.offset) throw new Error('Invalid thumbnail reply length.');
    this.offset += chunk.copy(this.body, this.offset);
    if (this.offset === this.body.length) return this.body;
    // Bun can drain a fast local pipe in a single turn. Yield between
    // large chunks so unrelated Gallery and SQLite responses can advance.
    if (pipe && this.offset - this.yielded >= 1024 * 1024) {
      this.yielded = this.offset;
      pipe.pause();
      setImmediate(() => pipe.resume());
    }
  }
}
