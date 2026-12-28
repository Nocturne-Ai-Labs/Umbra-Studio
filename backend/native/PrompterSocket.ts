import { bridgeReply } from './BridgeReply';
import { bridgeKind, generationRules, prompterDispatch, prompterRoutes } from './GenerationRules';

// Only bounded routing tokens, summary scalars, stop outcomes and ownership facts
// enter WASM. Queue data, catalog payloads and images stay on the host.
const resultTypes = [
  '', 'queue_pause_result', 'queue_pause_result', 'queue_cancel_result', 'queue_clear_future_result',
  'queue_interrupt_result', 'queue_delay_result', 'queue_reorder_result', 'queue_prompt_remove_result',
  'lora_catalog_result', 'lora_info_result', 'model_catalog_result', 'model_info_result',
] as const;
const routes = [
  'invalid', 'offline', 'forward', 'pause', 'resume', 'stopAll', 'cancel', 'clear', 'interrupt', 'delay', 'order', 'remove',
] as const;
const roles = ['unknown', 'powerprompter', 'comfy_bridge'] as const;
type Role = typeof roles[number];
type Route = typeof routes[number];
type Plan = {
  type: string; bridgeId: string; requestId: string; resultType: string; route: Route;
  mutation: boolean; control: boolean; catalog: boolean; lora: boolean;
  clearScope: boolean; failureFields: number;
};

let pointer: number | undefined;
const pageSize = 256;
let scratch: Uint8Array | undefined;
let summary: Float64Array | undefined;
function memory() {
  const api = generationRules();
  pointer ||= api.blood_alloc(pageSize, 16);
  if (!pointer) throw new Error('Unable to allocate bridge request storage.');
  if (scratch?.buffer !== api.memory.buffer) {
    scratch = new Uint8Array(api.memory.buffer, pointer, pageSize);
    summary = new Float64Array(api.memory.buffer, pointer + 64, 8);
  }
  return api;
}

export function socketPlan<T>(
  type: string, data: any, lookup: (id: string) => T | null, workflowId: (id: string) => string,
) {
  if (!type.length || type.length > 64) throw new Error('Invalid bridge operation.');
  const bridgeId = String(data?.targetBridgeId || '').trim();
  const target = lookup(bridgeId);
  const kind = String(data?.queueTargetType || '').trim().toLowerCase();
  const legacy = !!workflowId(bridgeId);
  const all = data?.scope === 'umbra_ui_all';
  const api = memory();
  for (let i = 0; i < type.length; ++i) {
    const code = type.charCodeAt(i);
    if (code > 127) throw new Error('Invalid bridge operation.');
    scratch![i] = code;
  }
  // 13 bytes cover the longest scheme and one extra byte for exact kinds.
  // Non-ASCII code units must never alias ASCII via low-byte truncation.
  const writeToken = (offset: number, text: string) => {
    const length = Math.min(text.length, 13);
    for (let i = 0; i < length; ++i) scratch![offset + i] = Math.min(255, text.charCodeAt(i));
    return length;
  };
  const bits = api.socketRequestPlan(pointer!, type.length, pointer! + 64, writeToken(64, kind),
    pointer! + 80, writeToken(80, bridgeId), +legacy, +!!target, +all);
  const route = routes[(bits >> 4) & 15];
  const resultType = resultTypes[bits & 15];
  if (!resultType || !route || route === 'invalid') throw new Error('Invalid bridge operation.');
  const catalog = !!(bits & 1024);
  const requestId = String(data?.requestId || '') || (bits & 4096 ? '' : crypto.randomUUID());
  return {
    type, bridgeId, requestId, target, route, resultType, catalog,
    clearScope: !!(bits & 8192), failureFields: bits >>> 14,
    control: !!(bits & 256), mutation: !!(bits & 512), lora: !!(bits & 2048),
  };
}

export function uniquePrompterStrings(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const ids = new Set<string>();
  for (const raw of input) {
    const id = String(raw || '').trim();
    if (id) ids.add(id);
  }
  return Array.from(ids);
}

