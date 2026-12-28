import { generationRules } from './GenerationRules';

// The socket registry and media payloads never enter WebAssembly.
const kinds = ['unknown', 'queue', 'remove', 'mutation', 'progress', 'saved', 'preview',
  'job', 'idle', 'lora', 'model', 'pauseState', 'pause', 'control', 'clear'] as const;
const events = ['', 'queue_result', 'queue_mutation_result', 'queue_mutation_result', 'queue_progress',
  'queue_saved_outputs', '', '', 'job_idle', '', '', 'queue_control_result', 'queue_control_result',
  'queue_control_result', 'queue_control_result'];

export type QueueControl = 'queue_pause' | 'queue_resume' | 'queue_cancel' | 'queue_clear_future' | 'queue_interrupt_active';
const routes = ['invalid', 'offline', 'forward', 'pause', 'resume', 'stopAll', 'cancel', 'clear', 'interrupt'] as const;

export function controlResult(
  route: typeof routes[number], affected: number, batches: number, errors: number, paused: boolean,
) {
  const flags = generationRules().bridgeResult(routes.indexOf(route), affected, batches, errors, +paused);
  return { success: !!(flags & 1), release: !!(flags & 2), checkIdle: !!(flags & 4) };
}

export function bridgeReply(index: number, data: any) {
  if (!index) return;
  const kind = kinds[index];
  const raw = String(data?.requestId || '');
  const requestId = index >= 11 ? raw.trim() : raw;
  const flags = generationRules().bridgeActions(index, +!!requestId, +(data?.success === false));
  if (!flags) return;
  return {
    kind, requestId, event: events[index], backend: index === 2 || index === 3 || index >= 11,
    direct: !!(flags & 1), openOnly: !!(flags & 2), broadcast: !!(flags & 4), endPending: !!(flags & 8),
  };
}
