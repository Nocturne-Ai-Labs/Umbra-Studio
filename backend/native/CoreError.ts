const statuses = { request: 400, forbidden: 403, missing: 404, conflict: 409, large: 413, damaged: 409, busy: 503, io: 500 };

export class CoreError extends Error {
  constructor(message: string, readonly status = 500) { super(message); }
}

export function bloodStatus(code: string) {
  return Object.hasOwn(statuses, code) ? statuses[code as keyof typeof statuses] : 500;
}

export function decodeBlood<T>(output: string): T {
  return checkBloodReply<T>(JSON.parse(output));
}

export function checkBloodReply<T>(result: unknown): T {
  if (result && typeof result === 'object' && 'error' in result && typeof result.error === 'string') {
    const code = 'code' in result && typeof result.code === 'string' ? result.code : '';
    throw new CoreError(result.error, bloodStatus(code));
  }
  return result as T;
}
