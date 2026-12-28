import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CanvasCutoutLedger, CanvasCutoutWorker, cutoutCanceled, requireCutout } from './native/CanvasCutout';
import { generationRules } from './native/GenerationRules';

export interface UmbraCanvasBackgroundRemovalStatus {
  available: boolean;
  provider: 'CPUExecutionProvider';
  model: 'isnet-anime';
  reason?: string;
}

interface ActiveRequest {
  controller: AbortController;
  done: Promise<unknown>;
}

type CutoutRequest = { requestId: string; image: Blob | (() => Promise<ArrayBuffer>); signal?: AbortSignal };
type CutoutResult = { bytes: Uint8Array<ArrayBuffer>; provider: string; filename: string };
const PROVIDER = 'CPUExecutionProvider' as const;

// A canceled upload need not hold a slot until an unrelated shared probe
// or File reader returns. Never race the worker or its owned file writes.
function preparation<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(work).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) abort();
  });
}

export class UmbraUiCanvasBackgroundRemovalService {
  private readonly active = new Map<string, ActiveRequest>();
  private readonly ledger = new CanvasCutoutLedger();
  private cachedStatus: { expires: number; value: UmbraCanvasBackgroundRemovalStatus } | null = null;
  private checkingStatus: Promise<UmbraCanvasBackgroundRemovalStatus> | null = null;

  constructor(private readonly rootDir: string, private readonly sourceDir = rootDir,
    private readonly launch: typeof spawn = spawn) {}

  private async directory(prefix: string) {
    const parent = join(this.rootDir, 'User', 'Temp', 'CanvasBackgroundRemoval');
    const template = join(parent, prefix);
    try { return await mkdtemp(template); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      await mkdir(parent, { recursive: true });
      return mkdtemp(template);
    }
  }

  private async python(): Promise<string> {
    const root = join(this.rootDir, 'Tools', 'ComfyUI');
    const candidates = process.platform === 'win32'
      ? ['venv', '.venv'].map(folder => join(root, folder, 'Scripts', 'python.exe'))
      : ['venv', '.venv'].flatMap(folder => ['python3', 'python'].map(name => join(root, folder, 'bin', name)));
    for (const candidate of candidates) {
      if (await access(candidate).then(() => true, () => false)) return candidate;
    }
    throw new Error("Canvas CPU background removal needs Umbra's managed ComfyUI Python environment. ComfyUI itself can stay stopped.");
  }

