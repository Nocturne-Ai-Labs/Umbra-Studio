import { generationRules } from './GenerationRules';
import { runnerProgress, type RunnerCounts, type RunnerWorker } from './Runner';

// Controller arrays are rebuilt on snapshots. Keep only a position and
// check the ID against the current array on every read. Never cache a row
// or a negative result across a callback or an await.
export function queueControllerCursor<T extends { requestId: string }>(
  requestId: string, state: { requests: readonly T[] },
) {
  const id = String(requestId || '').trim();
  let position = -1;
  return () => {
    if (!id) return null;
    const rows = state.requests;
    if (position >= 0 && rows[position]?.requestId === id) return rows[position];
    position = rows.findIndex(row => row.requestId === id);
    return position < 0 ? null : rows[position];
  };
}

const turns = ['dispatch', 'cancel', 'stop', 'skip', 'interrupt', 'invalid', 'end',
  'resume', 'priority', 'delayFirst', 'delay'] as const;
export function workTurn(stage: number, task: RunnerWorker & { origin: string }, index: number, stale: boolean) {
  const code = generationRules().workTurn(stage, +(task.origin === 'power_prompter'), index, +task.canceled,
    +task.abortController.signal.aborted, +stale, +task.stopAfterCurrent, +task.removedPromptIndices.has(index),
    +task.interruptCurrentRequested, +(index >= task.prompts.length));
  return { action: turns[code & 255] ?? 'invalid', stage: code >>> 8 };
}

const steps = { eligible: 1, context: 2, validated: 3, recovery: 4, runtime: 5, objects: 6,
  loras: 7, forge: 8, verified: 9 } as const;
const buildActions = ['ready', 'cancel', 'stop', 'skip', 'interrupt', 'recompile', 'invalid',
  'official', 'context', 'retry', 'hold', 'fail', 'invalid', 'invalid', 'invalid', 'validate',
  'compile', 'objects', 'imageLoras', 'videoLoras', 'imageChecks', 'forgeRuntime', 'forgeMedia'] as const;
export type WorkBuildStep = keyof typeof steps;
export function workBuild(stage: WorkBuildStep, task: RunnerWorker, index: number, facts: {
  stale: boolean; changed?: boolean; official?: boolean; policy?: boolean;
  video?: boolean; provenance?: boolean; forge?: boolean; held?: boolean;
}) {
  const code = generationRules().workBuild(steps[stage], +task.canceled, +task.abortController.signal.aborted,
    +task.stopAfterCurrent, +task.removedPromptIndices.has(index), +task.interruptCurrentRequested,
    +(index >= task.prompts.length), +facts.stale, +!!facts.changed, +!!facts.official,
    +!!facts.policy, +!!facts.video, +!!facts.provenance, +!!facts.forge, +!!facts.held);
  return { action: buildActions[code & 31] ?? 'invalid', clearHold: !!(code & 32) };
}

type Row = Record<string, unknown>;
type Node = { class_type?: unknown; inputs?: { type?: unknown } };
export function workMetadata(graph: Row, prompt: string, entry: unknown, segments: readonly Row[],
  restore: Row | undefined, sourceFile: string, provenance?: Row) {
  const data = entry as Row | null;
  const { workMetadata: select } = generationRules();
  let loaders = 0, moss = 0, offset = 0, flags = 0;
  const layout = () => select(loaders, moss, +!!data?.originalPrompt, +!!data?.wildcardResolutions,
    +!!restore, +!!sourceFile, +!!provenance, 0);
  // Scan in place without allocating Object.values(graph) or making an
  // individual call per node. Match loader and input in the same lane.
  for (const id in graph) {
    if (!Object.hasOwn(graph, id)) continue;
    const node = graph[id] as Node | null;
    if (node?.class_type === 'CLIPLoader') loaders |= 1 << offset;
    if (node?.inputs?.type === 'moss_image') moss |= 1 << offset;
    if (++offset === 32) {
      flags = layout();
      if (flags & 1) break;
      loaders = moss = offset = 0;
    }
  }
  if (offset < 32) flags = layout();
  const original = { originalPrompt: flags & 2 ? data!.originalPrompt : prompt };
  return {
    before: flags & 1 ? { ...original, originalPromptSegments: segments.map(segment => ({ ...segment })) } : {},
    after: flags & 1 ? {} : original,
    wildcardResolutions: flags & 4 ? data!.wildcardResolutions : [],
    restore: flags & 8 ? { restore } : {},
    source: flags & 16 ? { source_file: sourceFile } : {},
    provenance: flags & 32 ? { umbra_official_workflow: provenance } : {},
  };
}

export function workTransport(official: boolean) {
  const flags = generationRules().workMetadata(0, 0, 0, 0, 0, 0, 0, +official);
  return flags & 64 ? { redirect: 'error', preview: 'auto' } as const
    : { redirect: 'follow', preview: 'taesd' } as const;
}

export function workPublication(task: RunnerWorker, index: number, promptId: string, stale: boolean,
  interrupted?: boolean) {
  const status = generationRules().workReport(interrupted === undefined ? 2 : 1, +stale,
    +(task.canceled || task.abortController.signal.aborted), +(task.promptIds[index] === promptId),
    +(interrupted || task.interruptedPromptIndices.has(index)), 0, 0);
  return status === 1 ? 'running' : status === 2 ? 'interrupted' : 'abort';
}

const phase = { completed: 4, failed: 5, interrupted: 7 } as const;
export function workProgress(counts: RunnerCounts, task: RunnerWorker, index: number, promptId: string,
  outcome: keyof typeof phase, stale: boolean, extended: boolean, error: string) {
  const event = runnerProgress(counts, task, index, promptId, outcome, stale, extended);
  if (!event) return null;
  const { status, position, fatal } = event;
  const code = generationRules().workReport(3, +stale, +(task.canceled || task.abortController.signal.aborted),
    +(task.promptIds[index] === promptId), 0, phase[status], +fatal);
  if (!code) return null;
  const interrupted = (code & 7) === 5;
  const failed = (code & 7) === 4;
  return {
    status, position,
    patch: interrupted ? { interruptionDrainConfirmed: true, promptId, error: 'interrupt' }
      : failed ? { promptId, error } : { promptId },
    progress: interrupted ? { interrupted: true, canceled: true } : failed ? { failed: true, error } : {},
    log: code & 8 ? { name: 'backend_queue_prompt_' + status + '_continue', fields: failed ? { error } : {} } : null,
    fatal: !(code & 16) ? '' : interrupted
      ? 'Umbra Extended stopped because clip ' + position + ' was interrupted.'
      : 'Umbra Extended stopped at clip ' + position + ': ' + error,
  };
}
