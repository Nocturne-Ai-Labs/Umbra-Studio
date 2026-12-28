import type { PowerPrompterGenerationControls } from './types';
import { buildPowerPrompterResolutionSplitPlan, type PowerPrompterResolutionSplitPlanEntry } from './resolutionSplit';

// 0 preserves the source, 1 selects per prompt, 2 selects per image.
// Only these four numeric controls travel to the local planning service.
export interface ResolutionRequest {
  prompts: number;
  batch: number;
  mode: 0 | 1 | 2;
  weights: number[];
}

export interface ResolutionPlan {
  stride: number;
  batch: number;
  slots: number[];
  cycle: number[];
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function parseResolutionRequest(input: unknown): ResolutionRequest | null {
  if (!input || typeof input !== 'object') return null;
  const { prompts, batch, mode, weights } = input as Partial<ResolutionRequest>;
  if (!integer(prompts, 0, 0xffffffff) || !integer(batch, 1, 64) || !integer(mode, 0, 2)
    || !Array.isArray(weights) || weights.length > 1024 || !weights.every(w => integer(w, 0, 100))) return null;
  return { prompts, batch, mode, weights };
}

// Validate the wire shape and original target references before using any
// result. A previous Studio server may still be running during a UI reload.
function isResolutionPlan(input: unknown, req: ResolutionRequest): input is ResolutionPlan {
  if (!input || typeof input !== 'object') return false;
  const { stride, batch, slots, cycle } = input as Partial<ResolutionPlan>;
  if (!Array.isArray(slots) || !Array.isArray(cycle)) return false;
  const active: number[] = [];
  for (let i = 0; i < req.weights.length && active.length < 5; i++) {
    if (req.weights[i] > 0) active.push(i);
  }
  if (req.prompts === 0 || req.mode === 0 || active.length < 2) {
    return stride === 1 && batch === req.batch && !slots.length && !cycle.length;
  }
  if (stride !== (req.mode === 2 ? req.batch : 1) || batch !== (req.mode === 2 ? 1 : req.batch)
    || slots.length !== active.length || !slots.every((slot, i) => slot === active[i])) return false;
  const remaining = active.map(slot => req.weights[slot]);
  const period = remaining.reduce((sum, w) => sum + w, 0);
  return cycle.length === Math.min(period, req.prompts * stride)
    && cycle.every(index => integer(index, 0, active.length - 1) && --remaining[index] >= 0);
}

export function expandResolutionPlan(
  request: ResolutionRequest,
  generation: PowerPrompterGenerationControls,
  result: unknown,
): PowerPrompterResolutionSplitPlanEntry[] {
  if (!isResolutionPlan(result, request)) throw new Error('Invalid resolution plan.');
  const { stride, batch, slots, cycle } = result;
  const targets = generation.resolutionSplit?.targets ?? [];
  const rows = new Array<PowerPrompterResolutionSplitPlanEntry>(request.prompts * stride);
  for (let i = 0; i < rows.length; i++) {
    const targetIndex = cycle.length ? cycle[i % cycle.length] : -1;
    rows[i] = {
      sourceIndex: Math.floor(i / stride),
      targetIndex,
      target: targetIndex < 0 ? null : targets[slots[targetIndex]],
      batchSize: batch,
    };
  }
  return rows;
}

export async function loadResolutionPlan(
  promptCount: number,
  generation: PowerPrompterGenerationControls,
): Promise<PowerPrompterResolutionSplitPlanEntry[]> {
  const split = generation.resolutionSplit;
  const local = () => buildPowerPrompterResolutionSplitPlan(promptCount, generation);
  if (!split?.enabled || !promptCount) return local();
  const request = parseResolutionRequest({
    prompts: Math.max(0, Math.floor(Number(promptCount) || 0)),
    batch: Math.max(1, Math.floor(Number(generation.batchSize) || 1)),
    mode: split.mode === 'batch' ? 2 : 1,
    weights: split.targets.map(t => t.enabled !== false && Number(t.weight) > 0
      ? Math.max(1, Math.floor(Number(t.weight))) : 0),
  });
  if (!request || request.weights.filter(Boolean).length < 2) return local();
  try {
    const response = await fetch('/api/powerprompter/resolution-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(3000),
    });
    if (response.ok) return expandResolutionPlan(request, generation, await response.json());
  } catch {
    // This operation is deterministic and has no side effects. Preserve the
    // exact queue if the local core times out or returns an incompatible plan.
  }
  return local();
}
