import { basename, dirname, resolve } from 'node:path';
import { runBlood } from './native/BloodSession';

export interface SeedBundledWorkflowResult {
  copied: string[];
  preserved: string[];
  sourceAvailable: boolean;
}

export async function seedBundledWorkflowDirectory(sourceDirectory: string, targetDirectory: string) {
  const result = await runBlood<SeedBundledWorkflowResult>('workflow-files', {
    action: 'seed', source: resolve(sourceDirectory), directory: resolve(targetDirectory),
  });
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });
  result.copied.sort(byName);
  result.preserved.sort(byName);
  return result;
}

export function listWorkflowFiles(directory: string): Promise<string[]> {
  return runBlood('workflow-files', { action: 'list', directory: resolve(directory) });
}

export function importWorkflowFile(directory: string, name: string, document: unknown) {
  return runBlood<string>('workflow-files', {
    action: 'import', directory: resolve(directory), name, content: JSON.stringify(document, null, 2),
  });
}

type WorkflowFile = { size: number; mtimeMs: number; document: unknown };

export function readWorkflowFile(path: string): Promise<WorkflowFile | null> {
  const fullPath = resolve(path);
  return runBlood('workflow-files', {
    action: 'read', directory: dirname(fullPath), name: basename(fullPath),
  });
}
