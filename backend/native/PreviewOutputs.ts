import { generationRules } from './GenerationRules';
import { outputReceipts } from './JobState';
import { runnerReceipts, writeRunnerReceipts } from './Runner';
import type { planOutputPublication } from './OutputMetadata';

type Settings = { outputOwner?: string; outputMode?: string };
type Row = Record<string, unknown>;
type Output = Row & { fullpath: string };
type Receipt = Output & { ppuid: string; umbra_power_prompter: Row };
type Review = { promptIndex: number; promptId: string };
type Request = { prompts: readonly Review[] };
type Task = {
  canceled: boolean; abortController: AbortController; promptIds: readonly string[];
  officialExecutionTarget?: unknown; removedPromptIndices: ReadonlySet<number>; interruptedPromptIndices: ReadonlySet<number>;
};
type Publication = Awaited<ReturnType<typeof planOutputPublication>>;
type Live = () => boolean;

export function savedOutputOwner(task: Task | undefined, signal: AbortSignal | undefined, index: number, id: string,
  current: () => Task | undefined, controller: () => Request | null) {
  const target = task?.officialExecutionTarget;
  const origin = controller();
  const initial = origin?.prompts[index];
  const initialId = initial?.promptId;
  const api = generationRules();
  return () => {
    const prompt = origin?.prompts[index];
    const sameRequest = controller() === origin && (prompt
      ? api.previewReceipt(1, 1, +(prompt.promptIndex === index),
        +(prompt.promptId === id || !initialId && !prompt.promptId)) === 10
      : !initial);
    return !!api.previewSavedState(+(!task || task === current()), +!!task?.canceled,
      +!!(signal?.aborted || task?.abortController.signal.aborted), +!!task?.removedPromptIndices.has(index),
      +!!task?.interruptedPromptIndices.has(index), +(!task || task.promptIds[index] === id),
      +(task?.officialExecutionTarget === target), +sameRequest);
  };
}

export function savedOutputPrivacy(metadata: string, output: string, prompt: string) {
  return generationRules().previewReceipt(0, +(metadata === 'nsfw'), +(output === 'nsfw'), +(prompt === 'nsfw'))
    ? 'nsfw' as const : 'normal' as const;
}

// Never iterate the frames appended during this operation. The original
// source count is fixed and the second pass uses the published paths.
export async function prepareSavedFiles(
  publication: Publication, generation: Settings | undefined, promptIndex: number,
  route: string, live: Live, host: {
    publish(raw: Row): Promise<{ sourcePath: string; fullpath: string; filename: string }>;
    video(output: Output): boolean;
    frame(output: Output): Promise<Output | undefined>;
  },
) {
  const api = generationRules();
  const sources = outputReceipts(publication.sources, generation, promptIndex, false);
  const files: Output[] = sources.map(({ output }) => ({ ...output.raw, fullpath: output.fullpath }));
  const mode = ['direct', 'publish', 'frames', 'publishFrames'].indexOf(route);
  if (mode < 0) throw new Error('Invalid saved output delivery route.');
  let step = 0, index = 0;
  for (;;) {
    const owned = live();
    const video = owned && step >= 2 && index < sources.length && host.video(files[index]);
    step = api.previewSavedStep(step, index, sources.length, +owned, mode, +video, 0, 0, 0);
    if (step === 5) return files;
    if (step === 1) {
      const moved = await host.publish(sources[index].output.raw);
      if (moved.fullpath !== moved.sourcePath) Object.assign(files[index], {
        fullpath: moved.fullpath, filename: moved.filename, subfolder: '',
      });
    } else if (step === 2) {
      index = 0;
      continue;
    } else if (step === 3) {
      const frame = await host.frame(files[index]);
      if (frame) files.push(frame);
    } else if (step !== 4) throw new Error('Invalid saved output operation.');
    index++;
  }
}

