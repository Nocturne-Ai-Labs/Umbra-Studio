import { createHash } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import * as fs from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { copyFileExclusive } from './FsTransferCopy';
import { datasetImageExtension } from './native/DatasetCatalog';
import { CommitCheck, currentConcept, intakeCommit } from './native/DatasetIntake';
import { FileCheck, sameEntry } from './native/FileWorker';
import { generationRules } from './native/GenerationRules';

type Host = {
  sanitizeDatasetSegment(value: unknown): string;
  detectDatasetImportImage(bytes: Buffer): Promise<{ extension: string }>;
  resolveAllowedGalleryPath(path: string, roots: string[]): Promise<string | null>;
  booruSourceSidecar(filename: string): string;
  normalizeBooruMediaUrl(value: unknown): URL | null;
  inspectDatasetImportSidecars: typeof import('./DatasetImageStore').inspectDatasetImportSidecars;
  saveDatasetImageSnapshot: typeof import('./DatasetImageStore').saveDatasetImageSnapshot;
};
type Snapshot = { path: string; stat: BigIntStats };
const changed = 'Source changed during dataset import. Retry the import.';

async function current({ path, stat }: Snapshot) {
  return sameEntry(await fs.lstat(path, { bigint: true }).catch(() => null), stat, FileCheck.Published);
}

// Only read the bytes admitted by Blood. A growing file must not escape
// the size budget between lstat, open and the decoder.
async function readSnapshot(entry: Snapshot) {
  const input = await fs.open(entry.path, process.platform === 'linux'
    ? fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK : 'r');
  try {
    if (!sameEntry(await input.stat({ bigint: true }), entry.stat, FileCheck.Open)) throw new Error(changed);
    const bytes = Buffer.allocUnsafe(Number(entry.stat.size));
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await input.read(bytes, offset, bytes.length - offset, null);
      if (!bytesRead) throw new Error(changed);
      offset += bytesRead;
    }
    if (!await current(entry)) throw new Error(changed);
    return bytes;
  } finally { await input.close(); }
}

async function repairSnapshot(host: Host, source: string, bytes: Buffer, authorize?: (path: string) => Promise<string | null>) {
  const path = join(dirname(source), host.booruSourceSidecar(basename(source)));
  try {
    const stat = await fs.lstat(path, { bigint: true });
    const rules = generationRules();
    const permitted = !authorize || !!await authorize(path);
    if (!rules.datasetRepair(+stat.isFile(), Number(stat.size), +permitted, 0, 0, 0)) return;
    const record = JSON.parse((await readSnapshot({ path, stat })).toString('utf8'));
    if (typeof record?.md5 !== 'string') return;
    const matches = record.md5.toLowerCase() === createHash('md5').update(bytes).digest('hex');
    if (rules.datasetRepair(1, Number(stat.size), 1, 1, +matches, +!!host.normalizeBooruMediaUrl(record.url)) === 2) {
      return { path, stat };
    }
  } catch { /* Missing or damaged repair metadata is optional. */ }
}

// The route owns the concept lock. Gallery authorization and the decoder
// stay on the host; neither image bytes nor URLs are sent to the planner.
export function createLocalDatasetImport(host: Host) {
  return async function copyLocalImageIntoDatasetConcept(
    sourcePath: string, conceptPath: string, allowedSourceRoots?: string[], expectedDirectory?: BigIntStats, signal?: AbortSignal,
  ) {
    const authorize = allowedSourceRoots
      ? (path: string) => host.resolveAllowedGalleryPath(path, allowedSourceRoots) : undefined;
    const stat = await fs.lstat(sourcePath, { bigint: true }).catch(() => null);
    if (!stat) throw new Error('Source file not found');
    const source = { path: sourcePath, stat };
    const original = host.sanitizeDatasetSegment(basename(sourcePath));
    const extension = extname(original);
    const type = datasetImageExtension(extension, stat);
    if (!type) throw new Error('Only image files can be added to datasets');
    if (type < 0) throw new Error('Select a regular image file smaller than 256 MB');
    if (authorize && !await authorize(sourcePath)) throw new Error('Source image is outside available Gallery folders');
    signal?.throwIfAborted();
    const bytes = await readSnapshot(source);
    signal?.throwIfAborted();
    const detected = await host.detectDatasetImportImage(bytes);
    signal?.throwIfAborted();
    if (datasetImageExtension(extension, stat, datasetImageExtension(detected.extension)) < 0) {
      throw new Error('Source image format does not match its filename');
    }
    const folder = expectedDirectory ?? await fs.lstat(conceptPath, { bigint: true }).catch(() => null);
    if (!folder?.isDirectory()) throw new Error('Dataset concept no longer exists');
    if (expectedDirectory) intakeCommit(CommitCheck.Folder, +await currentConcept(conceptPath, expectedDirectory));
    const concept = { path: conceptPath, stat: folder };
    const sidecars = await host.inspectDatasetImportSidecars(sourcePath, extension, authorize);
    const repair = await repairSnapshot(host, sourcePath, bytes, authorize);
    const confirm = async () => {
      const [folderMatches, sourceMatches] = await Promise.all([currentConcept(concept.path, concept.stat), current(source)]);
      intakeCommit(CommitCheck.Copy, +folderMatches | (+sourceMatches << 1));
    };
    await confirm();
    signal?.throwIfAborted();
    const { filename, stat: published } = await host.saveDatasetImageSnapshot(
      conceptPath, basename(original, extension) || 'image', extension, bytes, undefined, { directory: folder, signal },
    );
    const created: Snapshot[] = [{ path: join(conceptPath, filename), stat: published }];
    const copiedSidecars: string[] = [];
    async function copy(entry: Snapshot, name: string) {
      if (authorize && !await authorize(entry.path)) throw new Error(changed);
      intakeCommit(CommitCheck.Folder, +await currentConcept(concept.path, concept.stat));
      const path = join(conceptPath, name);
      const stat = await copyFileExclusive(entry.path, path, undefined, undefined, entry.stat);
      created.push({ path, stat });
      copiedSidecars.push(name);
    }
    try {
      const stem = filename.slice(0, -extension.length);
      for (const sidecar of sidecars) {
        await copy({ path: sidecar.source, stat: sidecar.stat }, stem + sidecar.suffix);
      }
      if (repair && await current(repair)) await copy(repair, host.booruSourceSidecar(filename));
      await confirm();
      for (const entry of created) {
        if (!await current(entry)) throw new Error('Destination changed during dataset import.');
      }
      return { filename, sourcePath, copiedSidecars };
    } catch (error) {
      // Preserve replacements and edits made by other writers.
      for (const entry of created.reverse()) {
        if (await current(entry)) await fs.unlink(entry.path).catch(() => undefined);
      }
      throw error;
    }
  };
}
