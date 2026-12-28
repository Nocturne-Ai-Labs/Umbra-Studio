export const QUEUE_UPLOAD_CHUNK_CHARS = 256 * 1024;
export const QUEUE_UPLOAD_MAX_BYTES = 128 * 1024 * 1024;
export const QUEUE_UPLOAD_TIMEOUT_MS = 60_000;
const encoder = new TextEncoder();
type QueueType = 'queue_request' | 'queue_batch_request';
type Socket = { readyState: number; bufferedAmount: number; send(data: string): unknown };
const pause = () => new Promise<void>(resolve => setTimeout(resolve, 0));
const sends = new WeakMap<Socket, Promise<void>>();

/** Control messages remain independent while a large queue is uploaded. */
export function sendQueueUpload(socket: Socket, payload: { type: QueueType; requestId: string; [key: string]: unknown }, active = () => true): Promise<void> {
  const sending = (sends.get(socket) || Promise.resolve()).catch(() => undefined).then(() => upload(socket, payload, active));
  sends.set(socket, sending);
  void sending.finally(() => { if (sends.get(socket) === sending) sends.delete(socket); }).catch(() => undefined);
  return sending;
}

async function upload(socket: Socket, payload: { type: QueueType; requestId: string; [key: string]: unknown }, active: () => boolean): Promise<void> {
  await pause();
  const serialized = JSON.stringify(payload);
  const bytes = encoder.encode(serialized).byteLength;
  if (bytes > QUEUE_UPLOAD_MAX_BYTES) throw new Error('Queue exceeds the 128 MiB upload limit. Submit fewer sets at a time.');
  const transferId = crypto.randomUUID();
  const frame = (message: Record<string, unknown>) => {
    if (socket.readyState !== 1 || !active()) throw new Error('Queue upload interrupted before submission.');
    socket.send(JSON.stringify({ ...message, transferId }));
  };
  const deadline = Date.now() + QUEUE_UPLOAD_TIMEOUT_MS;
  try {
    frame({ type: 'queue_upload_start', requestId: payload.requestId, requestType: payload.type, bytes });
    let index = 0;
    for (let offset = 0; offset < serialized.length; offset += QUEUE_UPLOAD_CHUNK_CHARS) {
      while (socket.bufferedAmount > 1024 * 1024) {
        if (socket.readyState !== 1 || !active() || Date.now() > deadline) throw new Error('Queue upload stalled. Reconnect and retry.');
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      if (Date.now() > deadline) throw new Error('Queue upload timed out before submission.');
      frame({ type: 'queue_upload_chunk', index: index++, text: serialized.slice(offset, offset + QUEUE_UPLOAD_CHUNK_CHARS) });
      await pause();
    }
    frame({ type: 'queue_upload_end', chunks: index });
  } catch (error) {
    if (socket.readyState === 1) {
      try { socket.send(JSON.stringify({ type: 'queue_upload_abort', transferId })); } catch { /* socket already closed */ }
    }
    throw error;
  }
}
