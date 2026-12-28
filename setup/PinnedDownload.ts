import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';

// Caller owns the request and its timeout policy. Only the staged file
// is opened here. Never overwrite a prior download or buffer the archive.
export async function writePinnedDownload(
  body: ReadableStream<Uint8Array>, target: string, expected: { bytes: number; sha256: string },
  kind: 'Runtime' | 'Media tool', progress: (bytes: number) => void,
  idle?: { start(): void; stop(): void },
) {
  const reader = body.getReader();
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    file = await open(target, 'wx');
    const hash = createHash('sha256');
    let bytes = 0;
    // A disk write is not a stalled response. Empty chunks do not
    // restart the idle clock.
    idle?.start();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value.byteLength) continue;
      idle?.stop();
      bytes += value.byteLength;
      if (bytes > expected.bytes) throw new Error(kind === 'Runtime'
        ? 'Runtime download exceeds its pinned size.' : 'Media tool download exceeded its declared size.');
      hash.update(value);
      let offset = 0;
      while (offset < value.byteLength) {
        const { bytesWritten } = await file.write(value, offset, value.byteLength - offset);
        if (!bytesWritten) throw new Error(kind + ' download could not be written.');
        offset += bytesWritten;
      }
      progress(bytes);
      idle?.start();
    }
    if (bytes !== expected.bytes || hash.digest('hex') !== expected.sha256) {
      throw new Error(kind === 'Runtime' ? 'Runtime download checksum/size verification failed. Nothing was installed.'
        : 'Media tool checksum verification failed. Nothing was installed.');
    }
  } finally {
    idle?.stop();
    try { await file?.close(); }
    finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  }
}
