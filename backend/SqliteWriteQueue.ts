import { CoreError } from './native/CoreError';

export function isSqliteBusy(error: unknown): boolean {
  if (error instanceof CoreError) return error.status === 503;
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  return /^SQLITE_(BUSY|LOCKED)(_|$)/.test(String(error.code));
}
