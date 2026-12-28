import { basename, dirname, join } from 'node:path';
import { runBlood } from './native/BloodSession';

export const MODEL_ARTIFACT_DIR = '.umbra';
export const MODEL_SNAPSHOT_SUFFIX = '.umbra-model.json';

type Description = { name: string; folder: string; binary: boolean };
type Candidate = { name: string; index: number };

export function describeModelDownload(fileName: string, modelType: string) {
  const name = basename(fileName.trim() || 'model.safetensors');
  return runBlood<Description>('download-plan', { action: 'describe', name, modelType });
}

export async function reserveUniqueModelDownloadPath(targetPath: string, reservedDestinations: Set<string>): Promise<string> {
  const directory = dirname(targetPath);
  const directoryKey = directory.toLowerCase();
  const name = basename(targetPath);
  let start = 0;
  for (;;) {
    const reserved = [...reservedDestinations].filter(path => dirname(path) === directoryKey).map(path => basename(path));
    const plan = await runBlood<Candidate>('download-plan', { action: 'reserve', directory, name, reserved, start });
    const candidate = join(directory, plan.name);
    const key = candidate.toLowerCase();
    // A parallel job may have claimed this name during the disk scan.
    // Claim synchronously and retry from the next suffix on contention.
    if (!reservedDestinations.has(key)) {
      reservedDestinations.add(key);
      return candidate;
    }
    start = plan.index + 1;
  }
}
