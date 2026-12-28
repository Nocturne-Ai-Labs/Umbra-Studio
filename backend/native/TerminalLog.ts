import { diagnosticEvent, rememberDiagnostic } from './Diagnostic';
import { generationRules } from './GenerationRules';

type Details = Record<string, unknown>;
type Progress = { bucket: number; lastAt: number };
type Pause = { paused: number; pending: number; active: number };

// traceEvent supplies 1..8; terminalEvent and the local tagging callback
// supply 9..13. The adapter only marshals the fields needed by each action.
const enum Action {
  Queued = 1, QueueFailure, Accepted, Finished, Sent, BridgeState, ControlFailure, Applied,
  PromptComplete, Running, Saved, SlowBuild, Tagged,
}

const capacity = 128;
const slots = 5;
let address = 0;
let inputAddress = 0;
let inputCapacity = 0;
let units: Uint16Array;
let valuesView: Float64Array;
let templateView: Buffer;
const templates = new Map<string, string[]>();
const runtimeEvents = new Map<string, number>();

// All operations are synchronous, and all wasm views are consumed before
// calling the terminal writer. No job, prompt or saved-output bodies cross
// this boundary. Only the event name or individual ComfyUI line is scanned.
function input(text: string) {
  const api = generationRules();
  if (!inputAddress || inputCapacity < text.length || units.buffer !== api.memory.buffer) {
    if (!inputAddress || inputCapacity < text.length) {
      inputCapacity = Math.max(256, text.length, inputCapacity * 2);
      inputAddress = api.blood_alloc(inputCapacity * 2, 8);
    }
    units = new Uint16Array(api.memory.buffer, inputAddress, inputCapacity);
  }
  for (let i = 0; i < text.length; i++) units[i] = text.charCodeAt(i);
  return inputAddress;
}

function frame(a = 0, b = 0, c = 0, d = 0) {
  const api = generationRules();
  address ||= api.blood_alloc(slots * 8 + capacity, 8);
  if (valuesView?.buffer !== api.memory.buffer) {
    valuesView = new Float64Array(api.memory.buffer, address, slots);
    templateView = Buffer.from(api.memory.buffer, address + slots * 8, capacity);
  }
  const values = valuesView;
  values[0] = a;
  values[1] = b;
  values[2] = c;
  values[3] = d;
  values[4] = 0;
  return values;
}

const text = (value: unknown) => String(value || '').trim();
const length = (value: unknown) => Array.isArray(value) ? value.length : 0;

export function formatPowerPrompterRequestId(raw: unknown): string {
  return text(raw).slice(0, generationRules().terminalField(0)) || 'unknown';
}

