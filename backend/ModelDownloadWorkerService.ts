import { generationRules } from './native/GenerationRules';
import { workerLines } from './native/FileWorker';
import { DownloadRequests } from './native/DownloadLifecycle';
import { join } from 'path';
import { spawn, type ChildProcess } from 'child_process';

type ModelDownloadJobStatus = 'queued' | 'downloading' | 'completed' | 'failed' | 'cancelled';

export interface ModelDownloadJob {
  jobId: string;
  status: ModelDownloadJobStatus;
  downloadUrl: string;
  fileName: string;
  modelType: string;
  destinationRoot: string;
  useExactDestination?: boolean;
  destinationFolder: string;
  destinationPath: string;
  bytesTotal: number;
  bytesDownloaded: number;
  progress: number;
  error?: string;
  startedAt: number;
  finishedAt: number;
  cancelledAt: number;
  createdAt: number;
}

export type ModelDownloadWorkerRequest =
  | { id: string; type: 'list'; payload: Record<string, never> }
  | { id: string; type: 'dismiss'; payload: { jobIds: string[] } }
  | {
      id: string;
      type: 'start';
      payload: {
        jobId: string;
        downloadUrl: string;
        fileName: string;
        modelType: string;
        destinationRoot: string;
        allowedRootRealPath: string;
        useExactDestination?: boolean;
        civitaiToken?: string;
        snapshot?: unknown;
      };
    }
  | {
      id: string;
      type: 'status';
      payload: {
        jobId: string;
      };
    }
  | {
      id: string;
      type: 'cancel';
      payload: {
        jobId: string;
      };
    };

export type ModelDownloadWorkerResponse =
  | { id: string; ok: true; result: unknown }
  | { id: string; ok: false; error: string; stack?: string };

const workerEvents = { acquire: 0, receive: 1, exit: 2, error: 3, retry: 4, shutdown: 5 } as const;

export class ModelDownloadWorkerService {
  private child: ChildProcess | null = null;
  private inputClosed = false;
  private nextRequestId = 1;
  private readonly requests = new DownloadRequests();
  private readonly workerScriptPath: string;
  private readonly cwd: string;
  private readonly env: NodeJS.ProcessEnv;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(options: { sourceRoot: string; runtimeRoot: string }) {
    this.cwd = options.sourceRoot;
    this.workerScriptPath = join(options.sourceRoot, 'backend', 'ModelDownloadWorkerProcess.ts');
    this.env = {
      ...process.env,
      UMBRA_ROOT: options.runtimeRoot,
    };
  }

  async startDownload(payload: Extract<ModelDownloadWorkerRequest, { type: 'start' }>['payload']) {
    return this.sendRequest({ type: 'start', payload });
  }

  async getStatus(jobId: string) {
    return this.sendRequest({
      type: 'status',
      payload: { jobId },
    });
  }

  async list() { return this.sendRequest({ type: 'list', payload: {} }); }
  async dismiss(jobIds: string[]) { return this.sendRequest({ type: 'dismiss', payload: { jobIds } }); }

  async cancel(jobId: string) {
    return this.sendRequest({
      type: 'cancel',
      payload: { jobId },
    });
  }

  private policy(event: keyof typeof workerEvents, current = true, code: number | null = null) {
    const child = this.child;
    const running = child?.exitCode === null && child.signalCode === null;
    const writable = !this.inputClosed && child?.stdin && !child.stdin.destroyed && !child.stdin.writableEnded;
    return generationRules().downloadWorker(workerEvents[event], +this.disposed, +current, +!!child,
      +running, +!!child?.killed, +!!writable, +!!this.restartTimer, code ?? -1);
  }

  private cancelRestart() {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
  }

  async shutdown(): Promise<void> {
    this.disposed = true;
    this.cancelRestart();
    this.requests.fail(new Error('Model download worker shutting down'));
    const child = this.child;
    const grace = this.policy('shutdown');
    if (!child || !grace) return;
    const exited = new Promise<void>(resolve => {
      const timer = setTimeout(() => {
        if (this.policy('error', this.child === child) === 2) child.kill('SIGTERM');
      }, grace);
      child.once('close', () => { clearTimeout(timer); resolve(); });
    });
    child.stdin?.end();
    await exited;
    if (this.child === child) this.child = null;
  }

