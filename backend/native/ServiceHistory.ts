import { runBlood } from './BloodSession';

export type InpaintHistoryLabel = 'inpaint' | 'control preprocessor' | 'layer upscale' | 'background removal';

type Settings = {
  prompt: string;
  label: InpaintHistoryLabel | 'upscale';
  getBaseUrl: () => string;
  isCanceled: () => boolean;
  onHistory?: () => void;
  pollMs?: number;
  queueMs?: number;
  graceMs?: number;
};

type Phase = 'history' | 'confirm' | 'queue' | 'deadline';
type Observation = {
  action: 'wait' | 'queue' | 'confirm' | 'settled' | 'missing' | 'outage' | 'timeout';
  clock: { healthyAt: number; queueAt: number | null; missingAt: number | null; lastError: string };
  outputs: { filename: string; subfolder: string; type: string; fullpath: string }[];
  detail: string;
  code: string;
  delay: number;
  deadline: number;
};

const transport = {
  now: () => performance.now(),
  sleep: (ms: number) => Bun.sleep(ms),
  get: (url: string) => fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(15_000) }),
};

// Keep history graphs off the JavaScript heap. Blood selects the next query
// and evaluates the grace period, including a final history read on absence.
export async function waitForServiceHistory(options: Settings, io = transport) {
  const { label, prompt, pollMs, queueMs, graceMs, isCanceled } = options;
  const started = io.now();
  const elapsed = () => Math.max(0, Math.floor(io.now() - started));
  // Stopping an upscale does not settle its outstanding Comfy prompt. The
  // job owner still needs to know when its staged inputs may be removed.
  const checkCanceled = () => {
    if (label !== 'upscale' && isCanceled()) throw new Error(label + ' canceled.');
  };
  let phase: Phase = 'history';
  let clock: Observation['clock'] | undefined;
  for (;;) {
    checkCanceled();
    let body = '', problem = '';
    if (phase !== 'deadline') {
      if (phase === 'history') options.onHistory?.();
      try {
        const route = phase === 'queue' ? '/queue' : '/history/' + encodeURIComponent(prompt);
        const response = await io.get(options.getBaseUrl() + route);
        if (response.ok) body = await response.text();
        else {
          problem = phase === 'queue' ? 'ComfyUI queue returned ' + response.status + '.'
            : phase === 'confirm' && label === 'upscale' ? 'ComfyUI history returned ' + response.status + '.'
            : (response.status + ' ' + response.statusText).trim();
          await response.body?.cancel().catch(() => {});
        }
      } catch (cause) {
        problem = (cause instanceof Error ? cause.message : String(cause)) || 'ComfyUI request failed';
      }
    }
    checkCanceled();
    const reply: Observation = await runBlood<Observation>('service-history', {
      label, prompt, pollMs, queueMs, graceMs, phase, clock, elapsed: elapsed(), body, problem, canceled: isCanceled(),
    });
    checkCanceled();
    clock = reply.clock;
    switch (reply.action) {
      case 'queue': case 'confirm':
        phase = reply.action;
        break;
      case 'wait':
        await io.sleep(reply.delay);
        phase = elapsed() >= reply.deadline ? 'deadline' : 'history';
        break;
      case 'settled':
        return { outputs: reply.outputs, executionError: reply.detail };
      default: {
        const error = new Error(reply.detail || 'Unexpected ComfyUI history response.');
        throw reply.code ? Object.assign(error, { code: reply.code }) : error;
      }
    }
  }
}
