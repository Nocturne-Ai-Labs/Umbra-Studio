import { lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { closeBloodLane, runBlood } from './BloodSession';
import { trustedSetupCore } from './SetupPlan';

type CheckpointFile = { path: string; bytes: number };
type Inspection = 'select' | 'validate';

async function inspect(root: string, action: 'inventory', path: string): Promise<CheckpointFile[]>;
async function inspect(root: string, action: Inspection, path: string): Promise<boolean>;
async function inspect(root: string, action: Inspection | 'inventory', path: string) {
  const sourceRoot = trustedSetupCore(root);
  const directory = resolve(root, 'Tools', 'ComfyUI', 'models');
  const lane = 'setup';
  try {
    return await runBlood<CheckpointFile[] | boolean>('checkpoint', { action, directory, path }, { sourceRoot, lane });
  } finally {
    // The standalone Setup session must release app binaries before updates.
    await closeBloodLane('checkpoint', lane, sourceRoot);
  }
}

export function checkpointFiles(root: string, selected = '') {
  return inspect(root, 'inventory', selected);
}

export async function checkpointAvailable(root: string, path: string) {
  return inspect(root, 'select', path);
}

export async function validCheckpoint(root: string, path: string) {
  return inspect(root, 'validate', path);
}

let verificationId = 0;
export async function verifyOnboardingCheckpoint(root: string, path: string, options: {
  onProgress?: (bytes: number, totalBytes: number) => void;
  isCancelled?: () => boolean;
} = {}) {
  function cancelled() {
    if (options.isCancelled?.()) throw new Error('Checkpoint verification cancelled.');
  }
  cancelled();
  const directory = resolve(root, 'Tools', 'ComfyUI', 'models');
  const sourceRoot = trustedSetupCore(root);
  const lane = 'verify-' + ++verificationId;
  const send = (message: object) => runBlood<[number, number] | string | null>(
    'checkpoint-verify', message, { sourceRoot, lane, timeoutMs: 120_000 });
  let lastProgress = 0;
  let identity;
  try {
    let step = await send({ action: 'verify', directory, path });
    while (Array.isArray(step)) {
      cancelled();
      const [bytes, total] = step;
      if (!bytes || bytes === total || Date.now() - lastProgress >= 500) {
        options.onProgress?.(bytes, total);
        lastProgress = Date.now();
      }
      cancelled();
      if (bytes === total) {
        // Match Onboarding's platform-specific timestamp rounding. The
        // worker still holds the validated file until after this callback.
        const stat = await lstat(join(directory, path)).catch(() => null);
        if (!stat?.isFile() || stat.size !== total) throw new Error('The generation checkpoint changed while it was being verified. Retry verification.');
        identity = { size: stat.size, mtime: stat.mtimeMs, ctime: stat.ctimeMs, ino: stat.ino };
      }
      step = await send({ next: true });
    }
    cancelled();
    if (!identity || !step) throw new Error('Choose a valid generation checkpoint in this Umbra installation.');
    return { path, sha256: step, identity };
  } finally {
    await closeBloodLane('checkpoint-verify', lane, sourceRoot);
  }
}
