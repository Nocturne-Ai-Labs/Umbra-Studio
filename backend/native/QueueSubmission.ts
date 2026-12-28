import { generationRules } from './GenerationRules';
import { initialControllerRows } from './Controller';
import { normalizePowerPrompterQueueRequestOrigin } from './WorkflowRequest';

const capacity = 512;
const width = 3;
let pointer: number | undefined;
let page: Float64Array | undefined;
function scratch() {
  const api = generationRules();
  pointer ??= api.blood_alloc(capacity * width * 8, 16);
  if (!page || page.buffer !== api.memory.buffer) page = new Float64Array(api.memory.buffer, pointer, capacity * width);
  return { api, pointer, page };
}

const placements = ['end', 'interrupt', 'next'] as const;
export function normalizePowerPrompterQueuePlacement(value: unknown) {
  const text = String(value || '').trim();
  const { api, pointer } = scratch();
  const units = new Uint16Array(api.memory.buffer, pointer, 16);
  const count = Math.min(units.length, text.length);
  for (let i = 0; i < count; i++) units[i] = text.charCodeAt(i);
  return placements[api.submissionPlacement(pointer, count)];
}

type Loaded = { selectedPipeline?: { modelFamily?: string }; item: { name: string } };
type Override = { queuePlacement?: unknown; preservePaused?: boolean };

// Both admission and the later worker start project from the original
// state. The worker may receive updated columns or placement after edits.
export function submissionFields(data: any, state: Record<string, any>, loaded: Loaded,
  work?: Override, paused = false) {
  const pause = work?.preservePaused;
  const bits = generationRules().submissionChoice(+!!data?.mode, +!!state.mode,
    +(state.activeQueueSet != null), +(state.activeSetId != null), +(work?.queuePlacement != null),
    +(data?.queuePlacement != null), +(data?.queueOrigin != null), pause == null ? 0 : pause === true ? 2 : 1,
    +paused, +!!loaded.selectedPipeline?.modelFamily);
  const mode = ['prompt', data?.mode, state.mode][bits & 3];
  const activeSetId = [1, state.activeQueueSet, state.activeSetId][(bits >> 2) & 3];
  const placement = [state.queuePlacement, work?.queuePlacement, data?.queuePlacement][(bits >> 4) & 3];
  return {
    mode, activeSetId,
    queuePlacement: normalizePowerPrompterQueuePlacement(placement),
    origin: normalizePowerPrompterQueueRequestOrigin(bits & 64 ? data.queueOrigin : state.queueOrigin),
    preservePaused: !!(bits & 128),
    pipelineName: bits & 256 ? loaded.selectedPipeline!.modelFamily! : loaded.item.name,
  };
}

type Generation = { seed: number };
type PromptColumns<G> = {
  prompts: string[];
  promptSetIds: number[];
  promptOutputSubfolders: string[];
  promptStyleNames: string[];
  generationByPrompt: G[];
  removedPromptIndices?: ReadonlySet<number>;
};

export function submissionPrompts<G extends Generation>(
  options: PromptColumns<G>, requestId: string, activeSetId: number, limit: number, now: number,
  fallback: () => G, normalize: (values: G[]) => G[],
) {
  const controls = options.prompts.map((_, index) => options.generationByPrompt[index] || fallback());
  const normalized = normalize(controls);
  const initial = initialControllerRows(options.prompts.length, options.removedPromptIndices);
  // Finish all callbacks and string/number conversions before taking the
  // scratch page. Their own rules can reenter this adapter or grow memory.
  const assigned = new Uint8Array(options.prompts.length);
  const prompts = options.prompts.map((prompt, index) => {
    const removed = initial?.[index] === 6;
    const setId = options.promptSetIds[index];
    assigned[index] = +(setId != null);
    return {
      requestId,
      promptIndex: index,
      prompt: String(prompt || ''),
      promptId: '',
      seed: Number(controls[index].seed),
      generation: normalized[index],
      setId: Number(setId),
      outputSubfolder: String(options.promptOutputSubfolders[index] || '').trim(),
      styleName: String(options.promptStyleNames[index] || '').trim(),
      status: removed ? 'canceled' as const : 'pending' as const,
      ...(removed ? { error: 'removed' } : {}),
      updatedAt: now,
    };
  });
  const { api, pointer, page } = scratch();
  for (let offset = 0; offset < prompts.length; offset += capacity) {
    const count = Math.min(capacity, prompts.length - offset);
    for (let i = 0; i < count; i++) {
      const row = prompts[offset + i];
      page[i * width] = assigned[offset + i];
      page[i * width + 1] = row.setId;
      page[i * width + 2] = row.seed;
    }
    if (!api.submissionRows(pointer, count * width, activeSetId, limit)) throw new Error('Invalid submitted queue rows.');
    for (let i = 0; i < count; i++) {
      const row = prompts[offset + i];
      row.setId = page[i * width];
      row.seed = page[i * width + 1];
    }
  }
  return prompts;
}

type QueueWork = { requestId: string; queuePlacement?: unknown; admissionGate?: { status: string } };
export type SubmissionOwner<W extends QueueWork> = {
  requestId: string;
  work: W;
  slot: number;
  gate: W['admissionGate'];
  history: unknown;
};

// Compare identities, not just request IDs. Callback-driven reordering can
// move our slot while replacing the work or gate transfers ownership.
export function submissionOwner<W extends QueueWork>(
  stage: 'install' | 'interrupt', owner: SubmissionOwner<W>, queue: W[],
  occupied = false, history?: unknown,
) {
  const { slot, work, gate } = owner;
  const current = queue[slot] === work ? slot : queue.indexOf(work);
  const code = generationRules().submissionOwner(+(stage === 'interrupt'), +(current >= 0 && work.requestId === owner.requestId),
    +(work.admissionGate === gate), +(gate?.status === 'rejected'), +occupied,
    +(history === owner.history), +!!gate, +(work.queuePlacement === 'interrupt'));
  if (code === 2 && current >= 0) queue.splice(current, 1);
  return code === 1 || code === 3;
}