function failure(plan: Plan, data: any, error: string) {
  const { resultType: type, requestId } = plan;
  const result = { type, requestId, success: false, error };
  const fields = plan.failureFields;
  return {
    ...result,
    ...(fields & 2 ? { paused: !!(fields & 1) } : {}),
    ...(fields & 4 ? { requestIds: uniquePrompterStrings(data?.requestIds) } : {}),
    ...(fields & 8 ? { activeRequestId: String(data?.activeRequestId || ''), clearedRequestIds: [] } : {}),
    ...(fields & 16 ? { applied: false, removedRequestIds: [] } : {}),
    ...(fields & 32 ? { applied: false, backendHandled: false } : {}),
  };
}

type Claim<T> = { source: T; target: T; plan: Plan };
export class PrompterBridgeRequests<T> {
  // Only mutations and catalog requests have a directed response. Controls
  // send broadcast state, so they must never create a pending claim.
  private readonly claims = new Map<string, Claim<T>>();
  constructor(private readonly send: (socket: T, data: any) => boolean) {}

  forward(plan: Plan & { target: T | null }, source: T, data: any, offline: () => string, beforeSend?: (target: T, payload: any) => void) {
    const { target, requestId, type, resultType, control, catalog } = plan;
    if (!target || plan.route === 'offline') {
      this.send(source, failure(plan, data, offline()));
      return;
    }
    if (plan.route !== 'forward') throw new Error('Backend operation cannot be forwarded.');
    const key = resultType + ':' + requestId;
    if (!control) {
      const existing = this.claims.get(key);
      const claim = generationRules().socketClaim(+!!existing, +(existing?.source === source), +(existing?.target === target));
      if (!claim) this.send(source, failure(plan, data, 'A bridge request with this ID is already pending.'));
      if (claim !== 1) return;
    }
    const payload = { ...data, type, requestId };
    if (!catalog) payload.queueTargetType = 'pipeline';
    if (control) {
      payload.requestIds = uniquePrompterStrings(data?.requestIds);
      if (plan.clearScope) payload.scope = undefined;
    }
    beforeSend?.(target, payload);
    if (!control) this.claims.set(key, { source, target, plan });
    let sent = false;
    try {
      sent = this.send(target, payload);
    } finally {
      if (!sent && !control) this.claims.delete(key);
    }
    if (sent) return;
    const label = catalog ? (plan.lora ? 'LoRA' : 'model') : 'queue control';
    this.send(source, failure(plan, data, 'Failed to send ' + label + ' request to ComfyUI bridge.'));
  }

  delivery(target: T, type: string, data: any) {
    const index = bridgeKind(type);
    const reply = bridgeReply(index, data);
    if (!reply) return;
    const key = reply.endPending && reply.requestId ? type + ':' + reply.requestId : '';
    const pending = key ? this.claims.get(key) : undefined;
    const flags = generationRules().socketDelivery(index, +!!reply.requestId, +!!pending,
      +(pending?.target === target), +reply.direct, +reply.broadcast);
    if (!flags) return;
    if (flags & 4) this.claims.delete(key);
    return { ...reply, ordinal: index, source: flags & 1 ? pending?.source : undefined, broadcast: !!(flags & 2) };
  }

  fail(target: T | null, error: string) {
    for (const [key, pending] of this.claims) {
      if (target && pending.target !== target) continue;
      this.claims.delete(key);
      this.send(pending.source, failure(pending.plan, null, error));
    }
  }

  drop(source: T) {
    for (const [key, pending] of this.claims) {
      if (pending.source === source) this.claims.delete(key);
    }
  }
}

export function socketRole(previous: { role: Role; bridgeId?: string }, current: { role: Role; bridgeId?: string }) {
  const flags = generationRules().socketRole(roles.indexOf(previous.role), roles.indexOf(current.role),
    +(previous.bridgeId === current.bridgeId));
  return {
    drop: !!(flags & 1), fail: !!(flags & 2), client: !!(flags & 4), bridge: !!(flags & 8), catalog: !!(flags & 16),
  };
}