export function createTerminalLog(
  emit: (message: string) => void,
  strip: (message: string) => string,
  truncate: (value: unknown, limit: number) => string,
  now: () => number = Date.now,
  visible = () => process.env.UMBRA_TERMINAL_MODE === 'visible',
) {
  const progress = new Map<string, Progress>();
  const pauses = new Map<string, Pause>();
  const streams = { stdout: 0, stderr: 0 };

  function render(action: number, values: Float64Array, id: string, type = '', detail = '', paused = 0) {
    const api = generationRules();
    const out = address + slots * 8;
    const size = api.terminalFormat(action, paused, +!!type, +!!detail, address, slots, out, capacity);
    if (!size) return;
    // Cache only the finite set of native literals, never user input.
    // Interpolate once so substitutions can contain arbitrary Unicode,
    // dollar signs, at signs and ANSI escapes without being reinterpreted.
    const template = templateView.toString('ascii', 0, size);
    let parts = templates.get(template);
    if (!parts) {
      parts = template.split(/@([0-4rtd])/);
      templates.set(template, parts);
    }
    let line = parts[0];
    for (let i = 1; i < parts.length; i += 2) {
      const field = parts[i];
      if (field === 'r') line += id;
      else if (field === 't') line += type;
      else if (field === 'd') line += detail;
      else line += values[Number(field)];
      line += parts[i + 1];
    }
    emit(line);
  }

  function queue(event: string, data: Details = {}) {
    const type = text(data.type);
    const action = diagnosticEvent(event, data.success === false, type === 'queue_pause_state');
    if (!action) return;
    const id = formatPowerPrompterRequestId(data.requestId);
    switch (action) {
      case Action.Queued:
      case Action.Sent: {
        const target = text(data.targetSource || data.bridgeSource || data.queueTargetType);
        return render(action, frame(Number(action === Action.Queued ? data.promptCount : data.requestIdCount)), id, type, target);
      }
      case Action.QueueFailure:
      case Action.ControlFailure: {
        const error = truncate(data.error || 'Unknown error', generationRules().terminalField(1));
        return render(action, frame(), id, type, error);
      }
      case Action.Accepted: return render(action, frame(Number(data.promptCount), Number(data.total), Number(data.queued)), id);
      case Action.Finished: {
        const reason = text(data.reason);
        return render(action, frame(Number(data.completed), Number(data.total)), id, type, reason);
      }
      case Action.BridgeState: {
        const key = String(data.bridgeId || 'bridge').trim();
        const previous = pauses.get(key);
        const paused = +(data.paused === true);
        const values = frame(Number(data.pendingCount), length(data.activeRequestIds));
        if (!generationRules().terminalPause(address, slots, paused, previous?.paused ?? -1,
          previous?.pending ?? 0, previous?.active ?? 0)) return;
        rememberDiagnostic(2, pauses, key, { paused, pending: values[0], active: values[1] });
        return render(action, values, id, type, '', paused);
      }
      case Action.Applied: return render(action, frame(), id, type);
    }
  }

  function runtime(type: string, data?: Details | null) {
    const api = generationRules();
    let action = runtimeEvents.get(type);
    if (!action) {
      action = api.terminalEvent(input(type), type.length, 0);
      if (!action) return;
      // Only the three recognized runtime labels may be cached.
      runtimeEvents.set(type, action);
    }
    const request = text(data?.requestId);
    const prompt = api.traceCount(Number(data?.promptIndex), 0);
    if (action === Action.PromptComplete) {
      const source = text(data?.source);
      return render(action, frame(prompt, Number(data?.total), Number(data?.completed)), formatPowerPrompterRequestId(request), '', source);
    }
    if (action === Action.Running) {
      const key = request + ':' + prompt;
      const last = progress.get(key);
      const stamp = now();
      const values = frame(prompt, Number(data?.total), Number(data?.step), Number(data?.maxStep));
      const bucket = api.terminalProgress(address, slots, last?.bucket ?? -1, stamp - (last?.lastAt ?? 0));
      if (bucket < 0) return;
      rememberDiagnostic(1, progress, key, { bucket, lastAt: stamp });
      return render(action, values, formatPowerPrompterRequestId(request));
    }
    const label = text(data?.promptSetLabel);
    return render(action, frame(prompt, length(data?.outputs)), formatPowerPrompterRequestId(request), '', label);
  }

  function diagnostic(event: string, details: Details) {
    const action = generationRules().terminalEvent(input(event), event.length, 1);
    if (!action) return;
    const detail = details?.detail && typeof details.detail === 'object' ? details.detail as Details : {};
    render(action, frame(Number(detail.elapsedMs), Number(detail.promptCount),
      Number(detail.setPromptCount), Number(detail.allPromptCount)), '', '', event);
  }

  function tagged(set: string, count: number) {
    const label = String(set);
    render(Action.Tagged, frame(count), '', '', label);
  }

  function allowComfy(stream: 'stdout' | 'stderr', line: string) {
    if (visible()) return true;
    const clean = strip(line).trim();
    const stamp = now();
    const action = generationRules().terminalComfy(input(clean), clean.length, stamp - streams[stream]);
    if (action === 2) streams[stream] = stamp;
    return action !== 0;
  }

  return { queue, runtime, diagnostic, tagged, allowComfy };
}
