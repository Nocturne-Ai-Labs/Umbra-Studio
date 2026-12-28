import { QUEUE_UPLOAD_CHUNK_CHARS, QUEUE_UPLOAD_TIMEOUT_MS } from '../shared/power-prompter/queueTransport';
import { generationRules } from './native/GenerationRules';
import { parseUploadJson, uploadTurn } from './native/UploadJson';

type QueueType = 'queue_request' | 'queue_batch_request';
type QueuePayload = { type: QueueType; requestId: string; [key: string]: unknown };
type QueueUploadError = {
  type: 'queue_forwarded' | 'queue_batch_forwarded'; requestId: string;
  success: false; error: string; acceptedRequestIds: string[];
};
type Envelope = { transferId: string; requestId: string; requestType: QueueType; bytes: number };
interface Upload extends Omit<Envelope, 'bytes'> {
  chunks: string[]; state: Uint32Array; timer: ReturnType<typeof setTimeout>;
  ready?: Promise<QueuePayload | null>;
}

const kind = (value: unknown) => value === 'queue_batch_request' ? 2 : value === 'queue_request' ? 1 : 0;
const ordinal = (value: unknown) => typeof value === 'number' ? value : -1;
const lengthOf = (value: unknown) => typeof value === 'string' ? value.length : 0;
const events = { frame: 2, abort: 3, timeout: 4, cancel: 5, clear: 6, discard: 7, commit: 8 } as const;

function owner(event: keyof typeof events, current?: Upload, observed?: Upload,
  data?: Partial<Envelope>) {
  return generationRules().uploadOwner(events[event], kind(current?.requestType), +(observed === current),
    +(data?.transferId === observed?.transferId), +(data?.requestId === observed?.requestId));
}

// A bounded, synchronous scratch area is shared across sockets. Wipe
// the UTF-16 input before yielding or invoking any host callbacks.
const frameStages = { chunk: 1, end: 3, payload: 4 } as const;
const errors = [
  '', '', '', '', '',
  'Invalid or out-of-order queue upload chunk.', 'Queue upload exceeded its declared size.',
  'Incomplete queue upload.', 'Queue upload size mismatch.', 'Queue upload request mismatch.',
];
const stateLength = 6;
let pointer: number | undefined;
let page: Uint32Array;
let rows: Uint32Array;
let input: Buffer;
function scratch() {
  const api = generationRules();
  const words = 8 * 3; // eight pending records or one active frame
  const bytes = QUEUE_UPLOAD_CHUNK_CHARS * 2;
  pointer ??= api.blood_alloc(words * 4 + bytes, 16);
  if (!page || page.buffer !== api.memory.buffer) {
    rows = new Uint32Array(api.memory.buffer, pointer, words);
    input = Buffer.from(api.memory.buffer, pointer + words * 4, bytes);
    page = rows.subarray(0, stateLength);
  }
  return api;
}

function frame(upload: Upload, event: keyof typeof frameStages, sequence = 0, text = '',
  pending = 0, payload?: QueuePayload) {
  const api = scratch();
  page.set(upload.state);
  const units = text.length <= QUEUE_UPLOAD_CHUNK_CHARS ? text.length : 0;
  let action: number;
  try {
    if (units && input.write(text, 0, input.length, 'utf16le') !== units * 2) throw new Error(errors[5]);
    action = api.uploadReceive(page.byteOffset, stateLength, frameStages[event],
      sequence, input.byteOffset, units, pending,
      +(payload?.type === upload.requestType), +(payload?.requestId === upload.requestId));
    upload.state.set(page);
  } finally {
    if (units) input.fill(0, 0, units * 2);
  }
  if ((action < 1 || action > 4) && action !== 10) throw new Error(errors[action] || 'Invalid queue upload.');
  return action;
}

/** Reassemble only queue requests, with per-client limits and no partial execution. */
export class QueueUploadReceiver<Client extends object> {
  private readonly uploads = new Map<Client, Upload>();
  private readonly pending = new Map<Client, Upload[]>();
  constructor(private report: (client: Client, error: QueueUploadError) => void,
    private timeoutMs = QUEUE_UPLOAD_TIMEOUT_MS, private beginBatch?: (client: Client, id: string) => boolean) {}