  private async helper(args: string[], signal: AbortSignal, directory: string): Promise<Record<string, unknown>> {
    signal.throwIfAborted();
    const script = join(this.sourceDir, 'backend', 'python', 'canvas_background_removal.py');
    await access(script).catch(() => { throw new Error('The Canvas CPU background-removal helper is missing.'); });
    const python = await this.python();
    const cancelFile = join(directory, 'cancel');
    const worker = new CanvasCutoutWorker();
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      const child = this.launch(python, [script, '--model', join(this.rootDir, 'Tools', 'ComfyUI', 'models', 'rembg', 'isnet-anime.onnx'), '--cancel-file', cancelFile, ...args], {
        cwd: this.rootDir,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', CUDA_VISIBLE_DEVICES: '-1', HF_HUB_OFFLINE: '1', PIP_NO_INDEX: '1' },
      });
      let stdout = '', stderr = '';
      let signaling: Promise<boolean> | undefined;
      const stop = (event: 'abort' | 'timeout') => {
        if (worker.next(event) !== 'stop') return;
        // Signal the isolated helper, including Windows' venv child. The
        // directory remains owned until close and this write both settle.
        signaling = writeFile(cancelFile, '').then(() => false, () => true);
      };
      const abort = () => stop('abort');
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      const timer = setTimeout(() => stop('timeout'), worker.timeout);
      child.stdout.on('data', chunk => { stdout = (stdout + String(chunk)).slice(-worker.tail); });
      child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-worker.tail); });
      const finish = async (event: 'error' | 'close', code: number | null, error?: Error) => {
        if (worker.next(event) !== 'join') return;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        const signalFailed = await signaling;
        switch (worker.next('settle', signal.aborted, signalFailed, code !== 0)) {
          case 'spawn-error': throw error;
          case 'signal-error': throw new Error('The CPU background-removal worker could not be signaled to stop.');
          case 'canceled': throw cutoutCanceled();
          case 'timeout': throw new Error('CPU background removal timed out. Its worker was stopped; the original layer was kept.');
          case 'diagnostic': {
            let message = 'CPU background removal failed. The original layer was kept.';
            try { message = String(JSON.parse(stderr.trim()).error || message); } catch { /* Never expose raw runtime diagnostics. */ }
            throw new Error(message);
          }
          case 'success':
            try { resolve(JSON.parse(stdout.trim())); return; } catch { /* invalid response */ }
        }
        throw new Error('The CPU background-removal worker returned invalid output.');
      };
      child.once('error', error => { void finish('error', null, error).catch(reject); });
      child.once('close', code => { void finish('close', code).catch(reject); });
    });
  }

  async status(): Promise<UmbraCanvasBackgroundRemovalStatus> {
    const rules = generationRules();
    const reuse = rules.canvasCutoutProbe(0, Date.now(), this.cachedStatus?.expires ?? -Infinity, +!!this.checkingStatus, 0);
    if (reuse === 1) return this.cachedStatus!.value;
    if (reuse === 2) return this.checkingStatus!;
    this.checkingStatus = (async (): Promise<UmbraCanvasBackgroundRemovalStatus> => {
      let directory: string | undefined;
      try {
        directory = await this.directory('probe-');
        const probe = await this.helper(['--probe'], new AbortController().signal, directory);
        return { available: probe.available === true, provider: PROVIDER, model: 'isnet-anime' };
      } catch (error) {
        return { available: false, provider: PROVIDER, model: 'isnet-anime', reason: String((error as Error).message || error) };
      } finally {
        if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
      }
    })();
    try {
      const value = await this.checkingStatus;
      this.cachedStatus = { expires: rules.canvasCutoutProbe(1, Date.now(), 0, 0, +value.available), value };
      return value;
    } finally { this.checkingStatus = null; }
  }

  private async execute(options: CutoutRequest, signal: AbortSignal, owned: () => boolean): Promise<CutoutResult> {
    const status = await preparation(this.status(), signal);
    requireCutout('probe', signal, owned(), status);
    // The route passes the original File directly. Deferred readers remain
    // supported without materializing a second copy of form uploads.
    const source = typeof options.image === 'function'
      ? new Uint8Array(await preparation(options.image(), signal)) : options.image;
    const inputSize = source instanceof Uint8Array ? source.byteLength : source.size;
    requireCutout('input', signal, owned(), { size: inputSize });
    // Never adopt or recursively remove a folder named by a caller. Even
    // another instance with the same request ID gets its own private files.
    const directory = await this.directory('cutout-');
    let bytes: Uint8Array<ArrayBuffer>;
    let size: number, observed: number, read = 0;
    try {
      signal.throwIfAborted();
      const input = join(directory, 'source');
      const output = join(directory, 'cutout.png');
      const written = await Bun.write(input, source);
      requireCutout('input', signal, owned(), { size: inputSize, read: written });
      const result = await this.helper(['--input', input, '--output', output], signal, directory);
      requireCutout('result', signal, owned(), { result });
      // Read exactly the inspected size from one descriptor, never a
      // replacement path. A partial or growing file cannot be published.
      const file = await open(output, 'r');
      try {
        size = (await file.stat()).size;
        requireCutout('output', signal, owned(), { size });
        bytes = new Uint8Array(size);
        while (read < size) {
          const { bytesRead } = await file.read(bytes, read, size - read, read);
          signal.throwIfAborted();
          if (!bytesRead) break;
          read += bytesRead;
        }
        observed = (await file.stat()).size;
      } finally { await file.close(); }
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
    requireCutout('complete', signal, owned(), { size, read, observed });
    return { bytes, provider: PROVIDER, filename: 'canvas-cutout.png' };
  }

  async remove(options: CutoutRequest): Promise<CutoutResult> {
    const id = options.requestId.toLowerCase();
    this.ledger.request(id, false, this.active.size, this.active.has(id), options.signal?.aborted);
    const controller = new AbortController();
    const owned = () => this.active.get(id)?.controller === controller;
    const abort = () => controller.abort();
    options.signal?.addEventListener('abort', abort, { once: true });
    const done = this.execute(options, controller.signal, owned).finally(() => {
      options.signal?.removeEventListener('abort', abort);
      if (owned()) this.active.delete(id);
    });
    this.active.set(id, { controller, done });
    return done;
  }

  async cancel(requestId: string): Promise<{ stopped: boolean }> {
    const id = requestId.toLowerCase();
    this.ledger.request(id, true);
    const request = this.active.get(id);
    if (request) {
      request.controller.abort();
      await request.done.catch(() => undefined);
    }
    return { stopped: true };
  }
}