export function socketResponder<T extends { readyState: number }, M>(
  clients: ReadonlyMap<T, M>, socket: T, send: (socket: T, data: any) => boolean,
) {
  const registration = clients.get(socket);
  return (data: any) => registration !== undefined && socket.readyState === 1
    && clients.get(socket) === registration && send(socket, data);
}

const interruptErrors = [
  '',
  'The active generation changed or is still submitting. Refresh the queue and try again.',
  'The generation already finished or could not be canceled.',
  'The active generation changed or already finished. Refresh the queue and try again.',
];
export function confirmSocketInterrupt(result?: string) {
  const outcome = ['stale', 'done', 'miss', 'changed'].indexOf(result ?? 'stale');
  const code = memory().socketStop(0, pointer!, 0, outcome < 0 ? 3 : outcome, 0);
  if (code) throw new Error(interruptErrors[code]);
}

type StopTarget = { kind: string; jobId: string; cancel: () => Promise<unknown> | boolean };
export async function settlePrompterStop(
  targets: StopTarget[], active: { requestId: string; result: Promise<boolean> }[], affected: number,
) {
  // Install handlers on both groups in the same event-loop turn, even if a
  // job throws synchronously or takes much longer than a backend prompt.
  const results = await Promise.allSettled([
    ...targets.map(async target => target.cancel()),
    ...active.map(entry => entry.result),
  ]);
  const api = memory();
  let count = 0;
  const details: { i: number; code: number }[] = [];
  for (let start = 0; start < results.length; start += pageSize) {
    const length = Math.min(pageSize, results.length - start);
    for (let j = 0; j < length; j++) {
      const result = results[start + j];
      scratch![j] = result.status === 'rejected' ? 2 : +!!result.value;
    }
    count = api.socketStop(1, pointer!, length, Math.max(0, targets.length - start), count);
    for (let j = 0; j < length; j++) {
      if (scratch![j]) details.push({ i: start + j, code: scratch![j] });
    }
  }
  const report = api.socketStop(2, pointer!, 0, affected, count);
  if (!report) return { success: true };
  if (report === 1) return { success: false, error: 'No Umbra UI jobs are running or queued.' };
  // Format after consuming the shared page. Error coercion can reenter the host.
  const errors: string[] = [];
  for (const { i, code } of details) {
    const result = results[i];
    if (code === 3) {
      errors.push('backend generation ' + active[i - targets.length].requestId + ': targeted cancellation was not confirmed.');
    } else {
      const target = targets[i];
      const reason = result.status === 'rejected' ? result.reason : undefined;
      const detail = code === 2 ? String(reason instanceof Error ? reason.message : reason) : 'The job was not found.';
      errors.push(target.kind + ' ' + target.jobId + ': ' + detail);
    }
  }
  return {
    success: false, error: 'Some Umbra UI jobs could not be stopped: ' + errors.join(' ')
      + (count > errors.length ? ' (' + (count - errors.length) + ' more failures)' : ''),
  };
}

export function summarizePrompterQueueMessage(data: any, truncate: (value: unknown, max: number) => string) {
  const numbers = [data?.promptIndex, data?.queued, data?.total, data?.completed,
    data?.step, data?.maxStep, data?.pendingCount, data?.dispatchDelayMs].map(Number);
  const api = memory();
  summary!.set(numbers);
  const flags = api.socketSummary(pointer! + 64, numbers.length, +(typeof data?.success === 'boolean'),
    +(typeof data?.paused === 'boolean'), +(typeof data?.canceled === 'boolean'),
    +Array.isArray(data?.outputs), +Array.isArray(data?.activeRequestIds));
  const field = (i: number) => flags & (1 << i) ? numbers[i] : undefined;
  const requestIds = uniquePrompterStrings(data?.requestIds);
  return {
    type: String(data?.type || ''), requestId: String(data?.requestId || ''),
    requestIds, requestIdCount: requestIds.length, uniqueRequestIdCount: requestIds.length,
    activeRequestId: String(data?.activeRequestId || ''), targetBridgeId: String(data?.targetBridgeId || ''),
    queueTargetType: String(data?.queueTargetType || ''), apiWorkflowId: String(data?.apiWorkflowId || ''),
    promptCount: Array.isArray(data?.prompts) ? data.prompts.length : 0,
    promptIndex: field(0), mode: String(data?.mode || ''),
    success: flags & 256 ? data.success : undefined,
    paused: flags & 512 ? data.paused : undefined,
    canceled: flags & 1024 ? data.canceled : undefined,
    queued: field(1), total: field(2), completed: field(3), step: field(4), maxStep: field(5), pendingCount: field(6),
    activeRequestIds: flags & 4096 ? data.activeRequestIds.map((entry: unknown) => String(entry || '').trim()).filter(Boolean) : undefined,
    dispatchDelayMs: field(7),
    promptRemovalCount: Array.isArray(data?.promptRemovals) ? data.promptRemovals.length : 0,
    outputCount: flags & 2048 ? data.outputs.length : undefined,
    reason: data?.reason ? truncate(data.reason, 200) : undefined,
    source: data?.source ? truncate(data.source, 200) : undefined,
    error: data?.error ? truncate(data.error, 1000) : undefined,
  };
}

