import { parseUmbraUiPipelineTargetId } from './native/PipelineCatalog';
import { runBlood } from './native/BloodSession';

type RecordValue = Record<string, any>;

interface SavedQueueSummary {
  id: string;
  name: string;
  savedAt: number;
  file: string | null;
  promptCount: number;
  activeSetId: number;
  mode: 'prompt' | 'selected' | 'variants';
}

function queueCommand<T>(action: string, payload: object, lane = 'queue-read') {
  return runBlood<T>('saved-queue', { action, ...payload }, { lane, timeoutMs: 120_000 });
}

// The HTTP adapter supplies a trusted root and shares the existing generation
// schema with live jobs. Only Blood reads, indexes and commits portable files.
export class PowerPrompterSavedQueueStore {
  constructor(private readonly directory: string) {}

  async list(): Promise<SavedQueueSummary[]> {
    const rows = await queueCommand<SavedQueueSummary[]>('list', { directory: this.directory }, 'queue-list');
    return rows.map(({ id, name, savedAt, file, promptCount, activeSetId, mode }) =>
      ({ id, name, savedAt, file, promptCount, activeSetId, mode }))
      .sort((a, b) => b.savedAt - a.savedAt || a.name.localeCompare(b.name));
  }

  async load(id: string): Promise<unknown | null> {
    if (!id || id === 'queue-state') return null;
    const item = await queueCommand<{ document: unknown } | null>('load', { directory: this.directory, id });
    return item?.document ?? null;
  }

  async save(document: { id: string; snapshot: unknown }) {
    const result = await queueCommand<{ indexed: boolean }>('save', {
      directory: this.directory, id: document.id, document,
    }, 'queue-write');
    if (!result.indexed) console.warn('[PowerPrompter] Saved queue index unavailable. Listing will read the snapshot.');
  }

  async delete(id: string) {
    if (!id || id === 'queue-state') return false;
    return queueCommand<boolean>('delete', { directory: this.directory, id }, 'queue-write');
  }

  clearState() {
    return queueCommand<boolean>('clear-state', { directory: this.directory }, 'queue-write');
  }
}

interface SavedQueueRequest {
  requestId: string;
  origin: string;
  mode: string;
  activeSetId: number;
  pipelineId: string;
  dispatchDelayMs?: number;
  prompts: Array<{
    promptIndex: number;
    status: string;
    prompt: string;
    generation: unknown;
    seed: number;
    setId: number;
    outputSubfolder: string;
    styleName: string;
  }>;
}

export function buildRemainingPowerPrompterQueueSnapshot(
  state: { paused: boolean; requests: SavedQueueRequest[] },
  snapshots: Map<string, RecordValue>,
): Promise<RecordValue> {
  const requests = state.requests.filter(({ origin }) => origin === 'power_prompter').map(request => {
    const { requestId, origin, mode, activeSetId, pipelineId, dispatchDelayMs, prompts } = request;
    const snapshot = snapshots.get(requestId);
    // Keep unrelated workflow data, completed generations and live controller
    // objects out of the native request. The frozen copy is sent in one frame.
    const source = snapshot && {
      promptEntries: snapshot.promptEntries, promptSeedGroupIds: snapshot.promptSeedGroupIds,
      groupSnapshots: snapshot.groupSnapshots, file: snapshot.file, dispatchDelayMs: snapshot.dispatchDelayMs,
    };
    return { requestId, origin, mode, activeSetId, pipelineId, dispatchDelayMs, source,
      prompts: prompts.filter(prompt => prompt.status === 'pending' || prompt.status === 'running' || prompt.status === 'submitting'),
    };
  });
  return queueCommand<RecordValue>('capture', { paused: state.paused, requests }, 'queue-project');
}

export async function splitSavedPowerPrompterQueue(snapshot: RecordValue): Promise<Array<{
  mode: string; prompts: string[]; state: RecordValue;
}>> {
  const groups = await queueCommand<RecordValue[]>('split', { document: snapshot }, 'queue-project');
  return groups.map(({ mode, prompts, generationByPrompt, targetBridgeId, activeSetId, file, ...group }) => {
    // The pipeline catalog is shared with the UI and live queue admission.
    const pipeline = parseUmbraUiPipelineTargetId(targetBridgeId);
    if (!pipeline) throw new Error('Saved queue has no supported Umbra pipeline.');
    return {
      mode, prompts,
      state: {
        ...group, queueOrigin: 'power_prompter', queueTargetType: 'pipeline', targetBridgeId, pipeline,
        sourceFile: file, file, activeSetId, activeQueueSet: activeSetId,
        prompts, activePrompt: prompts[0], generation: generationByPrompt[0], generationByPrompt,
        promptEntries: snapshot.promptEntries ? group.promptEntries : undefined,
        editorSnapshot: group.editorSnapshot ?? undefined,
        randomApplied: true, restoredSavedQueue: true,
      },
    };
  });
}
