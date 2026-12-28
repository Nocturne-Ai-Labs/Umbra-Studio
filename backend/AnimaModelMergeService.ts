import { spawn, type ChildProcess } from 'node:child_process';
import { generationRules } from './native/GenerationRules';
import { MergeAction, MergeEvent } from './native/MergeState';
import { mergeMode, mergeService, workerEvent, workerExit, type AnimaMergeJob, type MergeInput, type MergeOwner } from './native/AnimaMerge';

export { mergeMode, normalizeMergeOptions, type AnimaMergeJob } from './native/AnimaMerge';

type MergeConfig = { modelsRoot: string; python: string; comfyRoot?: string };

export class AnimaModelMergeService {
  private job: AnimaMergeJob | null = null;
  private worker: ChildProcess | null = null;
  private forceTimer?: ReturnType<typeof setTimeout>;
  private owner?: MergeOwner;
  private marker?: Promise<void>;
  private opening?: Promise<void>;
  private settling?: Promise<void>;
  constructor(private config: () => MergeConfig | Promise<MergeConfig>, private script: string, private workRoot: string) {}

  async catalog() { return mergeService.catalog((await this.config()).modelsRoot); }
  async loras() { return mergeService.loras((await this.config()).modelsRoot); }
  async loraInfo(id: unknown) { return mergeService.words((await this.config()).modelsRoot, id); }
  blueprint(id: unknown) { return mergeService.blueprint(this.workRoot, id); }
  importBlueprint(input: unknown) { return mergeService.import(this.workRoot, input); }
  blueprints() { return mergeService.blueprints(this.workRoot); }
  recipes() { return mergeService.recipes(this.workRoot); }
  saveRecipe(input: { id?: unknown; title?: unknown; setup?: MergeInput }) { return mergeService.save(this.workRoot, input); }
  deleteRecipe(id: unknown) { return mergeService.delete(this.workRoot, id); }

