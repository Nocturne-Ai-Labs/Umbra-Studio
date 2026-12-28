import { closeBloodLane, runBlood } from '../backend/native/BloodSession';
import { UMBRA_LAUNCH_READY_TIMEOUT_MS } from './umbraRuntimeLaunch';
import type { UmbraRuntimeStatus } from './umbraRuntimeHealth';

type ProcessState = 'running' | 'exited' | 'unknown' | 'canceled';
type Decision = 'wait' | 'warn' | 'ready' | 'retry' | 'refuse' | 'cancel';
type Start = {
  sourceRoot: string;
  serverPid?: number;
  launcherPid?: number;
  attempt?: string;
  signal?: AbortSignal;
  inspect: () => Promise<UmbraRuntimeStatus>;
  processState: () => ProcessState;
  warning: () => void;
  clock?: () => number;
  sleep?: (duration: number) => Promise<unknown>;
};

// The visible terminal on Windows is a different process from the web
// launcher. Its child inherits a per-attempt ID. The web launcher itself
// knows the exact server child and checks both PIDs. Neither sends signals.
export async function superviseUmbraLaunch(start: Start): Promise<Decision> {
  const clock = start.clock ?? (() => performance.now());
  const sleep = start.sleep ?? (duration => Bun.sleep(duration));
  const began = clock();
  const lane = 'launch-' + crypto.randomUUID();
  let warned = false;
  let previous = '';
  let decision: Decision = 'wait';
  try {
    while (!start.signal?.aborted) {
      const status = await start.inspect();
      if (start.signal?.aborted) return 'cancel';
      const facts = {
        processState: start.processState(), health: status.retryable ? 'unknown' : status.health,
        ready: status.ready, server: status.serverPid || 0, parent: status.launcherPid || 0,
        expectedServer: start.serverPid || 0, expectedParent: start.launcherPid || 0,
        attempt: status.launchAttempt || '', expectedAttempt: start.attempt || '',
        slow: clock() - began >= UMBRA_LAUNCH_READY_TIMEOUT_MS,
      };
      const key = JSON.stringify(facts);
      if (key !== previous) {
        previous = key;
        try {
          decision = await runBlood<Decision>('launch-watch', facts, { sourceRoot: start.sourceRoot, lane, timeoutMs: 3000 });
        } catch {
          // A bootstrap worker can outlive an older or damaged installation.
          // It may observe a verified startup, but cannot authorize a retry.
          const matches = facts.expectedServer
            ? facts.server === facts.expectedServer && facts.parent === facts.expectedParent
            : facts.expectedAttempt && facts.attempt === facts.expectedAttempt;
          if (facts.processState !== 'running' || facts.health === 'foreign') return 'refuse';
          decision = facts.ready
            ? facts.health === 'owned' && facts.server && facts.parent && facts.server !== facts.parent && matches ? 'ready' : 'refuse'
            : facts.slow ? 'warn' : 'wait';
        }
      }
      if (start.signal?.aborted) return 'cancel';
      if (decision !== 'wait' && decision !== 'warn') {
        if (decision === 'ready' && start.processState() !== 'running') return 'refuse';
        if (decision === 'retry' && start.processState() !== 'exited') return 'refuse';
        return decision;
      }
      if (decision === 'warn' && !warned) {
        warned = true;
        start.warning();
      }
      await sleep(warned ? 1500 : 350);
    }
    return 'cancel';
  } finally {
    await closeBloodLane('launch-watch', lane, start.sourceRoot);
  }
}
