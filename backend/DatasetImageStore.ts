import * as fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { copyFileExclusive } from './FsTransferCopy';
import { FileCheck, sameEntry } from './native/FileWorker';
import { CommitCheck, currentConcept, datasetImportPlanner, intakeCommit, sidecarCandidates } from './native/DatasetIntake';

type Publication = { directory: BigIntStats; signal?: AbortSignal };
type Operations = Pick<typeof fs, 'link'>;

type Sidecar = { source: string; suffix: string };
export async function inspectDatasetImportSidecars(
  sourcePath: string, extension: string, authorize?: (path: string) => Promise<string | null>,
) {
  const candidate = sidecarCandidates(basename(sourcePath), extension);
  const selected: Array<Sidecar & { stat: BigIntStats }> = [];
  for (let index = 0; index < 4; index++) {
    const entry = candidate(index, selected.length !== 0);
    if (!entry) continue;
    const { source: leaf, suffix } = entry;
    const source = join(dirname(sourcePath), leaf);
    if (authorize && !await authorize(source)) continue;
    const info = await fs.lstat(source, { bigint: true }).catch(error => {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
      throw error;
    });
    if (info?.isFile()) selected.push({ source, suffix, stat: info });
  }
  return selected;
}

async function publish(source: string, target: string, expected: BigIntStats, operations: Operations) {
  try {
    await operations.link(source, target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') return false;
    if (!['EPERM', 'EOPNOTSUPP', 'ENOTSUP', 'ENOSYS', 'EXDEV'].includes(code || '')) throw error;
    try { return await copyFileExclusive(source, target, undefined, undefined, expected); }
    catch (copyError) {
      if ((copyError as NodeJS.ErrnoException).code === 'EEXIST') return false;
      throw copyError;
    }
  }
  return expected;
}

export async function saveDatasetImportedImage(
  conceptPath: string, baseName: string, extension: string, bytes: Buffer, operations: Operations = fs,
  guard?: Publication,
): Promise<string> {
  return (await saveDatasetImageSnapshot(conceptPath, baseName, extension, bytes, operations, guard)).filename;
}

// Return the publisher's identity, never a later lstat of the destination.
// The local import can then roll back its own image if a sidecar fails.
export async function saveDatasetImageSnapshot(
  conceptPath: string, baseName: string, extension: string, bytes: Buffer, operations: Operations = fs,
  guard?: Publication,
) {
  const directory = resolve(conceptPath);
  const plan = datasetImportPlanner(directory, baseName, extension, guard?.directory);
  guard?.signal?.throwIfAborted();
  let choice = await plan(0);
  const temporary = join(directory, '.import-' + randomUUID() + '.tmp');
  const handle = await fs.open(temporary, 'wx');
  let written: BigIntStats | undefined;
  let finished = false;
  try {
    try {
      written = await handle.stat({ bigint: true });
      intakeCommit(CommitCheck.Folder, +await currentConcept(directory, choice.directory));
      guard?.signal?.throwIfAborted();
      await handle.writeFile(bytes);
      await handle.sync();
      written = await handle.stat({ bigint: true });
      finished = true;
    } finally { await handle.close(); }

    while (true) {
      guard?.signal?.throwIfAborted();
      const path = join(directory, choice.lock);
      let reservation: fs.FileHandle;
      try { reservation = await fs.open(path, 'wx'); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        choice = await plan(choice.counter + 1);
        continue;
      }

      // A name from a prior scan is only a hint. Always inspect again
      // under its own reservation before publishing any bytes.
      let owned: BigIntStats | undefined;
      const stillOwned = async () => {
        const current = await fs.lstat(path, { bigint: true }).catch(() => null);
        return !!owned && current?.birthtimeNs === owned.birthtimeNs && sameEntry(current, owned, FileCheck.Open);
      };
      try {
        owned = await reservation.stat({ bigint: true });
        const checked = await plan(choice.counter, choice.lock);
        const observed = async (file: string, expected: BigIntStats) => {
          const [folder, lock, current] = await Promise.all([
            currentConcept(directory, checked.directory), stillOwned(),
            fs.lstat(file, { bigint: true }).catch(() => null),
          ]);
          return +folder | (+lock << 1) | (+sameEntry(current, expected, FileCheck.Open) << 2);
        };
        if (!intakeCommit(CommitCheck.BeforeLink, await observed(temporary, written), choice.counter, checked.counter)) {
          choice = checked;
          continue;
        }
        guard?.signal?.throwIfAborted();
        const target = join(directory, checked.filename);
        const stat = await publish(temporary, target, written, operations);
        if (stat) {
          // A different extension or caption can appear between listing
          // and linking. Recheck the whole stem before releasing our lock.
          let committed = false;
          try {
            const final = await plan(checked.counter, checked.lock, checked.filename);
            if (intakeCommit(CommitCheck.Published, await observed(target, stat), checked.counter, final.counter)) {
              committed = true;
              return { filename: checked.filename, stat };
            }
            choice = final;
          } finally {
            if (!committed) {
              const current = await fs.lstat(target, { bigint: true }).catch(() => null);
              if (sameEntry(current, stat, FileCheck.Open)) await fs.unlink(target);
            }
          }
          continue;
        }
      } finally {
        await reservation.close();
        if (await stillOwned()) await fs.unlink(path).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
      }
      choice = await plan(choice.counter + 1);
    }
  } finally {
    const current = await fs.lstat(temporary, { bigint: true }).catch(() => null);
    if (written && sameEntry(current, written, finished ? FileCheck.Snapshot : FileCheck.Linked)) {
      await fs.unlink(temporary).catch(() => undefined);
    }
  }
}
