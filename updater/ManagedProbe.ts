import { inspectionRules } from './ManagedPolicy';
import { execFile } from 'node:child_process';

type Probe = { status: number | null; stdout: string; stderr: string; error?: unknown };

// Timeouts and output overflow must be a hold, never positive evidence.
export function managedProbe(command: string, args: string[], input?: string): Promise<Probe> {
  return new Promise(resolve => {
    const child = execFile(command, args, {
      encoding: 'utf8', windowsHide: true, timeout: 5000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024,
    }, (error, stdout, stderr) => {
      resolve({ status: error ? typeof error.code === 'number' ? error.code : null : 0, stdout, stderr, error });
    });
    child.stdin?.on('error', () => { /* A failed or timed-out probe can close its input first. */ });
    child.stdin?.end(input);
  });
}

// At most three active probes per inspection. Each worker processes one
// feature's Git and Python observations sequentially, preserving output order.
export async function collectManagedEvidence<T, R>(items: T[], visit: (item: T) => Promise<R>) {
  const result: R[] = new Array(items.length);
  const api = inspectionRules();
  const count = items.length;
  const workers = api ? api.managedSchedule(0, count, 0, 0) : Math.min(count, 3);
  let next = 0, stopped = false;
  await Promise.all(Array.from({ length: workers }, async () => {
    for (;;) {
      const ticket = api ? api.managedSchedule(1, count, next, +stopped) : !stopped && next < count ? next + 1 : 0;
      if (!ticket) return;
      next = ticket;
      const i = ticket - 1;
      try { result[i] = await visit(items[i]); }
      catch (error) {
        // Let in-flight probes finish but stop scheduling stale observations.
        stopped = true;
        throw error;
      }
    }
  }));
  return result;
}