const syncKeys = ['prompts', 'activePrompt', 'joinedPrompt', 'file', 'generation'] as const;
function syncPresence(input: any) {
  let mask = 0;
  for (let i = 0; i < syncKeys.length; i++) {
    if (input?.[syncKeys[i]] != null) mask |= 1 << i;
  }
  return mask;
}

function syncFields(flags: number, data: any) {
  const field = (i: number, fallback: unknown) => flags & (1 << (16 + i)) ? data.state[syncKeys[i]]
    : flags & (1 << (21 + i)) ? data[syncKeys[i]] : fallback;
  const file = field(3, null);
  return {
    prompts: field(0, []), activePrompt: String(field(1, '')).trim(), joinedPrompt: String(field(2, '')).trim(),
    file: file == null ? null : String(file), generation: field(4, data?.generation),
  };
}

function positiveBatch(data: any) {
  const prompts: string[] = [];
  if (Array.isArray(data?.prompts)) {
    for (const entry of data.prompts) {
      const prompt = String(entry?.positive || '');
      if (prompt.trim()) prompts.push(prompt);
    }
  }
  return { ...data, prompts };
}

// prompterDispatch performs role authorization before asking for any
// registration, catalog or document effects. Keep both calls synchronous.
export function socketDispatch(type: string, meta: Parameters<typeof prompterDispatch>[1], data: any) {
  const { route, requestedRole } = prompterDispatch(type, meta, data);
  const flags = generationRules().socketDispatch(prompterRoutes.indexOf(route),
    roles.indexOf(meta.role), roles.indexOf(requestedRole), +(data?.compactQueueSnapshots === true), +(data?.save === true),
    route === 'sync' ? syncPresence(data?.state) : 0, route === 'sync' ? syncPresence(data) : 0);
  const saving = !!(flags & 32);
  return {
    route, requestedRole,
    upload: !!(flags & 8192),
    sync: flags & 1024 ? syncFields(flags, data) : undefined,
    queue: flags & 2048 ? (flags & 4096 ? positiveBatch(data) : data) : undefined,
    registration: flags & 1 ? {
      hydrate: !!(flags & 2), reuse: !!(flags & 4), compact: !!(flags & 8),
    } : undefined,
    document: flags & 16 ? {
      save: !!(flags & 64), resultType: saving ? 'document_save_result' : 'document_update_result',
      reason: saving ? 'document_saved' : 'document_updated',
      defaultIntent: saving ? 'session-autosave' : 'session-update',
    } : undefined,
    catalog: !!(flags & 128), snapshot: !!(flags & 256), lookup: !!(flags & 512),
  };
}

const disconnectSets = [
  undefined, 'system', 'logs', 'generation', 'output', 'prompter', 'inpaintPreview', 'uiSession',
] as const;
const disconnectLabels = ['', 'System', '', '', '', '', 'Inpaint preview', 'UI session'] as const;

