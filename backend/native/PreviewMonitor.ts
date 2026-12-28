import { generationRules } from './GenerationRules';
import { previewAction, previewDataUrl, previewPayload } from './Preview';

type Generation = {
  mediaType?: string;
  outputMode?: string;
  video?: { family?: string; minimaxH3?: { director?: { imageInpaint?: boolean } } };
};
type MediaType = 'image' | 'video' | '';
const media = ['', 'image', 'video'] as const;
let modePointer: number | undefined;
export function previewMediaType(generation?: Generation): MediaType {
  const api = generationRules();
  const mode = typeof generation?.outputMode === 'string' && generation.outputMode.length === 7 ? generation.outputMode : '';
  modePointer ??= api.blood_alloc(16, 16);
  const chars = new Uint16Array(api.memory.buffer, modePointer, mode.length);
  for (let i = 0; i < mode.length; i++) chars[i] = mode.charCodeAt(i);
  const kind = generation?.mediaType;
  return media[api.previewGeneration(modePointer, mode.length, kind === 'image' ? 1 : kind === 'video' ? 2 : 0,
    +(generation?.video?.family === 'minimax_h3'), +!!generation?.video?.minimaxH3?.director?.imageInpaint)];
}

type MonitorTask = {
  abortController: AbortController; canceled: boolean; activePromptIndex: number;
  prompts: readonly string[]; promptIds: readonly string[];
  removedPromptIndices: ReadonlySet<number>; interruptedPromptIndices: ReadonlySet<number>;
  previewWs: WebSocket | null; previewMonitorClosed: boolean;
  previewReconnectTimer: ReturnType<typeof setTimeout> | null;
  previewReconnectAttempts: number;
  previewProgressSignatures: Map<string, string>;
  comfyActivity: { notify(): void };
};
type Hooks = {
  current(): boolean;
  targetCurrent(): boolean;
  endpoint(): Promise<string>;
  socket(url: string): WebSocket;
  schedule(run: () => void, delayMs: number): ReturnType<typeof setTimeout>;
  restart(): void;
  mediaType(index: number): MediaType;
  privacy(prompt: string): string;
  log(event: string, details: Record<string, unknown>): void;
  progress(payload: Record<string, unknown>): void;
  send(payload: Record<string, unknown>): void;
};

const text = (id: unknown) => String(id || '').trim();
const attempts = new WeakMap<MonitorTask, object>();
const progressKey = (request: string, index: number, id: string) => request + ':' + index + ':' + id;

function readProgress(last: string | undefined) {
  if (!last) return [NaN, NaN];
  const split = last.indexOf(':');
  return [Number(last.slice(0, split)), Number(last.slice(split + 1))];
}

export function previewProgress(data: any, last?: string) {
  const fields = [data.value, data.step, data.progress, data.current_step, data.data?.value, data.detail?.value,
    data.max, data.maxStep, data.progressMax, data.total, data.total_steps, data.data?.max, data.detail?.max];
  let mask = 0;
  for (let i = 0; i < fields.length; i++) {
    // A final null is a numeric zero in the legacy nullish-coalescing chain.
    if (fields[i] != null || (i === 5 || i === 12) && fields[i] === null) mask |= 1 << i;
  }
  if (!mask) return;
  const api = generationRules();
  const selected = api.previewProgress(mask, 0, 0, 0, 0);
  if (!selected) return;
  const value = Number(fields[(selected & 15) - 1]);
  const limit = Number(fields[(selected >>> 4) - 1]);
  const [prior, priorMax] = readProgress(last);
  if (!api.previewProgress(0, value, limit, prior, priorMax)) return;
  return { step: api.previewStep(value), maxStep: api.previewStep(limit) };
}

function cancelTimer(task: MonitorTask) {
  const timer = task.previewReconnectTimer;
  task.previewReconnectTimer = null;
  if (timer) clearTimeout(timer);
}

export function closePreviewMonitor(task: MonitorTask) {
  attempts.delete(task);
  task.previewMonitorClosed = true;
  cancelTimer(task);
  const ws = task.previewWs;
  task.previewWs = null;
  try { ws?.close(); } catch { /* Best effort, cleanup must continue. */ }
}

