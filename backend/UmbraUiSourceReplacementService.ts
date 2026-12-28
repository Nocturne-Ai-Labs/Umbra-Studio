import { randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import * as fs from 'node:fs/promises';
import type { BigIntStats } from 'node:fs';
import { createGalleryPathAuthorizer } from './GalleryPathAccess';
import { FileCheck, sameEntry } from './native/FileWorker';
import { mediaReplacementPlan, replacementKey, type ReplacementPlan } from './native/MediaTransfer';

export interface UmbraUiSourceReplacementOptions {
  originalPath: string;
  resultPath: string;
  recoveryRoot: string;
  allowedRoots: string[];
  now?: Date;
}

export interface UmbraUiSourceReplacementResult {
  originalPath: string;
  resultPath: string;
  recoveryPath: string;
  converted: boolean;
}

const replacing = new Set<string>();
const snapshot = (path: string) => fs.lstat(path, { bigint: true });

async function requireCurrent(path: string, before: BigIntStats) {
  const current = await snapshot(path).catch(() => null);
  if (!sameEntry(current, before, FileCheck.Open) || current?.ctimeNs !== before.ctimeNs) {
    throw new Error('Image changed during replacement. Refresh before retrying.');
  }
}

async function removeOwned(path: string, expected: BigIntStats) {
  const current = await snapshot(path).catch(() => null);
  if (!sameEntry(current, expected, FileCheck.Linked)) return;
  if (expected.isDirectory()) await fs.rmdir(path);
  else await fs.unlink(path);
}

async function prepare(result: string, temporary: string, plan: ReplacementPlan) {
  if (plan.codec === 'copy') {
    await fs.copyFile(result, temporary, fs.constants.COPYFILE_EXCL);
    return snapshot(temporary);
  }
  const sharp = (await import('sharp')).default;
  const pipeline = sharp(result, { animated: false }).rotate().withMetadata();
  const quality = plan.quality;
  if (plan.codec === 'png') pipeline.png();
  else if (plan.codec === 'jpeg') pipeline.jpeg({ quality, chromaSubsampling: plan.chroma });
  else pipeline[plan.codec]({ quality });
  const claim = await fs.open(temporary, 'wx');
  const owned = await claim.stat({ bigint: true }).finally(() => claim.close());
  try {
    await pipeline.toFile(temporary);
    const prepared = await snapshot(temporary);
    if (!sameEntry(prepared, owned, FileCheck.Linked)) throw new Error('Replacement file changed during conversion.');
    return prepared;
  } catch (error) {
    await removeOwned(temporary, owned).catch(() => undefined);
    throw error;
  }
}

export async function replaceUmbraUiImageSource(
  options: UmbraUiSourceReplacementOptions,
): Promise<UmbraUiSourceReplacementResult> {
  if (!options.originalPath || !options.resultPath) throw new Error('Both the original source and completed result paths are required.');
  const authorize = await createGalleryPathAuthorizer(options.allowedRoots.map(root => resolve(root)));
  const source = resolve(options.originalPath.trim()), result = resolve(options.resultPath.trim());
  const originalPath = await authorize(source);
  if (!originalPath) throw new Error('Original source is outside Umbra\'s configured output and Gallery roots.');
  const resultPath = await authorize(result);
  if (!resultPath) throw new Error('Completed result is outside Umbra\'s configured output and Gallery roots.');
  const key = replacementKey(originalPath);
  if (replacing.has(key)) throw new Error('Image replacement already in progress.');
  replacing.add(key);
  try {
    const observed = Promise.allSettled([snapshot(originalPath), snapshot(resultPath)]);
    const plan = await mediaReplacementPlan(originalPath, resultPath,
      (options.now || new Date()).toISOString(), randomBytes(4).toString('hex'));
    const [initial, processed] = await observed;
    if (initial.status === 'rejected') throw initial.reason;
    if (processed.status === 'rejected') throw processed.reason;
    const original = initial.value, completed = processed.value;
    if (!original.isFile() || original.size <= 0n) throw new Error('The original source image is missing or empty.');
    if (!completed.isFile() || completed.size <= 0n) throw new Error('The completed result image is missing or empty.');

    // The configured recovery store is independent of the user's media roots.
    // Do not follow a substituted date folder or overwrite an earlier backup.
    const root = resolve(String(options.recoveryRoot || '').trim());
    const folder = join(root, plan.folder);
    const recoveryPath = join(folder, plan.recovery);
    await fs.mkdir(folder, { recursive: true });
    if (!(await snapshot(folder)).isDirectory()) throw new Error('Invalid recovery folder.');
    await requireCurrent(originalPath, original);
    await fs.copyFile(originalPath, recoveryPath, fs.constants.COPYFILE_EXCL);
    const backup = await snapshot(recoveryPath);
    if (!backup.isFile() || backup.size !== original.size) throw new Error('Incomplete source recovery copy.');
    if (plan.rejection) throw new Error(plan.rejection);

    // Keep staging on the source volume. One atomic rename avoids a window
    // with no original and eliminates destructive rollback of stale swap paths.
    const stage = await fs.mkdtemp(join(dirname(originalPath), '.umbra-replace-'));
    const stageOwner = await snapshot(stage);
    const temporary = join(stage, 'image' + plan.extension);
    let prepared: BigIntStats | undefined;
    let published = false;
    try {
      await requireCurrent(resultPath, completed);
      prepared = await prepare(resultPath, temporary, plan);
      if (!prepared.isFile() || prepared.size <= 0n) throw new Error('The replacement image could not be prepared.');
      const [currentSource, currentResult] = await Promise.all([authorize(source), authorize(result)]);
      if (currentSource !== originalPath || currentResult !== resultPath) throw new Error('Image paths changed during replacement.');
      await Promise.all([requireCurrent(resultPath, completed), requireCurrent(recoveryPath, backup),
        requireCurrent(temporary, prepared), requireCurrent(originalPath, original)]);
      await fs.rename(temporary, originalPath);
      published = true;
    } finally {
      if (!published && prepared) {
        await requireCurrent(temporary, prepared).then(() => fs.unlink(temporary)).catch(() => undefined);
      }
      await removeOwned(stage, stageOwner).catch(() => undefined);
    }
    return { originalPath, resultPath, recoveryPath, converted: plan.codec !== 'copy' };
  } finally { replacing.delete(key); }
}
