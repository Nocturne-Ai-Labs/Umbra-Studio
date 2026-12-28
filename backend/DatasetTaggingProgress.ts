import { basename } from 'node:path';
import { generationRules } from './native/GenerationRules';

type CaptionProgress = { total: number; completed: number; failed: number; filename: string; phase: string };
type Sample = Pick<CaptionProgress, 'completed' | 'failed' | 'filename'>;

export function createCaptionJobs() {
  const active = new Map<string, CaptionProgress>();
  return {
    get: (id: string) => active.get(id),
    begin(candidate: unknown, total: number, preserve: boolean, natural: boolean) {
      const id = typeof candidate === 'string' && /^[0-9a-f-]{36}$/i.test(candidate) ? candidate : '';
      const { captionBatch, captionCounter } = generationRules();
      const mode = captionBatch(+!!id | (+active.has(id) << 1) | (+preserve << 2) | (+natural << 3), active.size);
      if (mode === 409 || mode === 429) return {
        status: mode, error: mode === 409 ? 'Caption job is already running' : 'Too many caption jobs. Try again shortly.',
      } as const;
      const progress: CaptionProgress = {
        total, completed: 0, failed: 0, filename: '', phase: mode === 1 ? 'Saving captions' : 'Loading model',
      };
      if (id) active.set(id, progress);
      let released = false;
      return {
        status: 200, mode, progress,
        release() {
          // Anonymous jobs have no map entry to revoke on completion.
          released = true;
          if (id && active.get(id) === progress) active.delete(id);
        },
        onProgress(entry: Sample) {
          if (released || (id && active.get(id) !== progress)) return;
          const completed = captionCounter(0, total, entry.completed, entry.failed, progress.completed);
          if (completed < 0) return;
          progress.phase = 'Tagging';
          progress.completed = completed;
          progress.failed = captionCounter(1, total, completed, entry.failed, 0);
          progress.filename = typeof entry.filename === 'string' ? basename(entry.filename) : '';
        },
      } as const;
    },
  };
}

export function captionProgressReader(callback?: (progress: Sample) => void) {
  let pending = '', overflow = false;
  return (chunk: string) => {
    if (!callback) return;
    for (let at = 0; at < chunk.length;) {
      const end = chunk.indexOf('\n', at), last = end < 0 ? chunk.length : end;
      if (!overflow && pending.length + last - at <= 65537) pending += chunk.slice(at, last);
      else overflow = true;
      if (end < 0) return;
      const line = pending.endsWith('\r') ? pending.slice(0, -1) : pending;
      const accepted = !overflow && line.length <= 65536 && line.startsWith('UMBRA_PROGRESS ');
      pending = '';
      overflow = false;
      at = end + 1;
      if (!accepted) continue;
      try {
        const value = JSON.parse(line.slice(15));
        if (typeof value?.completed === 'number' && typeof value.failed === 'number'
          && generationRules().captionCounter(0, Number.MAX_SAFE_INTEGER, value.completed, value.failed, 0) >= 0) callback(value);
      } catch { /* Other helper output is not progress. */ }
    }
  };
}