export async function openPreviewMonitor(requestId: string, task: MonitorTask, host: Hooks) {
  const api = generationRules();
  const attempt = {};
  const state = (stage: number, current = false, timer = !!task.previewReconnectTimer) =>
    api.previewMonitorState(stage, +host.current(), +task.previewMonitorClosed, +task.canceled,
      +task.abortController.signal.aborted, +!!task.previewWs, +current, +host.targetCurrent(),
      +timer, task.previewReconnectAttempts);
  const start = state(0);
  if (!start) return;
  if (start === 2) cancelTimer(task);
  attempts.set(task, attempt);
  const ownsAttempt = () => attempts.get(task) === attempt;
  let url: string;
  try {
    const target = new URL(await host.endpoint());
    if (!ownsAttempt() || !state(0)) return;
    target.protocol = target.protocol === 'https:' ? 'wss:' : 'ws:';
    target.pathname = '/ws';
    target.search = '?clientId=' + encodeURIComponent('umbra-backend-powerprompter-' + requestId);
    url = target.toString();
  } catch (error) {
    if (ownsAttempt() && state(0)) host.log('backend_preview_runtime_held', { requestId, error: String(error) });
    return;
  }
  try {
    const ws = host.socket(url);
    task.previewWs = ws;
    const ownsSocket = () => !!state(1, ownsAttempt() && task.previewWs === ws);
    let blockedIndex = -1;
    let revision = 0;
    let issued = 0, delivered = 0;
    const active = () => api.previewStep(Number(task.activePromptIndex));
    const eligible = (index: number) => index < task.prompts.length
      && !task.removedPromptIndices.has(index) && !task.interruptedPromptIndices.has(index);

    function receive(raw: unknown) {
      if (!raw || typeof raw !== 'object') return;
      const message = raw as Record<string, any>;
      const type = text(message.type || message.event);
      if (!type) return;
      const data = message.data && typeof message.data === 'object' ? message.data : message;
      const action = previewAction(type, data.node === null);
      const id = text(data.prompt_id ?? data.promptId ?? data.id ?? data.prompt?.id ?? data.data?.prompt_id);
      const index = active();
      const promptId = text(task.promptIds[index]);
      // During POST, a legitimate message can arrive ahead of the ID.
      // Look up earlier IDs only during that window, never on every step.
      const matches = !id || id === promptId || (!promptId && !task.promptIds.some(value => text(value) === id));
      const effects = api.previewMessage(action, +eligible(index), +!!id, +matches, +(blockedIndex === index), 0);
      if (effects & 1) task.comfyActivity.notify();
      if (effects & 8) { blockedIndex = index; revision++; }
      if (effects & 4) blockedIndex = -1;
      if (!(effects & 2)) return;
      // Only an ID acknowledged by the runner can create a persistent
      // progress key. Pre-ack messages share one bounded slot per row.
      const key = progressKey(requestId, index, promptId);
      const next = previewProgress(data, task.previewProgressSignatures.get(key));
      if (!next || !ownsSocket()) return;
      const { step, maxStep } = next;
      task.previewProgressSignatures.set(key, step + ':' + maxStep);
      const payload = { type: 'job_progress', requestId, promptIndex: index, promptId,
        progress: step, progressMax: maxStep, step, maxStep, source: 'backend_comfy_ws' };
      host.progress(payload);
      if (ownsSocket()) host.send(payload);
    }

    async function frame(data: unknown) {
      const index = active();
      if (!api.previewMessage(0, +eligible(index), 0, 1, +(blockedIndex === index), 1)) return;
      const promptId = text(task.promptIds[index]);
      const prompt = task.prompts[index];
      const epoch = revision;
      const serial = ++issued;
      const buffer = await previewPayload(data);
      const belongs = epoch === revision && serial > delivered && index === active()
        && text(task.promptIds[index]) === promptId && task.prompts[index] === prompt;
      if (!ownsSocket() || !api.previewMessage(0, +eligible(index), 0, +belongs, +(blockedIndex === index), 1)) return;
      const imageDataUrl = previewDataUrl(buffer, 'prompter');
      if (!imageDataUrl) return;
      delivered = serial;
      const [step, max] = readProgress(task.previewProgressSignatures.get(progressKey(requestId, index, promptId)));
      host.send({
        type: 'generation_preview', requestId, promptIndex: index, promptId,
        mediaType: host.mediaType(index), imageDataUrl, privacyClass: host.privacy(prompt),
        step: api.previewStep(step), maxStep: api.previewStep(max),
        updatedAt: Date.now(), source: 'backend_comfy_ws',
      });
    }
    const failed = (error: any) => {
      if (ownsSocket()) host.log('backend_preview_ws_message_error', {
        requestId, error: String(error?.message || error || 'Failed to process preview websocket message.'),
      });
    };
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      if (!ownsSocket()) return;
      task.previewReconnectAttempts = 0;
      host.log('backend_preview_ws_open', { requestId });
    };
    ws.onmessage = event => {
      if (!ownsSocket()) return;
      try {
        if (typeof event.data === 'string') receive(JSON.parse(event.data));
        else void frame(event.data).catch(failed);
      } catch (error) { failed(error); }
    };
    ws.onerror = () => {
      if (ownsSocket()) host.log('backend_preview_ws_error', { requestId });
    };
    ws.onclose = () => {
      const current = task.previewWs === ws;
      if (current) task.previewWs = null;
      const delayMs = state(2, current && ownsAttempt());
      if (!delayMs) return;
      task.previewReconnectAttempts++;
      host.log('backend_preview_ws_reconnect_scheduled', {
        requestId, attempt: task.previewReconnectAttempts, delayMs,
      });
      const timer = host.schedule(() => {
        if (!ownsAttempt() || task.previewReconnectTimer !== timer) return;
        task.previewReconnectTimer = null;
        if (state(3, false, true)) host.restart();
      }, delayMs);
      task.previewReconnectTimer = timer;
    };
  } catch (error: any) {
    if (ownsAttempt()) host.log('backend_preview_ws_start_failed', {
      requestId, error: String(error?.message || error || 'Failed to open preview websocket.'),
    });
  }
}
