import { workerPlan, workerLines } from './native/FileWorker';
import { ScanDispatch } from './native/FileWorkerRules';
import type { RecycleTarget } from './native/SystemRecycle';
import { join } from 'path';
import { spawn, type ChildProcess } from 'child_process';
import type { GalleryUploadRequest } from './GalleryUploadService';

export type FsWorkerRequest =
  | { id: string; type: 'upload'; payload: GalleryUploadRequest }
  | { id: string; type: 'gallery-transfer'; payload: { mode: 'move' | 'copy'; pairs: Array<{ sourcePath: string; targetPath: string }> } }
  | {
      id: string;
      type: 'warmup';
      payload: {};
    }
  | {
      id: string;
      type: 'invalidate';
      payload: {
        paths: string[];
      };
    }
 | {
      id: string;
      type: 'list';
    payload: {
      fullPath: string;
      targetPath: string;
      filter: string | null;
      isTrashPath: boolean;
      isTrashRoot: boolean;
      recursive?: boolean;
      trashMetadataPath?: string;
    };
  }
  | {
      id: string;
      type: 'list-progressive';
      payload: {
        fullPath: string;
        targetPath: string;
        limit: number;
        cursor: number;
        force?: boolean;
        snapshot?: string;
        sortBy?: 'created' | 'modified' | 'name' | 'custom';
        sortOrder?: 'asc' | 'desc';
      };
    }
  | {
      id: string;
      type: 'tree';
      payload: {
        fullPath: string;
        targetPath: string;
        maxDepth: number;
        force?: boolean;
      };
    }
  | {
      id: string;
      type: 'folder-summary';
      payload: {
        fullPath: string;
        targetPath: string;
        force?: boolean;
      };
    }
  | {
      id: string;
      type: 'stat-files';
      payload: {
        items: Array<{
          path: string;
          fullPath: string;
          folderPath: string;
          name: string;
          type: 'image' | 'gif' | 'video';
        }>;
      };
    }
  | {
      id: string;
      type: 'move';
      payload: {
        items: Array<{
          sourcePath: string;
          sourceFullPath: string;
          targetFullPath?: string;
        }>;
        destination: string;
        destinationFullPath: string;
        transferMode: 'default' | 'cloud';
        restoreExact?: boolean;
      };
    }
  | {
      id: string;
      type: 'copy';
      payload: {
        items: Array<{
          sourcePath: string;
          sourceFullPath: string;
          targetFullPath?: string;
        }>;
        destination: string;
        destinationFullPath: string;
      };
    }
  | {
      id: string;
      type: 'mkdir';
      payload: {
        fullPath: string;
      };
    }
  | {
      id: string;
      type: 'rename';
      payload: {
        oldFullPath: string;
        newFullPath: string;
        replaceExisting?: boolean;
        expectedRevision?: string;
      };
    }
  | {
      id: string;
      type: 'write';
      payload: {
        fullPath: string;
        content: string;
        encoding: 'utf8' | 'base64';
      };
    }
  | {
      id: string;
      type: 'delete';
      payload: {
        items: Array<{
          path: string;
          fullPath: string;
          stamp?: string;
        }>;
        force?: boolean;
      };
    }
  | {
      id: string;
      type: 'system-trash';
      payload: RecycleTarget;
    };

export type FsWorkerResponse =
  | { id: string; ok: true; result: unknown }
  | { id: string; ok: false; error: string; stack?: string }
  | { id: string; event: 'progress'; progress: unknown };

type PendingRequest = {
  resolve: (value: any) => void;
  reject: (reason?: unknown) => void;
  timeout?: ReturnType<typeof setTimeout>;
  onProgress?: (progress: any) => void;
  disposeAbort?: () => void;
  startedAt: number;
  ensureMs: number;
  spawned: boolean;
  writeStartedAt: number;
  writeCompletedAt: number | null;
};

export type FsPayload<T extends FsWorkerRequest['type']> = Extract<FsWorkerRequest, { type: T }>['payload'];

type RequestWithoutId = FsWorkerRequest extends infer R ? R extends { id: string } ? Omit<R, 'id'> : never : never;

export class FsWorkerService {
  private child: ChildProcess | null = null;
  private nextRequestId = 1;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly workerScriptPath: string;
  private readonly cwd: string;
  private readonly env: NodeJS.ProcessEnv;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(options: {
    sourceRoot: string;
    runtimeRoot: string;
    cacheDir?: string;
    thumbnailCacheDir?: string;
  }) {
    this.cwd = options.sourceRoot;
    this.workerScriptPath = join(options.sourceRoot, 'backend', 'FsWorkerProcess.ts');
    this.env = {
      ...process.env,
      UMBRA_ROOT: options.runtimeRoot,
      ...(options.cacheDir ? { UMBRA_CACHE_DIR: options.cacheDir } : {}),
      ...(options.thumbnailCacheDir ? { UMBRA_THUMBNAIL_CACHE_DIR: options.thumbnailCacheDir } : {}),
    };
  }

