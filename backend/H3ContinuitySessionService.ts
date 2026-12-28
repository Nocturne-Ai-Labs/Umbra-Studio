import { continuityLimits, continuityPreviews, continuityResponseCapacity, validContinuityRequest } from './native/H3Continuity';
import { parseByteJson } from './native/UploadJson';

export { isH3ContinuityId } from './native/H3Continuity';

export class H3ContinuitySessionError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function readBoundedJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error('Empty ComfyUI continuity response.');
  const reader = response.body.getReader();
  let bytes = Buffer.alloc(0);
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const end = total + value.byteLength;
      if (end > bytes.length) {
        const capacity = continuityResponseCapacity(end);
        if (!capacity) {
          void reader.cancel().catch(() => {});
          throw new Error('ComfyUI continuity response is too large.');
        }
        const next = Buffer.allocUnsafe(capacity);
        next.set(bytes.subarray(0, total));
        bytes = next;
      }
      bytes.set(value, total);
      total = end;
    }
  } finally {
    reader.releaseLock();
  }
  if (total >= 1024 * 1024) return parseByteJson([bytes], total, 'request');
  return JSON.parse(bytes.toString('utf8', 0, total));
}

export interface H3ContinuitySessionOptions {
  session: string;
  selected?: string;
  comfyBaseUrl: string;
  outputRoot: string;
  appRoot: string;
  canReadThumbnailPath: (path: string) => Promise<boolean>;
  fetchImpl?: typeof fetch;
}

export async function getH3ContinuitySession(options: H3ContinuitySessionOptions): Promise<Record<string, unknown>> {
  if (!validContinuityRequest(options.session, options.selected)) {
    throw new H3ContinuitySessionError('Invalid continuity session or selected checkpoint ID.', 400);
  }
  const target = new URL(`/df_h3_continuity/session/${encodeURIComponent(options.session)}`, options.comfyBaseUrl);
  if (options.selected) target.searchParams.set('selected', options.selected);
  let response: Response;
  try {
    response = await (options.fetchImpl || fetch)(target, {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(continuityLimits().timeout),
    });
  } catch {
    throw new H3ContinuitySessionError('Managed ComfyUI continuity session is unavailable.', 502);
  }
  let payload: unknown;
  try { payload = await readBoundedJson(response); }
  catch { throw new H3ContinuitySessionError('Invalid managed ComfyUI continuity response.', 502); }
  const data = payload as Record<string, unknown> | null;
  if (!response.ok || !Array.isArray(data?.clips)) {
    throw new H3ContinuitySessionError('Managed ComfyUI continuity session is unavailable.', 502);
  }
  return { ...data, clips: await continuityPreviews(options, data.clips) };
}
