import { setImmediate as yieldTurn } from 'node:timers/promises';
import { parseByteJson, parseStoredJson } from './native/UploadJson';

export class RequestBodyTooLargeError extends Error {}

type Source = Pick<Request, 'headers' | 'body'>;
type Body = { chunks: Uint8Array[]; bytes: number };

async function readBody(req: Source, maxBytes: number): Promise<Body> {
  if (Number(req.headers.get('content-length')) > maxBytes) throw new RequestBodyTooLargeError('Request body is too large.');
  if (!req.body) return { chunks: [], bytes: 0 };
  return readBoundedStream(req.body, maxBytes);
}

// Responses from ComfyUI can be just as fragmented as incoming requests.
// Check their HTTP headers separately, then enforce the decoded byte limit here.
export async function readBoundedStream(body: NonNullable<Source['body']>, maxBytes: number): Promise<Body> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0, reads = 0;
  let deadline = performance.now() + 4;
  let tail: Buffer | undefined;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = next.value;
      bytes += chunk.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new RequestBodyTooLargeError('Request body is too large.');
      }
      // A byte limit alone does not bound the cost of tiny stream chunks.
      // Keep full-sized reads in place and pack fragmented tails in order.
      if (chunk.byteLength) {
        if (chunk.byteLength >= 8192 || chunks.length < 16) {
          tail = undefined;
          chunks.push(chunk);
        } else {
          if (!tail || tail.byteLength < chunk.byteLength) {
            tail = Buffer.allocUnsafe(65536);
            chunks.push(tail.subarray(0, 0));
          }
          tail.set(chunk);
          const last = chunks[chunks.length - 1];
          chunks[chunks.length - 1] = new Uint8Array(last.buffer, last.byteOffset, last.byteLength + chunk.byteLength);
          tail = tail.subarray(chunk.byteLength);
        }
      }
      if ((++reads & 255) === 0 && performance.now() >= deadline) {
        await yieldTurn();
        deadline = performance.now() + 4;
      }
    }
  } finally {
    reader.releaseLock();
  }
  return { chunks, bytes };
}

function text({ chunks, bytes }: Body) {
  if (chunks.length === 1) {
    const chunk = chunks[0];
    return Buffer.from(chunk.buffer, chunk.byteOffset, bytes).toString('utf8');
  }
  return Buffer.concat(chunks, bytes).toString('utf8');
}

export async function readRequestTextWithLimit(req: Source, maxBytes: number): Promise<string> {
  return text(await readBody(req, maxBytes));
}

export async function readRequestJson(req: Request, maxBytes?: number, allowEmpty = false) {
  if (maxBytes !== undefined && !allowEmpty) {
    const body = await readBody(req, maxBytes);
    if (body.bytes < 1024 * 1024) return JSON.parse(text(body));
    // Preserve Buffer.toString's replacement of invalid UTF-8 and leading
    // BOM. Native IPC instead requires valid UTF-8 and strips a BOM.
    return parseByteJson(body.chunks, body.bytes, 'request');
  }
  const payload = maxBytes === undefined ? await req.text() : await readRequestTextWithLimit(req, maxBytes);
  if (allowEmpty && !payload.trim()) return {};
  return parseStoredJson(payload);
}

export async function readJsonObject(req: Request, allowEmpty = false, maxBytes?: number): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await readRequestJson(req, maxBytes, allowEmpty);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) throw error;
    return null;
  }
}