  async list(payload: Extract<FsWorkerRequest, { type: 'list' }>['payload']) {
    return this.sendRequest({ type: 'list', payload });
  }

  async warmup() {
    await this.sendRequest({ type: 'warmup', payload: {} }).catch(() => undefined);
  }

  async invalidatePaths(payload: Extract<FsWorkerRequest, { type: 'invalidate' }>['payload']) {
    return this.sendRequest({ type: 'invalidate', payload }).catch(() => undefined);
  }

  async listProgressive(payload: Extract<FsWorkerRequest, { type: 'list-progressive' }>['payload'], signal?: AbortSignal) {
    signal?.throwIfAborted();
    return this.sendRequest({ type: 'list-progressive', payload }, { signal });
  }

  async tree(payload: Extract<FsWorkerRequest, { type: 'tree' }>['payload']) {
    return this.sendRequest({ type: 'tree', payload });
  }

  async folderSummary(payload: Extract<FsWorkerRequest, { type: 'folder-summary' }>['payload']) {
    return this.sendRequest({ type: 'folder-summary', payload });
  }

  async statFiles(payload: Extract<FsWorkerRequest, { type: 'stat-files' }>['payload']) {
    return this.sendRequest({ type: 'stat-files', payload });
  }

  async move(
    payload: Extract<FsWorkerRequest, { type: 'move' }>['payload'],
    options?: { onProgress?: (progress: any) => void; signal?: AbortSignal },
  ) {
    return this.sendRequest({ type: 'move', payload }, options);
  }

  async copy(
    payload: Extract<FsWorkerRequest, { type: 'copy' }>['payload'],
    options?: { onProgress?: (progress: any) => void; signal?: AbortSignal },
  ) {
    return this.sendRequest({ type: 'copy', payload }, options);
  }

  async reconcileGallery(payload: Extract<FsWorkerRequest, { type: 'gallery-transfer' }>['payload']) {
    return this.sendRequest({ type: 'gallery-transfer', payload });
  }

  async mkdir(payload: Extract<FsWorkerRequest, { type: 'mkdir' }>['payload']) {
    return this.sendRequest({ type: 'mkdir', payload });
  }

  async rename(payload: Extract<FsWorkerRequest, { type: 'rename' }>['payload']) {
    return this.sendRequest({ type: 'rename', payload });
  }

  // File reads bypass worker IPC. Writes and uploads stay in the mutation queue.
  async write(payload: Extract<FsWorkerRequest, { type: 'write' }>['payload']) {
    return this.sendRequest({ type: 'write', payload });
  }

  async upload(payload: GalleryUploadRequest): Promise<{ path?: string; skipped?: boolean }> {
    return this.sendRequest({ type: 'upload', payload });
  }

  async delete(payload: Extract<FsWorkerRequest, { type: 'delete' }>['payload']) {
    return this.sendRequest({ type: 'delete', payload });
  }

  async systemTrash(payload: Extract<FsWorkerRequest, { type: 'system-trash' }>['payload']) {
    return this.sendRequest({ type: 'system-trash', payload });
  }

  dispose() {
    this.disposed = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.failPending(new Error('Filesystem worker disposed'));
    if (this.child && !this.child.killed) {
      try {
        this.child.kill('SIGTERM');
      } catch {
        // best effort
      }
    }
    this.child = null;
  }