  private retire(client: Client, upload: Upload, event: keyof typeof events, data?: Partial<Envelope>) {
    const waiting = this.pending.get(client);
    const index = waiting?.indexOf(upload) ?? -1;
    const current = index >= 0 ? waiting![index] : this.uploads.get(client);
    const action = owner(event, current, upload, data);
    if (action !== 4 && action !== 5 && action !== 6) return false;
    if (index >= 0) {
      waiting!.splice(index, 1);
      if (!waiting!.length) this.pending.delete(client);
    } else this.uploads.delete(client);
    clearTimeout(upload.timer);
    upload.chunks.length = 0;
    upload.ready = undefined;
    if (action === 5) this.failure(client, upload, 'Queue upload timed out before submission.');
    return true;
  }

  private transfers(client: Client) {
    const transfers = this.pending.get(client)?.slice() ?? [];
    const active = this.uploads.get(client);
    if (active) transfers.push(active);
    return transfers;
  }

  discard(client: Client) {
    for (const upload of this.transfers(client)) this.retire(client, upload, 'discard');
  }

  cancel(client: Client, requestId: string): boolean {
    return this.transfers(client).some(upload => this.retire(client, upload, 'cancel', { requestId }));
  }

  cancelAllBatches(): Array<{ client: Client; requestId: string }> {
    const canceled: Array<{ client: Client; requestId: string }> = [];
    for (const client of new Set([...this.pending.keys(), ...this.uploads.keys()])) {
      for (const upload of this.transfers(client)) {
        if (this.retire(client, upload, 'clear')) canceled.push({ client, requestId: upload.requestId });
      }
    }
    return canceled;
  }

  private failure(client: Client, upload: Omit<Envelope, 'bytes'>, error: string) {
    this.report(client, {
      type: upload.requestType === 'queue_batch_request' ? 'queue_batch_forwarded' : 'queue_forwarded',
      requestId: upload.requestId, success: false, error, acceptedRequestIds: [],
    });
  }

  private admission(data: Envelope, old: Upload | undefined, waiting: Upload[]) {
    const api = scratch();
    let at = 0;
    for (const item of waiting) {
      rows[at++] = item.state[0];
      rows[at++] = +(data.transferId === item.transferId);
      rows[at++] = +(data.requestId === item.requestId);
    }
    return api.uploadPending(rows.byteOffset, at, ordinal(data.bytes), kind(old?.requestType),
      kind(data.requestType), lengthOf(data.requestId), lengthOf(data.transferId));
  }

  private start(client: Client, data: Envelope) {
    const old = this.uploads.get(client);
    let waiting = this.pending.get(client)?.slice() ?? [];
    let action = this.admission(data, old, waiting);
    if (!action) return;
    if ((action & 16) && this.beginBatch) {
      if (!this.beginBatch(client, data.requestId) || this.uploads.get(client) !== old) return;
      // The callback may have canceled or enqueued work on this socket.
      // Recompute the mask if even one slot has changed identity.
      const current = this.pending.get(client) ?? [];
      if (waiting.length !== current.length || waiting.some((item, index) => item !== current[index])) {
        waiting = current;
        action = this.admission(data, old, waiting);
        if (!action) return;
      }
    }
    if (action & 32) {
      this.failure(client, data, 'Queue uploads are still being processed. Try again after they complete.');
      return;
    }
    const superseded = waiting.filter((_, index) => action & (256 << index));
    if (old && (action & 8)) superseded.push(old);
    const retired = superseded.filter(item => this.retire(client, item, 'discard'));
    if (action & 1) {
      const state = new Uint32Array(stateLength);
      state[0] = data.bytes;
      const upload: Upload = {
        transferId: data.transferId, requestId: data.requestId, requestType: data.requestType,
        chunks: [], state,
        timer: setTimeout(() => this.retire(client, upload, 'timeout'), this.timeoutMs),
      };
      this.uploads.set(client, upload);
    }
    // Publish the new owner before invoking a callback that may disconnect,
    // cancel the batch, or synchronously begin a newer transfer.
    for (const item of retired) this.failure(client, item, 'Queue upload replaced before submission.');
    if (action & 2) this.failure(client, data, 'Invalid queue upload size. Maximum is 128 MiB.');
  }

  private commit(client: Client, upload: Upload, payload: QueuePayload): QueuePayload | null {
    frame(upload, 'payload', 0, '', 0, payload);
    return this.retire(client, upload, 'commit') ? payload : null;
  }