export async function indexSavedFiles(files: Output[], generation: Settings | undefined, promptIndex: number, promptId: string,
  metadata: Row | null | undefined, host: {
    uid(): string;
    parse(path: string): Promise<{ positive_prompt?: string }>;
    stamp(path: string, json: string): Promise<unknown>;
    write(receipt: { ppuid: string; outputPath: string; savedAt: string; metadata: Row }): Promise<unknown>;
    failed(event: string, fields: Row): void;
  }) {
  const base = metadata?.umbra_power_prompter && typeof metadata.umbra_power_prompter === 'object'
    ? metadata.umbra_power_prompter as Row : {};
  const receipts = outputReceipts(files, generation, promptIndex, typeof base.originalPrompt === 'string');
  const plan = runnerReceipts(receipts);
  // Durable receipts follow already-created files even if the UI owner
  // goes away during an asynchronous copy or frame export.
  const stamped: Receipt[] = await writeRunnerReceipts(receipts, plan.writers, async ({ output, stamp, parse }, outputIndex) => {
    const ppuid = host.uid();
    const savedAt = new Date().toISOString();
    const fields: Row = { ...base, version: 2, ppuid, promptId, promptIndex, outputIndex, outputCount: receipts.length, savedAt };
    const fullpath = String(output.fullpath || '').trim();
    if (stamp) {
      try {
        const saved = parse ? await host.parse(fullpath) : undefined;
        if (generationRules().previewReceipt(2, +stamp, +parse, +(typeof saved?.positive_prompt === 'string')) === 2) {
          fields.generationPrompt = saved!.positive_prompt;
        }
        await host.stamp(fullpath, JSON.stringify(fields));
      } catch (error: any) {
        host.failed('backend_queue_ppuid_embed_failed', {
          promptIndex, promptId, outputIndex, path: fullpath,
          error: String(error?.message || error || 'Failed to embed Power Prompter metadata.'),
        });
      }
    }
    try {
      await host.write({ ppuid, outputPath: fullpath, savedAt, metadata: fields });
    } catch (error: any) {
      host.failed('backend_queue_ppuid_receipt_failed', {
        promptIndex, promptId, outputIndex, ppuid,
        error: String(error?.message || error || 'Failed to index the Power Prompter receipt.'),
      });
    }
    return { ...output, ppuid, umbra_power_prompter: fields };
  });
  return { stamped, plan, base };
}

export async function deliverSavedFiles(stamped: Receipt[], plan: ReturnType<typeof runnerReceipts>, live: Live,
  host: {
    image(primary: Receipt | undefined): Promise<void>;
    latest(outputs: Receipt[]): void;
    completion(output: Receipt): Promise<boolean>;
  }) {
  const api = generationRules();
  let index = 0, claimed = false, step = 5;
  for (;;) {
    step = api.previewSavedStep(step, index, stamped.length, +live(), 0, 0, +plan.image, +plan.completion, +claimed);
    if (step === 0) return false;
    if (step === 6) await host.image(stamped[plan.primary]);
    else if (step === 7) host.latest(plan.latest.map(i => stamped[i]));
    else if (step === 8) claimed = await host.completion(stamped[index++]);
    else if (step === 9) return true;
    else throw new Error('Invalid saved output delivery operation.');
  }
}

export function savedOutputEvent(requestId: string, promptIndex: number, promptId: string, mediaType: string,
  savedAt: number, publication: Publication, stamped: Receipt[], base: Row) {
  const { labels, shared, tag, includePrompt } = publication;
  return {
    type: 'queue_saved_outputs', savedAt, requestId, promptIndex, promptId, mediaType,
    ...labels, source: 'backend_pipeline', ...shared,
    ...(includePrompt ? { umbra_power_prompter: stamped[0]?.umbra_power_prompter || base } : {}),
    outputs: stamped.map(output => ({
      ...output, ...labels, tags: [tag], ...shared,
      ...(includePrompt ? { umbra_power_prompter: output.umbra_power_prompter } : {}),
    })),
  };
}
