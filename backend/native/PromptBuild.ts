import { randomUUID } from 'node:crypto';
import { closeBloodLane, runBlood } from './BloodSession';
import { projectPromptBuild } from './PromptProjection';
import type { PowerPrompterQueueMode } from '../../shared/power-prompter/queueCore';

type Document = Parameters<typeof import('../../shared/power-prompter/queuePromptBuilder').buildQueuePromptsFromCards>[0];
type Result = ReturnType<typeof import('../../shared/power-prompter/queuePromptBuilder').buildQueuePromptsFromCards>;
type Row = { prompt: string; cards: number[]; set: number; seed: string; folder: string; name: string };
type Page = { rows: Row[]; done: boolean; truncated: boolean; count: number; collapse: boolean };

export async function buildQueuePromptsNative(
  document: Pick<Document, 'activeQueueSet' | 'cards' | 'styleSeedMode'>,
  mode: PowerPrompterQueueMode,
  options: Record<string, unknown> = {},
  signal?: AbortSignal,
): Promise<Result> {
  signal?.throwIfAborted();
  const { tokens, request } = projectPromptBuild(document, mode, options);
  const result: Result = {
    prompts: [], promptEntries: [], promptSetIds: [], promptOutputSubfolders: [],
    promptStyleNames: [], promptSeedGroupIds: [], truncated: false, warnings: [], randomApplied: false,
  };
  const lane = randomUUID();
  const deadline = performance.now() + 120_000;
  let payload: object = request;
  try {
    for (;;) {
      signal?.throwIfAborted();
      if (performance.now() >= deadline) throw new Error('Prompt build timed out. Reduce the prompt limit or number of variants.');
      const page = await runBlood<Page>('prompt-build', payload, { lane, keepAlive: true });
      signal?.throwIfAborted();
      for (const row of page.rows) {
        const preview = row.cards.map(index => {
          if (!tokens[index]) throw new Error('Invalid prompt builder token.');
          return tokens[index];
        });
        result.prompts.push(row.prompt);
        result.promptEntries.push({ prompt: row.prompt, tokens: preview });
        result.promptSetIds.push(row.set);
        result.promptOutputSubfolders.push(row.folder);
        result.promptStyleNames.push(row.name);
        result.promptSeedGroupIds.push(row.seed);
      }
      if (page.done) {
        result.truncated = page.truncated;
        if (request.countOnly) result.estimatedPromptCount = page.count;
        if (page.collapse) result.promptOutputSubfolders.fill('');
        return result;
      }
      payload = { next: true };
    }
  } finally {
    await closeBloodLane('prompt-build', lane);
  }
}

// The legacy wire shape is columnar. Serialize it incrementally to avoid a
// second, potentially much larger, JSON string on the main server thread.
function* responseParts(result: Result, durationMs: number) {
  yield '{"success":true,"result":{';
  let prefix = '';
  for (const [key, value] of Object.entries(result)) {
    yield prefix + JSON.stringify(key) + ':';
    prefix = ',';
    if (!Array.isArray(value)) {
      yield JSON.stringify(value);
      continue;
    }
    yield '[';
    for (let i = 0; i < value.length; i++) yield (i ? ',' : '') + JSON.stringify(value[i]);
    yield ']';
  }
  yield '},"source":"backend","durationMs":' + JSON.stringify(durationMs) + '}';
}

export function promptBuildResponse(result: Result, durationMs: number, corsHeaders: Record<string, string>): Response {
  const headers = new Headers(corsHeaders);
  headers.set('Content-Type', 'application/json');
  const parts = responseParts(result, durationMs);
  const encoder = new TextEncoder();
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      let buffer = '';
      while (buffer.length < 64 * 1024) {
        const part = parts.next();
        if (part.done) {
          if (buffer) controller.enqueue(encoder.encode(buffer));
          controller.close();
          return;
        }
        buffer += part.value;
      }
      controller.enqueue(encoder.encode(buffer));
    },
    cancel() { parts.return(); },
  }), { headers });
}

