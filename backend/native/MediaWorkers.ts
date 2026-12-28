import type { ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { stat } from 'node:fs/promises';
import { mediaFileRevision } from '../mediaFileRevision';
import { generationRules } from './GenerationRules';

const workers = { ffprobe: 0, ffmpeg: 1, detector: 2 };
type Worker = keyof typeof workers;

export function mediaQueue(kind: 'ffprobe' | 'detector'): [number, number] {
  const rules = generationRules();
  return [rules.mediaWorkerLimit(workers[kind], 0), rules.mediaWorkerLimit(workers[kind], 1)];
}

export function mediaBudget(kind: 'ffprobe' | 'detector') {
  const rules = generationRules();
  return { maxBytes: rules.mediaWorkerLimit(workers[kind], 2), timeoutMs: rules.mediaWorkerLimit(workers[kind], 3) };
}

const stale = ['', 'Video changed before metadata probing', 'Video changed during metadata probing',
  'Image changed before body-part detection.', 'Image changed during body-part detection.'];
export async function verifyMediaSource(path: string, revision: string, kind: 'ffprobe' | 'detector', phase: 'before' | 'after') {
  const current = mediaFileRevision(await stat(path));
  const issue = generationRules().mediaProbeRevision(workers[kind], +(phase === 'after'), +(revision === current));
  if (issue) throw new Error(stale[issue]);
}

type Budget = { maxBytes: number; timeoutMs: number; signal?: AbortSignal };
const errors = {
  ffprobe: ['Video metadata exceeded the output size limit', 'Timed out while reading video metadata', 'read video metadata'],
  ffmpeg: ['Video preview exceeded the output size limit', 'Timed out while generating video preview', 'generate video preview'],
  detector: ['Censor segmentation output exceeded its size limit.', 'Body-part detection timed out.', ''],
};

export function mediaSpawnError(command: Worker, error: Error) {
  if (command !== 'detector' && (error as NodeJS.ErrnoException).code === 'ENOENT') {
    error.message = command + ' is unavailable. Open Umbra Setup > Guided setup > Ready or Umbra Setup > Tools and install / repair media tools.';
  }
  return error;
}
const malformed = 'Body-part detector returned invalid output.';

// The child must already belong to this caller. Reject a failed spawn
// immediately, but retain an occupied decode slot through kill and close.
export function collectMediaOutput(command: Worker, child: ChildProcess, options: Budget): Promise<Buffer | null> {
  const rules = generationRules();
  const kind = workers[command];
  const tail = rules.mediaWorkerLimit(kind, 4);
  return new Promise((resolve, reject) => {
    let chunks: Buffer[] = [];
    let bytes = 0;
    let detail = '';
    let state = 0;
    let failure: Error | undefined;
    const decoder = new StringDecoder('utf8');
    const decide = (event: number, ok = false, total = bytes) =>
      rules.mediaWorkerEvent(kind, event, state, total, options.maxBytes, +ok);
    const finish = (error?: Error, output: Buffer | null = null) => {
      state = 2;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      chunks = [];
      if (error) reject(error); else resolve(output);
    };
    const stop = (action: number, error?: Error) => {
      if (!action) return;
      if (action === 7) return finish(error);
      state = 1;
      failure = error || new Error(action === 5 ? 'Media processing cancelled.' : errors[command][action - 3]);
      clearTimeout(timer);
      chunks = [];
      try { child.kill('SIGKILL'); } catch { /* A subsequent close still owns this slot. */ }
    };
    const abort = () => stop(decide(4));
    const timer = setTimeout(() => stop(decide(3)), options.timeoutMs);
    child.stdout?.on('data', (value: Buffer | string) => {
      if (state !== 0) return;
      const length = Buffer.byteLength(value);
      const action = decide(1, false, bytes + length);
      if (action !== 1) return stop(action);
      chunks.push(Buffer.isBuffer(value) ? value : Buffer.from(value));
      bytes += length;
    });
    child.stderr?.on('data', (value: Buffer | string) => {
      if (decide(2) !== 2) return;
      const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
      detail = (detail + decoder.write(chunk)).slice(-tail);
    });
    const streamError = (error: Error) => stop(decide(5, true), error);
    child.stdout?.on('error', streamError);
    child.stderr?.on('error', streamError);
    child.on('error', error => stop(decide(5, !!child.pid), mediaSpawnError(command, error)));
    child.on('close', code => {
      switch (decide(6, code === 0)) {
        case 8: return finish(failure);
        case 9: {
          const message = (detail + decoder.end()).slice(-tail).trim();
          const reason = command === 'detector' ? 'Body-part detector exited with code ' + code + '.'
            : 'Failed to ' + errors[command][2] + ' (exit ' + (code ?? 'unknown') + ')';
          return finish(new Error(message || reason));
        }
        case 10: return finish();
        case 11: return finish(undefined, Buffer.concat(chunks, bytes));
        case 12: return finish(new Error(malformed));
      }
    });
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) abort();
  });
}

