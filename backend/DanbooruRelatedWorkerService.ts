import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { corpusCatalog, corpusLocaleOrder, prepareRelatedQuery, type DanbooruRelatedOptions, type DanbooruRelatedResult } from './DanbooruRelatedQuery';
import { generationRules } from './native/GenerationRules';

const workerActions = { admit: 0, request: 1, pump: 2, cancel: 3, response: 4 } as const;

type PendingQuery = {
  id: string;
  query: ReturnType<typeof prepareRelatedQuery>;
  resolve: (result: DanbooruRelatedResult) => void;
  reject: (error: unknown) => void;
  cleanup: () => void;
};

export class DanbooruRelatedWorkerService {
  private child: ChildProcess | null = null;
  private stopping: Promise<void> | null = null;
  private active: PendingQuery | null = null;
  private queue: PendingQuery[] = [];
  private sequence = 0;
  private disposed = false;

  constructor(private readonly options: {
    sourceRoot: string;
    databasePath: string;
    requestTimeoutMs?: number;
    maxQueued?: number;
  }) {}

  private decision(action: keyof typeof workerActions, bytes = 0, aborted = false) {
    return generationRules().corpusWorker(workerActions[action], +this.disposed, +aborted,
      +!!this.stopping, +!!this.active, this.queue.length, this.options.maxQueued ?? 8, bytes);
  }

  query(options: DanbooruRelatedOptions, signal?: AbortSignal): Promise<DanbooruRelatedResult> {
    const admission = this.decision('admit', 0, signal?.aborted);
    if (admission === -1) return Promise.reject(new Error('Corpus query service is closed.'));
    if (admission === -2) return Promise.reject(new DOMException('Aborted', 'AbortError'));
    if (admission === -3) {
      return Promise.reject(Object.assign(new Error('Corpus suggestions are busy. Please retry shortly.'), { status: 429 }));
    }
    const id = String(++this.sequence);
    if (!this.decision('request', Buffer.byteLength(JSON.stringify({ id, options })))) return Promise.reject(new Error('The corpus tag request is too large.'));
    return new Promise((resolve, reject) => {
      // Reject malformed input before arming a timeout that owns the request.
      const query = prepareRelatedQuery(options);
      const aborted = () => this.cancel(request, new DOMException('Aborted', 'AbortError'));
      const timer = setTimeout(() => this.cancel(request, Object.assign(new Error('Corpus suggestions timed out. Try a narrower tag selection.'), { status: 504 })), this.options.requestTimeoutMs ?? 60_000);
      const request: PendingQuery = {
        id, query, resolve, reject,
        cleanup: () => { clearTimeout(timer); signal?.removeEventListener('abort', aborted); },
      };
      signal?.addEventListener('abort', aborted, { once: true });
      this.queue.push(request);
      this.pump();
    });
  }

  dispose(): Promise<void> {
    this.disposed = true;
    const error = new Error('Corpus query service is closed.');
    for (const request of this.queue.splice(0)) { request.cleanup(); request.reject(error); }
    if (this.active) { this.active.cleanup(); this.active.reject(error); this.active = null; }
    return this.stopWorker();
  }

  private cancel(request: PendingQuery, error: Error): void {
    const index = this.queue.indexOf(request);
    const action = generationRules().corpusWorker(workerActions.cancel, 0, 0, 0,
      +(this.active === request), +(index >= 0), 0, 0);
    if (!action) return;
    if (action === 2) this.active = null;
    else this.queue.splice(index, 1);
    request.cleanup();
    request.reject(error);
    // SQLite cannot observe abort mid-scan. Retire only the reader that owns the request.
    if (action === 2) void this.stopWorker();
  }

  private stopWorker(): Promise<void> {
    if (this.stopping) return this.stopping;
    const child = this.child;
    this.child = null;
    if (!child) { this.pump(); return Promise.resolve(); }
    const stopped = new Promise<void>((resolve) => {
      child.once('close', () => resolve());
      try { child.kill('SIGKILL'); } catch { /* close/error events settle the retired child */ }
    });
    this.stopping = stopped;
    void stopped.then(() => { if (this.stopping === stopped) this.stopping = null; this.pump(); });
    return stopped;
  }

  private failed(child: ChildProcess, error: Error): void {
    if (child !== this.child) return;
    if (this.active) { this.active.cleanup(); this.active.reject(error); this.active = null; }
    void this.stopWorker();
  }

  private ensureWorker(): ChildProcess {
    if (this.child) return this.child;
    const { sourceRoot } = this.options;
    const core = join(sourceRoot, 'native', 'bin', process.platform === 'win32' ? 'umbra-core.exe' : 'umbra-core');
    const child = spawn(core, ['corpus-query'],
      { cwd: sourceRoot, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    return this.attachWorker(child);
  }

  private attachWorker(child: ChildProcess): ChildProcess {
    this.child = child;
    let buffer = '';
    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', (chunk: string) => {
      if (child !== this.child) return;
      buffer += chunk;
      if (!this.decision('response', Buffer.byteLength(buffer))) { this.failed(child, new Error('Corpus worker response exceeded its size limit.')); return; }
      let index: number;
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (!line.trim()) continue;
        try {
          const response = JSON.parse(line);
          const request = this.active;
          const reply = generationRules().corpusReply(+(response.id === request?.id), +Array.isArray(response.locale),
            +(response.ok === true), +Array.isArray(response.result?.suggestions));
          if (!request || reply < 0) throw new Error('Corpus worker response did not match the active query.');
          if (reply === 1) {
            const order = corpusLocaleOrder(response.locale);
            child.stdin!.write(JSON.stringify({ order }) + '\n', error => { if (error) this.failed(child, error); });
            continue;
          }
          this.active = null;
          request.cleanup();
          if (reply === 2) request.resolve({ ...response.result, tags: request.query.tags });
          else request.reject(new Error(String(response.error || 'Corpus query failed.')));
          this.pump();
        } catch (error) { this.failed(child, error instanceof Error ? error : new Error('Invalid corpus worker response.')); return; }
      }
    });
    child.stderr!.on('data', () => { /* Drain diagnostics without leaking request contents into app logs. */ });
    child.on('error', error => this.failed(child, error));
    child.stdin!.on('error', error => this.failed(child, error));
    child.stdout!.on('error', error => this.failed(child, error));
    child.stderr!.on('error', error => this.failed(child, error));
    child.on('exit', (code, signal) => this.failed(child, new Error(`Corpus query worker exited (${signal || code}). Retry the query.`)));
    return child;
  }

  private pump(): void {
    if (!this.decision('pump')) return;
    const request = this.queue.shift()!;
    this.active = request;
    try {
      const catalog = this.child ? undefined : corpusCatalog();
      const child = this.ensureWorker();
      const payload = { id: request.id, ...request.query, databasePath: this.options.databasePath, catalog };
      child.stdin!.write(JSON.stringify(payload) + '\n', error => { if (error) this.failed(child, error); });
    } catch (error) {
      this.active = null;
      request.cleanup();
      request.reject(error);
      this.pump();
    }
  }
}