  private reject(client: Client, upload: Upload, error: unknown) {
    if (this.retire(client, upload, 'discard')) {
      this.failure(client, upload, error instanceof Error ? error.message : 'Invalid queue upload.');
    }
    return null;
  }

  private defer(client: Client, upload: Upload, cooperative: boolean) {
    const queue = this.pending.get(client) ?? [];
    const prior = queue.at(-1)?.ready;
    const owns = () => this.pending.get(client)?.[0] === upload;
    const parse = async () => {
      if (!owns()) return null;
      await uploadTurn();
      if (!owns()) return null;
      try {
        const payload = cooperative
          ? await parseUploadJson(upload.chunks, owns)
          : JSON.parse(upload.chunks.join(''));
        return owns() ? this.commit(client, upload, payload) : null;
      } catch (error) {
        return this.reject(client, upload, error);
      }
    };
    // Only completed frames wait in order. New chunks and queue controls
    // remain independent, and a failed parse cannot poison its successor.
    this.uploads.delete(client);
    this.pending.set(client, queue);
    queue.push(upload);
    upload.ready = prior ? prior.then(parse, parse) : parse();
    return upload.ready;
  }

  receive(client: Client, data: any): QueuePayload | Promise<QueuePayload | null> | null {
    if (data?.type === 'queue_upload_start') {
      this.start(client, data);
      return null;
    }
    if (data?.type === 'queue_upload_abort') {
      this.transfers(client).some(upload => this.retire(client, upload, 'abort', data));
      return null;
    }
    const upload = this.uploads.get(client);
    if (!upload || !owner('frame', upload, upload, data)) return null;
    try {
      if (data.type === 'queue_upload_chunk') {
        const part = typeof data.text === 'string' ? data.text : '';
        frame(upload, 'chunk', ordinal(data.index), part);
        upload.chunks.push(part);
        return null;
      }
      if (data.type !== 'queue_upload_end') return null;
      const action = frame(upload, 'end', ordinal(data.chunks), '', this.pending.get(client)?.length);
      if (action !== 2) return this.defer(client, upload, action === 10);
      return this.commit(client, upload, JSON.parse(upload.chunks.join('')));
    } catch (error) {
      return this.reject(client, upload, error);
    }
  }
}

const outcomes = { accepted: 1, rejected: 2, canceled: 3 } as const;
type Outcome = keyof typeof outcomes;
type Receipt = { outcome: Outcome; timer: ReturnType<typeof setTimeout> };

// A direct batch and the start of a chunked batch share cancellation
// receipts. Socket identity and timer handles never leave the host.
export function queueBatchOutcomes<Client extends object>() {
  const entries = new Map<Client, Map<string, Receipt>>();
  function get(client: Client, id: string) {
    return entries.get(client)?.get(id)?.outcome;
  }
  function forget(client: Client, id: string, expected?: Receipt) {
    const map = entries.get(client);
    const prior = map?.get(id);
    if (!map || !prior) return;
    const action = generationRules().uploadOutcome(3, outcomes[prior.outcome], +(!expected || expected === prior), map.size);
    if (!action) return;
    clearTimeout(prior.timer);
    map.delete(id);
    if (action === 2) entries.delete(client);
  }
  function begin(client: Client, id: string) {
    const previous = get(client, id);
    const action = generationRules().uploadOutcome(1, previous ? outcomes[previous] : 0, 0, 0);
    if (action === 2) forget(client, id);
    return action !== 0;
  }
  function remember(client: Client, id: string, outcome: Outcome) {
    let map = entries.get(client);
    const prior = map?.get(id);
    const duration = generationRules().uploadOutcome(2, prior ? outcomes[prior.outcome] : 0,
      +(prior?.outcome === outcome), map?.size ?? 0);
    if (!duration) return;
    if (!map) entries.set(client, map = new Map());
    if (prior) clearTimeout(prior.timer);
    const receipt: Receipt = { outcome, timer: setTimeout(() => forget(client, id, receipt), duration) };
    map.set(id, receipt);
  }
  function discard(client: Client) {
    const map = entries.get(client);
    if (!map) return;
    for (const receipt of map.values()) clearTimeout(receipt.timer);
    entries.delete(client);
  }
  return { get, begin, forget, remember, discard };
}
