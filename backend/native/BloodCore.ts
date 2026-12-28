import { prepareGenerationRules } from './GenerationRules';
import { spawn } from 'node:child_process';
import { join, resolve } from 'node:path';
import { CoreError } from './CoreError';
import { bloodRoot, decodeBloodFrame, runBlood } from './BloodSession';
export { CoreError } from './CoreError';
import type { ResolutionRequest, ResolutionPlan } from '../../shared/power-prompter/resolutionPlan';

// Large scans and independent caption locks use dedicated processes.
// Repeated interactive calls use bounded, reusable pipes.
type Operation = 'prepare' | 'catalog' | 'caption' | 'save-caption';

export type PreferenceFiles = { app: string; prompter: string; bundle: string };
export type PreferenceSnapshot = { revision: string; files: PreferenceFiles };

export interface CatalogRow {
  filename: string;
  revision: number;
  caption: string;
  captionRevision: string;
  captionSourceError: string;
  hasSource: boolean;
  hasRecord: boolean;
  ambiguous: boolean;
  missing: boolean;
}

// Editor, server and worker startup may overlap. A failed migration must
// remain retryable. Boot from the installed source tree, never a data folder.
const prepared = new Map<string, Promise<{ sqlite: string; mode: string }>>();
export function prepareStudioDatabase(root: string, sourceRoot = bloodRoot) {
  const config = resolve(root, 'User', 'Config');
  let task = prepared.get(config);
  if (!task) {
    task = Promise.all([
      createBloodCore(sourceRoot).prepare(config),
      prepareGenerationRules(),
    ]).then(([storage]) => storage);
    prepared.set(config, task);
    void task.catch(() => prepared.delete(config));
  }
  return task;
}

export function createBloodCore(sourceRoot: string) {
  const executable = join(sourceRoot, 'native', 'bin', process.platform === 'win32' ? 'umbra-core.exe' : 'umbra-core');
  const run = <T>(operation: Operation, request: object): Promise<T> => new Promise((resolve, reject) => {
    const payload = JSON.stringify(request);
    if (Buffer.byteLength(payload) > 64 * 1024 * 1024) return reject(new CoreError('Native request exceeds 64 MiB.', 413));
    // A catalog can approach 256 MiB. Retain the output in wire chunks
    // until a successful exit. Failed writes are never retried here.
    const limit = (operation === 'catalog' ? 256 : 8) * 1024 * 1024;
    const child = spawn(executable, [operation], {
      cwd: sourceRoot, windowsHide: true, timeout: operation === 'prepare' ? 0 : operation === 'catalog' ? 120_000 : 30_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    let size = 0, failed = false;
    const fail = (error?: NodeJS.ErrnoException) => {
      if (failed) return;
      failed = true;
      chunks.length = 0;
      const hint = error?.code === 'ENOENT' ? 'Build the native Blood core before starting Studio.'
        : `The native ${operation} operation did not complete. Check the file before retrying.`;
      reject(new CoreError(hint));
      if (child.pid && child.exitCode === null) child.kill();
    };
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.stdout.on('error', fail);
    child.stderr.on('error', fail);
    child.stderr.resume();
    child.stdout.on('data', (part: Buffer) => {
      if (failed) return;
      if ((size += part.length) > limit) return fail();
      chunks.push(part);
    });
    child.once('close', code => {
      if (failed || code !== 0) return fail();
      resolve(decodeBloodFrame<T>(chunks, size));
    });
    child.stdin.end(payload);
  });
  return {
    resolutionPlan: (request: ResolutionRequest) => runBlood<ResolutionPlan>('resolution-plan', request, { sourceRoot }),
    prepare: (directory: string) => run<{ sqlite: string; mode: string }>('prepare', { directory }),
    readPreferences: (directory: string, waitMs = 4000) => runBlood<PreferenceSnapshot>('read-preferences', { directory, waitMs }, { sourceRoot }),
    commitPreferences: (directory: string, expected: string, writes: Partial<PreferenceFiles>, waitMs = 4000) =>
      runBlood<{ saved: true }>('preferences', { directory, expected, writes, waitMs }, { sourceRoot }),
    resetCorpus: (directory: string, expected: string) =>
      runBlood<{ inserted: number; metadata: Record<string, string> }>('corpus', {
        directory, action: 'reset', expected, revision: crypto.randomUUID(),
      }, { sourceRoot, timeoutMs: 120_000 }),
    catalog: (directory: string) => run<CatalogRow[]>('catalog', { directory }),
    caption: (directory: string, filename: string) => run<CatalogRow>('caption', { directory, filename }),
    saveCaption: (directory: string, filename: string, caption: string, expected: string, imageFirst: boolean) =>
      run<{ caption: string; captionRevision: string; path: string }>('save-caption', { directory, filename, caption, expected, imageFirst }),
  };
}
