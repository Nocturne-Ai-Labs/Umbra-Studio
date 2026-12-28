import { runBlood } from './BloodSession';
import { CoreError } from './CoreError';

export const INPAINT_PROJECT_VERSION = 19;

// Backups are replacement candidates only after an explicit schema verdict.
// Transport errors, a failed decode or a mismatched worker cannot give one.
export class InvalidInpaintDocument extends Error {}

type Migration =
  | { project: Record<string, any> }
  | { invalid: 'version'; version: number | 'Infinity' }
  | { invalid: 'dimensions' }
  | { invalid: 'side' | 'pixels'; width: number; height: number };

export async function migrateProjectDocument(raw: unknown): Promise<Record<string, any>> {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const result = await runBlood<Migration>('canvas-project', source, { timeoutMs: 120_000 });
  if ('invalid' in result) {
    if (result.invalid === 'version') {
      throw new Error(`Inpaint project version ${result.version} is newer than this Umbra build supports.`);
    }
    if (result.invalid === 'dimensions') {
      throw new InvalidInpaintDocument('Canvas dimensions must be finite positive pixel values.');
    }
    const { width, height } = result;
    if (result.invalid === 'side') {
      throw new InvalidInpaintDocument(`${width}x${height} exceeds the 16384-pixel interactive canvas side limit.`);
    }
    if (result.invalid === 'pixels') {
      const megapixels = (width * height / 1_000_000).toFixed(1);
      throw new InvalidInpaintDocument(`${width}x${height} (${megapixels} MP) exceeds the 64 MP interactive canvas memory limit.`);
    }
    throw new CoreError('Unrecognized Inpaint migration response.');
  }
  const { project } = result;
  if (project?.version !== INPAINT_PROJECT_VERSION || !Array.isArray(project.layers)
    || !Array.isArray(project.pendingJobs) || !Array.isArray(project.staging)) {
    throw new CoreError('Incomplete Inpaint migration response.');
  }
  return project;
}
