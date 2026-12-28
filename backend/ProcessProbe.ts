import { execFile } from 'node:child_process';

// Read-only service discovery runs outside the request thread. Timeouts,
// missing tools and non-zero exits never supply evidence of ownership.
export function probeOutput(
  command: 'powershell' | 'ps' | 'lsof',
  args: string[],
  timeout = 3000,
): Promise<string | null> {
  return new Promise(resolve => {
    execFile(command, args, {
      encoding: 'utf8', windowsHide: true, shell: false, timeout,
      maxBuffer: 4 * 1024 * 1024,
    }, (error, output) => resolve(error || typeof output !== 'string' ? null : output));
  });
}

export function positivePids(output: string | null): number[] {
  if (!output) return [];
  const rows = output.trim().split(/\s+/);
  if (rows.some(row => !/^[1-9]\d*$/.test(row))) return [];
  const pids = rows.map(Number);
  // A malformed second listener must not turn a shared port into a single owner.
  return pids.every(pid => Number.isSafeInteger(pid) && pid <= 0x7fffffff) ? [...new Set(pids)] : [];
}
