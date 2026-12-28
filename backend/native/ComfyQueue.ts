import { ComfyPromptActivity } from '../ComfyPromptActivity';
import { runBlood } from './BloodSession';

type Action = 'drain' | 'history' | 'outputs';
type Output = Record<string, unknown>;
type Observation = {
  state: 'wait' | 'hold' | 'drained' | 'complete' | 'failed' | 'missing';
  heartbeat: boolean; healthyAt: number; heartbeatAt: number; delay: number;
  detail: string; outputs: Output[];
};

export interface ComfyQueueTarget {
  prompt: string;
  getBaseUrl: () => string | Promise<string>;
  signal?: AbortSignal;
}

// Send the original response to the parser. Large workflow graphs embedded
// in history never need to become JavaScript objects on the HTTP thread.
async function observe(action: Action, target: ComfyQueueTarget, started: number, prior?: Observation) {
  const { prompt, signal } = target;
  signal?.throwIfAborted();
  const draining = action === 'drain';
  let body = '';
  let error = prior?.detail ?? '';
  try {
    const route = draining ? '/queue' : '/history/' + encodeURIComponent(prompt);
    const baseUrl = await target.getBaseUrl();
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(draining ? 15_000 : 3_000);
    const response = await fetch(baseUrl + route, {
      redirect: 'error', cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (response.ok) body = await response.text();
    else {
      error = draining ? 'Unable to read ComfyUI queue (' + response.status + ').'
        : (response.status + ' ' + response.statusText).trim();
      await response.body?.cancel().catch(() => {});
    }
  } catch (cause) {
    signal?.throwIfAborted();
    error = cause instanceof Error ? cause.message : String(cause);
  }
  signal?.throwIfAborted();
  const elapsed = Math.max(0, Math.floor(performance.now() - started));
  const reply = await runBlood<Observation>('comfy-queue', {
    action, prompt, body, error, elapsed, healthyAt: prior?.healthyAt, heartbeatAt: prior?.heartbeatAt,
  }, { lane: draining ? 'drain' : 'history' });
  signal?.throwIfAborted();
  return reply;
}

export async function waitForComfyPromptDrain(target: ComfyQueueTarget & {
  activity: ComfyPromptActivity;
  onHeartbeat: () => void;
  checkCanceled: () => void;
  onHold: () => void;
}) {
  const start = performance.now();
  let reply: Observation | undefined;
  while (true) {
    target.checkCanceled();
    const revision = target.activity.revision;
    try {
      reply = await observe('drain', target, start, reply);
    } catch (cause) {
      target.checkCanceled();
      target.signal?.throwIfAborted();
      // A lost parser or an over-limit response cannot authorize dispatch.
      target.onHold();
      throw cause;
    }
    target.checkCanceled();
    if (reply.state === 'drained') return;
    if (reply.state !== 'wait') {
      target.onHold();
      throw new Error(reply.detail + ' The queue is paused. Check ComfyUI before resuming.');
    }
    if (reply.heartbeat) {
      try { target.onHeartbeat(); } catch { /* best effort */ }
    }
    await target.activity.wait(revision, target.signal);
  }
}

async function waitForRecord(action: 'history' | 'outputs', target: ComfyQueueTarget) {
  const start = performance.now();
  let reply: Observation | undefined;
  do {
    reply = await observe(action, target, start, reply);
    if (reply.state !== 'wait') return reply;
    await Bun.sleep(reply.delay);
  } while (true);
}

export async function waitForComfyHistory(target: ComfyQueueTarget) {
  const result = await waitForRecord('history', target);
  if (result.state !== 'complete') return { success: false, error: result.detail, outputs: [] };
  // Outputs usually arrive in the same history response as completion.
  // Only poll again for backends that publish media at a later point.
  const media = result.outputs.length ? result : await waitForRecord('outputs', target);
  return { success: true, error: media.detail, outputs: media.outputs };
}