  private failPending(error: Error) {
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timeout);
      pending.disposeAbort?.();
      pending.reject(error);
    }
    this.pending.clear();
  }

  private ensureWorker() {
    if (this.disposed) {
      throw new Error('Filesystem worker service has been disposed');
    }
    if (this.child && !this.child.killed && this.child.exitCode === null && this.child.signalCode === null && this.child.stdin && !this.child.stdin.destroyed) {
      return this.child;
    }

    const bunExecutable = process.execPath;
    const previousChild = this.child;
    if (previousChild) {
      this.child = null;
      this.failPending(new Error('Filesystem worker connection was lost; check transfer destinations before retrying'));
      if (previousChild.exitCode === null && !previousChild.killed) {
        try { previousChild.kill('SIGTERM'); } catch { /* The process may already be gone. */ }
      }
    }
    const child = spawn(bunExecutable, [this.workerScriptPath], {
      cwd: this.cwd,
      env: this.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.child = child;
    const pendingLines: string[] = [];

    // Preserve names when a UTF-8 scalar crosses a pipe boundary.
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      if (this.child !== child) return;
      for (const line of workerLines(pendingLines, chunk)) {
        try {
          const response = JSON.parse(line) as FsWorkerResponse;
          const pending = this.pending.get(response.id);
          if (!pending) continue;
          if ('event' in response) {
            pending.onProgress?.(response.progress);
            continue;
          }
          this.pending.delete(response.id);
          clearTimeout(pending.timeout);
          pending.disposeAbort?.();
          if (response.ok === true) {
            const result = response.result;
            if (result && typeof result === 'object' && !Array.isArray(result)) {
              (result as Record<string, unknown>).__serviceDebug = {
                elapsedMs: Date.now() - pending.startedAt,
                ensureMs: pending.ensureMs,
                writeMs: pending.writeCompletedAt === null ? null : Math.max(0, pending.writeCompletedAt - pending.writeStartedAt),
                responseWaitMs: pending.writeCompletedAt === null ? null : Math.max(0, Date.now() - pending.writeCompletedAt),
                spawned: pending.spawned,
              };
            }
            pending.resolve(result);
          } else {
            const error = new Error(response.error || 'Filesystem worker error');
            if (response.stack) {
              (error as any).stack = response.stack;
            }
            pending.reject(error);
          }
        } catch (error) {
          console.warn('[FsWorkerService] Failed to parse worker response:', error);
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer | string) => {
      const text = String(chunk).trim();
      if (text) {
        console.warn(`[FsWorker] ${text}`);
      }
    });

    child.on('exit', (code, signal) => {
      if (this.child !== child) return;
      const workerExitedError = new Error(`Filesystem worker exited (code=${String(code)} signal=${String(signal)})`);
      this.failPending(workerExitedError);
      this.child = null;
      if (!this.disposed) {
        this.restartTimer = setTimeout(() => {
          this.restartTimer = null;
          try {
            this.ensureWorker();
          } catch (error) {
            console.warn('[FsWorkerService] Failed to restart worker:', error);
          }
        }, 150);
      }
    });

    const onWorkerError = (error: Error) => {
      if (this.child !== child) return;
      this.child = null;
      this.failPending(error);
      if (child.exitCode === null && !child.killed) {
        try { child.kill('SIGTERM'); } catch { /* The process may already be gone. */ }
      }
    };
    child.on('error', onWorkerError);
    child.stdin?.on('error', onWorkerError);

    return child;
  }

  private sendRequest(
    request: RequestWithoutId,
    options?: { onProgress?: (progress: any) => void; signal?: AbortSignal },
  ): Promise<any> {
    const ensureStartedAt = Date.now();
    const previous = this.child;
    const child = this.ensureWorker();
    const ensureMs = Date.now() - ensureStartedAt;
    const spawned = child !== previous;
    const id = `fsw_${Date.now()}_${this.nextRequestId++}`;
    const payload = JSON.stringify({ ...request, id }) + '\n';

    return new Promise((resolve, reject) => {
      const writeStartedAt = Date.now();
      const { flags, timeoutMs } = workerPlan(request.type);
      const notify = (type: 'cancel-listing' | 'cancel-transfer') => {
        // A broken pipe already has its own exit/error handler. A signal
        // arriving during teardown must not throw from an abort listener.
        if (this.child !== child || !child.stdin?.writable) return;
        try { child.stdin.write(JSON.stringify({ type, requestId: id }) + '\n'); }
        catch { /* The listener for this child still owns pending transfers. */ }
      };
      const fail = (reason: unknown, cancelListing = false) => {
        const task = this.pending.get(id);
        if (!task) return;
        this.pending.delete(id);
        clearTimeout(task.timeout);
        task.disposeAbort?.();
        if (cancelListing && (flags & ScanDispatch.Progressive)) notify('cancel-listing');
        task.reject(reason);
      };
      // Mutations remain tracked until their actual result or worker exit.
      const timeout = timeoutMs ? setTimeout(() => {
        fail(new Error('Filesystem worker request timed out (' + request.type + ')'), true);
      }, timeoutMs) : undefined;

      this.pending.set(id, {
        resolve,
        reject,
        timeout,
        onProgress: options?.onProgress,
        startedAt: ensureStartedAt,
        ensureMs,
        spawned,
        writeStartedAt,
        writeCompletedAt: null,
      });

      try {
        if (!child.stdin?.writable) throw new Error('Filesystem worker input is unavailable');
        child.stdin.write(payload, (error) => {
          if (error) return fail(error);
          const pending = this.pending.get(id);
          if (pending) pending.writeCompletedAt = Date.now();
        });
      } catch (error) {
        fail(error);
        return;
      }
      const signal = options?.signal;
      const task = this.pending.get(id);
      if (signal && task) {
        const cancel = () => {
          if (flags & ScanDispatch.Transfer) notify('cancel-transfer');
          else if (flags & ScanDispatch.Progressive) fail(signal.reason ?? new DOMException('Listing cancelled', 'AbortError'), true);
        };
        signal.addEventListener('abort', cancel, { once: true });
        task.disposeAbort = () => signal.removeEventListener('abort', cancel);
        if (signal.aborted) cancel();
      }
    });
  }
}