export function socketDisconnect(endpoint: string, count: number, member: boolean, timer: boolean, role?: Role) {
  if (!endpoint || endpoint.length > 64) return;
  const api = memory();
  for (let i = 0; i < endpoint.length; i++) {
    const byte = endpoint.charCodeAt(i);
    if (byte > 127) return;
    scratch![i] = byte;
  }
  const flags = api.socketDisconnect(pointer!, endpoint.length, count, +member, +timer, roles.indexOf(role ?? 'unknown'));
  const group = disconnectSets[flags & 255];
  if (!group) return;
  return {
    group, label: disconnectLabels[flags & 255], stopTimer: !!(flags & 256), forget: !!(flags & 512),
    fail: !!(flags & 1024), catalog: !!(flags & 2048), drop: !!(flags & 4096),
  };
}

export function socketRecipient<T extends { readyState: number }>(
  reply: { ordinal: number; source?: T; openOnly: boolean; broadcast: boolean }, data?: any,
) {
  const flags = generationRules().socketRecipient(reply.ordinal, +!!reply.source,
    +(reply.source?.readyState === 1), +reply.openOnly, +reply.broadcast, +(data?.privacyClass === 'nsfw'));
  return {
    direct: flags & 1 ? reply.source : undefined, broadcast: !!(flags & 2),
    terminal: !!(flags & 4), saved: !!(flags & 8),
    media: flags & 16 ? {
      promptIndex: Math.max(0, Math.floor(Number(data?.promptIndex) || 0)),
      sensitive: !!(flags & 32), classify: !!(flags & 64),
    } : undefined,
  };
}

export function socketPause(route: 'pause' | 'resume') {
  const flags = generationRules().socketControl(routes.indexOf(route), 0, 0, 0, 0, 0);
  if (!(flags & 8)) throw new Error('Invalid queue pause transition.');
  const paused = !!(flags & 16);
  return { paused, drain: !!(flags & 32), reason: paused ? 'backend_pause_requested' : 'backend_resume_requested' };
}

// Keep request IDs on the host. A pending batch error has a narrower wire
// shape. For a successful transition, read the final pause state only after
// the queue has applied any release or idle check.
export function socketCancellation(
  route: 'clear' | 'cancel', requestId: string, active: unknown, affected: string[], canceled: string[],
  paused: boolean, unsubmitted: boolean, error?: string,
) {
  const flags = generationRules().socketControl(routes.indexOf(route), affected.length, canceled.length,
    +paused, +!!error, +unsubmitted);
  const clear = !!(flags & 64), success = !!(flags & 1);
  const type = clear ? 'queue_clear_future_result' : 'queue_cancel_result';
  const ids = clear
    ? { activeRequestId: String(active || ''), clearedRequestIds: affected }
    : { requestIds: affected };
  return {
    release: !!(flags & 2), checkIdle: !!(flags & 4),
    response(finalPaused: boolean) {
      if (flags & 128) return { type, requestId, ...ids, success, backendHandled: true, error };
      return {
        type, requestId, canceledBatchRequestIds: canceled, success, backendHandled: true, paused: finalPaused,
        ...(flags & 512 ? { noSubmittedPrompt: true } : {}), ...ids,
        ...(flags & 256 ? { noMatchingWork: true, error: 'No backend pipeline queue jobs were cleared.' }
          : success ? {} : { error: 'No backend pipeline queue jobs were canceled.' }),
      };
    },
  };
}

type RemainingWorker = { canceled: boolean; abortController: { signal: { aborted: boolean } } };
export function hasSocketRemainder<P>(
  affected: readonly string[], requests: readonly { requestId: string; prompts: P }[],
  queued: readonly { requestId: string }[], tasks: Iterable<[string, RemainingWorker]>, live: (prompts: P) => boolean,
) {
  const { socketRemainder } = generationRules();
  const cleared = new Set(affected);
  for (const request of requests) {
    if (socketRemainder(0, +cleared.has(request.requestId), 0, 0) === 2 && live(request.prompts)) return true;
  }
  for (const item of queued) {
    if (socketRemainder(1, +cleared.has(item.requestId), 0, 0)) return true;
  }
  for (const [id, task] of tasks) {
    if (socketRemainder(2, +cleared.has(id), +task.canceled, +task.abortController.signal.aborted)) return true;
  }
  return false;
}