  protected spawnWorker(python: string) {
    return spawn(python, ['-u', this.script], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CUDA_VISIBLE_DEVICES: '-1', PYTORCH_NVML_BASED_CUDA_CHECK: '0', OMP_NUM_THREADS: '2' } });
  }

  private run(python: string, request: Record<string, unknown>, onEvent?: (event: Record<string, unknown>) => void) {
    const child = this.spawnWorker(python);
    // Register before sending input. A synchronous pipe failure can close
    // a worker before run returns. Inspections never own the merge slot.
    if (request.action === 'merge') this.worker = child;
    let closed = false;
    let buffer = '', errors = '';
    let result: Record<string, unknown> | undefined;
    let failure: Error | undefined;
    const fail = (error: Error) => {
      if (failure) return;
      failure = error;
      buffer = '';
      if (!closed) child.kill('SIGKILL');
    };
    const consume = (line: string) => {
      if (failure || !line.trim()) return;
      let event: Record<string, unknown>;
      try { event = JSON.parse(line); } catch { return; }
      if (!event || typeof event !== 'object' || Array.isArray(event)) return;
      switch (workerEvent(request, event)) {
        case 'ignore': return;
        case 'fail': failure = new Error(event.error as string); return;
        case 'hold': result = event; return;
        case 'inspection': result = event; break;
      }
      try { onEvent?.(event); } catch (error) { fail(error instanceof Error ? error : new Error(String(error))); }
    };
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      if (failure || closed) return;
      if (buffer.length + chunk.length > 4 * 1024 * 1024) { fail(new Error('Merge worker output exceeded the response limit.')); return; }
      buffer += String(chunk);
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) consume(line);
    });
    child.stderr.on('data', (chunk) => { errors = (errors + String(chunk)).slice(-2000); });
    child.stdin.on('error', fail);
    child.stdout.on('error', fail);
    child.stderr.on('error', fail);
    const done = new Promise<Record<string, unknown>>((accept, reject) => {
      child.on('error', fail);
      // Keep ownership until close: cleanup must not race a still-writing worker.
      child.on('close', (code) => {
        if (closed) return;
        closed = true;
        if (this.worker === child) {
          this.worker = null;
          clearTimeout(this.forceTimer);
          this.forceTimer = undefined;
        }
        consume(buffer);
        buffer = '';
        try {
          const receipt = workerExit(request, failure, code, errors, result);
          if (receipt.publish) onEvent?.(receipt.result);
          accept(receipt.result);
        } catch (error) { reject(error); }
      });
    });
    try { child.stdin.end(JSON.stringify(request)); } catch (error) { fail(error instanceof Error ? error : new Error(String(error))); }
    return { child, done };
  }

  async inspect(a: unknown, b: unknown, modeInput?: unknown) {
    const mode = mergeMode(modeInput);
    const config = await this.config();
    const request = await mergeService.inspect(config.modelsRoot, { a, b, mode });
    const { child, done } = this.run(config.python, request);
    const timeout = setTimeout(() => child.kill(), 30000);
    try { return await done; } finally { clearTimeout(timeout); }
  }

  status() { return this.job; }

  private action(event: MergeEvent, owner = this.worker) {
    return generationRules().mergeState(event, +!!this.opening, +!!(owner && owner === this.worker),
      +!!this.settling, +(this.forceTimer !== undefined));
  }

  async start(input: MergeInput) {
    if (this.action(MergeEvent.Start) !== MergeAction.Admit) throw new Error('A model merge is already running.');
    let release!: () => void;
    this.opening = new Promise<void>(ready => { release = ready; });
    try {
      const config = await this.config();
      const { job, request, owner } = await mergeService.start(this.workRoot, config.modelsRoot, config.comfyRoot, input);
      const { done } = this.run(config.python, request, event => {
        if (typeof event.phase === 'string') job.phase = event.phase;
        if (typeof event.family === 'string') job.family = event.family;
        if (typeof event.progress === 'number') job.progress = event.progress;
        if (typeof event.processed === 'number') job.processed = event.processed;
        if (typeof event.total === 'number') job.total = event.total;
      });
      this.job = job;
      this.owner = owner;
      // Close relinquishes the child. Retain this slot until the marker and
      // native cleanup have both completed, including a failed disk write.
      this.settling = done.then(() => undefined, error => error as Error).then(async error => {
        await this.marker?.catch(() => undefined);
        try {
          const phase = await mergeService.finish(owner, !!error && job.phase !== 'completed');
          if (phase && error) { job.phase = phase; job.error = error.message; }
        } catch (cleanup) {
          if (job.phase !== 'completed') job.phase = 'failed';
          job.error = error?.message ?? (cleanup instanceof Error ? cleanup.message : String(cleanup));
        } finally {
          this.marker = undefined;
          this.owner = undefined;
          this.settling = undefined;
        }
      });
      return job;
    } finally { this.opening = undefined; release(); }
  }

  private writeMarker() {
    if (!this.owner) return Promise.reject(new Error('No active merge job.'));
    return this.marker ??= mergeService.mark(this.owner).catch(error => {
      this.marker = undefined;
      throw error;
    });
  }

  cancel() { return this.stop(MergeEvent.Cancel); }
  shutdown() { return this.stop(MergeEvent.Shutdown); }

  private async stop(event: MergeEvent.Cancel | MergeEvent.Shutdown) {
    // An unused service should not load WASM solely to shut down.
    if (!this.opening && !this.worker && !this.settling) return;
    let action = this.action(event);
    if (action === MergeAction.WaitOpen) {
      await this.opening;
      action = this.action(event);
    }
    const worker = this.worker;
    const settled = this.settling;
    if (action === MergeAction.Drain) return settled;
    if (action !== MergeAction.Mark || !worker) return;
    if (event === MergeEvent.Shutdown) {
      // A full disk can prevent the cooperative marker. Still stop only the
      // captured worker and drain cleanup before reporting the write error.
      try {
        await this.writeMarker();
      } finally {
        if (this.action(MergeEvent.ShutdownMarked, worker) === MergeAction.Kill) worker.kill();
        await settled;
      }
      return;
    }
    await this.writeMarker();
    action = this.action(MergeEvent.CancelMarked, worker);
    if (action === MergeAction.Arm) {
      this.forceTimer = setTimeout(() => { if (this.worker === worker) worker.kill(); }, 30000);
    }
  }
}
