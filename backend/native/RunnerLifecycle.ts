import { generationRules } from './GenerationRules';
import type { RunnerCounts, runnerFinish, RunnerWorker } from './Runner';

// Only live facts cross the WASM boundary. Keep the durable revision as a
// JS reference for exact identity, including when both revisions are absent.
const stages = { compiled: 1, marker: 2, eligible: 3, targetFailure: 4, resumed: 5, validated: 6,
  bound: 7, queue: 8, identity: 9, monitor: 10, confirmed: 11 } as const;
const actions = ['cancel', 'cancel', 'stop', 'skip', 'interrupt', 'recompile', 'marker', 'submitting',
  'policy', 'target', 'hold', 'refresh', 'bind', 'deny', 'inspect', 'busy', 'verify', 'changed',
  'claim', 'post', 'validated', 'confirm'] as const;
type Marker = { requiredRevision?: Promise<void>; promptRemovalEpoch?: number };
export type AdmissionStage = keyof typeof stages;
export type AdmissionFacts = {
  stale: boolean; changed?: boolean; blocked?: boolean; paused?: boolean;
  marker?: Marker | null; history?: Marker; official?: boolean; replace?: boolean;
  session?: boolean; pinned?: boolean; running?: unknown; pending?: unknown; same?: boolean; verified?: boolean;
};

export function runnerAdmission(stage: AdmissionStage, task: RunnerWorker & { origin: string }, index: number,
  facts: AdmissionFacts) {
  const { marker, history } = facts;
  const result = generationRules().runnerAdmission(stages[stage], +task.canceled, +task.abortController.signal.aborted,
    +task.stopAfterCurrent, +task.removedPromptIndices.has(index), +task.interruptCurrentRequested,
    +(index >= task.prompts.length), +facts.stale, +!!facts.changed, +!!facts.blocked, +!!facts.paused,
    +(task.origin === 'power_prompter'), +(!history || !marker || history.requiredRevision !== marker.requiredRevision
      || (history.promptRemovalEpoch || 0) !== marker.promptRemovalEpoch),
    +!!facts.official, +!!facts.replace, +!!facts.session, +!!facts.pinned,
    Array.isArray(facts.running) ? facts.running.length : -1, Array.isArray(facts.pending) ? facts.pending.length : -1,
    +!!facts.same, +!!facts.verified);
  return { action: actions[result & 31] ?? 'cancel', verifyPolicy: !!(result & 32),
    bind: !!(result & 64), reset: !!(result & 128) };
}

const checkpoints = { identifier: 2, drain: 3, heartbeat: 4, outputs: 5, video: 6, completion: 7,
  assembly: 8, publish: 9, history: 10 } as const;
const settlements = ['unknown', 'abort', 'abort', 'duplicate', 'cancel', 'stopAll', 'publish', 'abort',
  'skipHistory', 'history', 'interrupt', 'running', 'video', 'missingVideo', 'stage', 'finish',
  'assemble', 'interrupted', 'ignore', 'fail', 'save', 'missing', 'empty'] as const;
export type SettlementStage = keyof typeof checkpoints;

export function runnerSettlement(stage: SettlementStage, task: RunnerWorker, index: number, facts: {
  stale: boolean; extended: boolean; promptId?: string; duplicate?: boolean; available?: boolean;
  preview?: boolean; failed?: number; sent?: boolean; success?: boolean; outputs?: number; required?: boolean;
}) {
  const result = generationRules().runnerSettlement(checkpoints[stage], +!!facts.promptId, +!!facts.duplicate,
    +task.canceled, +task.abortController.signal.aborted, +task.interruptCurrentRequested,
    +task.interruptedPromptIndices.has(index), +facts.extended, +!!facts.available, +!!facts.preview,
    facts.failed ?? 0, +facts.stale, +!!facts.sent, +!!facts.success, facts.outputs ?? 0, +!!facts.required);
  return { action: settlements[result & 31] ?? 'abort', accept: !!(result & 32),
    reportMissing: !!(result & 64), record: !!(result & 128), appendClip: !!(result & 256), seen: !!(result & 512) };
}

// Preserve wire names, field order and omitted fields of the three event
// layouts. The caller checks ownership before every synchronous effect.
export function runnerMessages(event: Extract<ReturnType<typeof runnerFinish>, { sequence: unknown }>,
  requestId: string, counts: RunnerCounts, total: number, promptIds: string[], cancelReason: string, message: string) {
  const { completed, failed, interrupted: interruptedCount } = counts;
  const { success, canceled, canceledCount, settled, reason } = event;
  const source = 'backend_pipeline';
  const detail = { none: undefined, reason: cancelReason || 'cancel',
    partial: `${failed} prompt(s) failed in ComfyUI.`, message }[event.detail];
  const failure = { type: 'queue_result', requestId, success, runtime: true, error: message, canceled, backendOwned: true };
  const idle = { type: 'job_idle', requestId, success };
  if (event.layout === 'error') return {
    detail, failure, idle: { ...idle, canceled, error: message, reason, source },
    log: { requestId, error: message, reason: canceled ? reason : undefined },
  };
  if (event.layout === 'stopped') return {
    detail, failure, idle: { ...idle, canceled, completed, failed, interruptedCount, canceledCount, settled, total, reason, source },
    log: { requestId, completed, total, reason: detail },
  };
  return {
    detail, failure, idle: { ...idle, completed, failed, canceledCount, interruptedCount, settled,
      ...(detail ? { error: detail } : {}), total, reason, source },
    log: { requestId, promptCount: total, failedPromptCount: failed, promptIds },
  };
}