  dispose() {
    this.disposed = true;
    this.cancelRestart();
    this.retire(new Error('Model download worker disposed'));
  }

  private retire(error: Error) {
    const child = this.child;
    const action = this.policy('error');
    this.child = null;
    this.requests.fail(error);
    if (action === 2) {
      try { child?.kill('SIGTERM'); } catch { /* Already exited. */ }
    }
  }

  private spawnWorker(): ChildProcess {
    return spawn(process.execPath, [this.workerScriptPath], {
      cwd: this.cwd, env: this.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    });
  }

  private ensureWorker() {
    const action = this.policy('acquire');
    if (action < 0) throw new Error('Model download worker service has been disposed');
    if (action === 1) return this.child!;
    // A new request supersedes the previous worker's delayed retry.
    this.cancelRestart();
    if (action >= 3) this.retire(new Error('Model download worker connection was lost'));
    const child = this.spawnWorker();
    this.child = child;
    this.inputClosed = false;
    const pendingLines: string[] = [];
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: Buffer | string) => {
      if (!this.policy('receive', this.child === child)) return;
      for (const line of workerLines(pendingLines, String(chunk))) {
        if (!line) continue;
        try {
          const response = JSON.parse(line) as ModelDownloadWorkerResponse;
          const pending = this.requests.take(response.id);
          if (!pending) continue;
          if (response.ok === true) pending.resolve(response.result);
          else {
            const error = new Error(response.error || 'Model download worker error');
            if (response.stack) error.stack = response.stack;
            pending.reject(error);
          }
        } catch {
          // Do not copy arbitrary response fragments to the app log.
          console.error('[ModelDownloadWorkerService] Invalid worker response');
        }
      }
    });
    child.stderr?.on('data', (chunk: Buffer | string) => {
      if (this.child !== child) return;
      const text = String(chunk).trim();
      if (text) console.error(`[ModelDownloadWorker] ${text}`);
    });

    const onWorkerError = (error: Error) => {
      if (this.child === child) this.retire(error);
    };
    child.on('error', onWorkerError);
    child.stdin?.on('error', onWorkerError);
    child.stdout?.on('error', onWorkerError);
    child.stderr?.on('error', onWorkerError);
    child.stdin?.on('close', () => {
      if (!this.policy('receive', this.child === child)) return;
      this.inputClosed = true;
      this.requests.fail(new Error('Model download worker stdin closed'));
    });

    child.on('exit', (code, signal) => {
      const retry = this.policy('exit', this.child === child, code);
      if (!retry) return;
      this.child = null;
      this.requests.fail(new Error(`Model download worker exited (code=${code}, signal=${signal})`));
      if (retry === 1) return;
      const timer = setTimeout(() => {
        if (!this.policy('retry', this.restartTimer === timer)) return;
        this.restartTimer = null;
        try { this.ensureWorker(); }
        catch (error) { console.error('[ModelDownloadWorkerService] Failed to restart worker:', error); }
      }, retry);
      this.restartTimer = timer;
    });
    return child;
  }


  private sendRequest<TRequestType extends ModelDownloadWorkerRequest['type']>(
    request: Omit<Extract<ModelDownloadWorkerRequest, { type: TRequestType }>, 'id'>,
  ) {
    const child = this.ensureWorker();
    const id = `model-download-${this.nextRequestId++}`;
    const payload = { ...request, id } as ModelDownloadWorkerRequest;
    const encoded = `${JSON.stringify(payload)}\n`;

    if (!child.stdin || child.stdin.destroyed || child.stdin.writableEnded) {
      throw new Error('Model download worker stdin is unavailable');
    }
    return this.requests.send(child.stdin, id, request.type, encoded);
  }
}