export function parseDetectorReply(output: Buffer | null) {
  let value: any;
  try { value = output && JSON.parse(output.toString('utf8')); } catch { /* Validate the envelope before exposing any results. */ }
  if (generationRules().mediaWorkerEvent(workers.detector, 7, 0, 0, 0, +Array.isArray(value?.detections))) throw new Error(malformed);
  return value as unknown;
}

let fieldPointer: number | undefined;
function probeField(field: number, key: string) {
  if (!key || key.length > 32) return false;
  const api = generationRules();
  fieldPointer ??= api.blood_alloc(64, 16);
  const data = new Uint16Array(api.memory.buffer, fieldPointer, key.length);
  for (let i = 0; i < key.length; i++) data[i] = key.charCodeAt(i);
  return !!api.mediaProbeField(fieldPointer, key.length, field);
}
export const videoMetadataExtension = (extension: string) => probeField(0, extension);

export function videoProbeFields(raw: string) {
  const payload = JSON.parse(raw);
  const stream = payload.streams?.[0];
  const api = generationRules();
  const width = api.mediaProbeDimension(Number(stream?.width));
  const height = api.mediaProbeDimension(Number(stream?.height));
  const tags = payload.format?.tags || {};
  const comment = String(tags.comment ?? tags.COMMENT ?? '').trim();
  const chunks: Record<string, string> = {};
  for (const [key, value] of Object.entries(tags)) {
    if (typeof value !== 'string') continue;
    const normalized = key.toLowerCase();
    if (probeField(1, normalized)) chunks[normalized] = value;
  }
  const dimensions = { ...(width < 0 ? {} : { width }), ...(height < 0 ? {} : { height }) };
  return { comment, chunks, dimensions };
}

// Only malformed JSON comments use this buffer. Reuse and scrub bounded
// UTF-16 storage while returning slices of the caller's original text.
let commentPointer: number | undefined;
let capacity = 0;
export function videoCommentFields(comment: string) {
  const size = comment.length;
  if (!size || size > 2 * 1024 * 1024) return {};
  const api = generationRules();
  if (commentPointer === undefined || capacity < size) {
    capacity = 2 ** Math.ceil(Math.log2(Math.max(size, 512)));
    commentPointer = api.blood_alloc(capacity * 2 + 32, 16);
  }
  const spans = new Uint32Array(api.memory.buffer, commentPointer, 6);
  const units = new Uint16Array(api.memory.buffer, commentPointer + 32, size);
  try {
    // Copy UTF-16 code units directly, including any unpaired surrogates.
    const bytes = Buffer.from(units.buffer, units.byteOffset, units.byteLength);
    if (bytes.write(comment, 0, bytes.length, 'utf16le') !== bytes.length) return {};
    if (!api.mediaCommentSpan(commentPointer + 32, size, commentPointer, 6)) return {};
    return {
      positive_prompt: comment.slice(spans[0], spans[1]),
      negative_prompt: comment.slice(spans[2], spans[3]),
      parameters: comment.slice(spans[4], spans[5]),
    };
  } finally {
    units.fill(0);
    spans.fill(0);
  }
}
