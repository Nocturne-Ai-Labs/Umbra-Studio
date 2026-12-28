import { lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { mediaFileRevision } from '../mediaFileRevision';
import { runBlood } from './BloodSession';
import { generationRules } from './GenerationRules';

function loadLimits() {
  const { continuityLimits: limit } = generationRules();
  return { width: limit(0, 0), maxClips: limit(1, 0), parallel: limit(3, 0), timeout: limit(4, 0) };
}

let limits: ReturnType<typeof loadLimits> | undefined;
export function continuityLimits() {
  return limits ??= Object.freeze(loadLimits());
}

export function continuityResponseCapacity(bytes: number) {
  return generationRules().continuityLimits(2, bytes);
}

// Validate both route IDs synchronously, before contacting managed ComfyUI.
let address: number | undefined;
function checkRequest(mode: number, session: string, selected = '') {
  const rules = generationRules();
  const { width } = continuityLimits();
  address ??= rules.blood_alloc(width * 2, 16);
  const bytes = new Uint8Array(rules.memory.buffer, address, width * 2);
  function put(at: number, value: string) {
    if (typeof value !== 'string' || value.length > width) return 0;
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i);
      if (code > 127) return 0;
      bytes[at + i] = code;
    }
    return value.length;
  }
  return !!rules.continuityRequest(mode, address, put(0, session), address + width, put(width, selected));
}

export function isH3ContinuityId(value: string): boolean {
  return checkRequest(0, value);
}

export function validContinuityRequest(session: string, selected?: string) {
  return checkRequest(selected === undefined ? 1 : 2, session, selected);
}

type Candidate = { index: number; token: string; video: string; client: string };
type Permission = { token: string; revision: string };
type Preview = { index: number; filename: string; thumbnailUrl: string | null };
type Options = {
  session: string; appRoot: string; outputRoot: string;
  canReadThumbnailPath(path: string): Promise<boolean>;
};

// Permission depends on the live server request. Use Studio's shared Bun
// revision spelling so the thumbnail cache matches other Gallery clients.
async function authorize(rows: Candidate[], options: Options) {
  const denied = { token: '', revision: '' };
  const permissions = Array<Permission>(rows.length).fill(denied);
  let next = 0;
  const width = Math.min(continuityLimits().parallel, rows.length);
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < rows.length) {
      const i = next++;
      const { token, client, video } = rows[i];
      if (!token) continue;
      try {
        const revision = mediaFileRevision(await lstat(video));
        if (await options.canReadThumbnailPath(client)) permissions[i] = { token, revision };
      } catch { /* An unavailable preview affects only this clip. */ }
    }
  }));
  return permissions;
}

export async function continuityPreviews(options: Options, clips: unknown[]) {
  const { width, maxClips } = continuityLimits();
  const field = (value: unknown) => typeof value === 'string' && value.length <= width ? value : '';
  // Keep opaque JSON on the HTTP side. A malformed field becomes empty, so
  // invalid rows count against the input window without losing their index.
  const rows = clips.slice(0, maxClips).map(item => {
    const row = item as Record<string, unknown> | null;
    return { session: field(row?.session), clip_id: field(row?.clip_id), status: field(row?.status) };
  });
  const request = { session: options.session, appRoot: resolve(options.appRoot), outputRoot: resolve(options.outputRoot), rows };
  const proposals = await runBlood<Candidate[]>('h3-session', { ...request, action: 'inspect' });
  if (!proposals.length) return [];
  const permissions = await authorize(proposals, options);
  // All authorizations must settle before any earlier snapshot is confirmed.
  const previews = await runBlood<Preview[]>('h3-session', { ...request, action: 'confirm', permissions });
  return previews.map(({ index, filename, thumbnailUrl }) => {
    const { output_path: _privatePath, ...clip } = clips[index] as Record<string, unknown>;
    return { ...clip, filename, thumbnailUrl };
  });
}
