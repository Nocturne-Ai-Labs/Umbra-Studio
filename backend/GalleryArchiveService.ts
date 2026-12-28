import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform, type Readable } from 'node:stream';
import { ZipFile } from 'yazl';
import { type ArchiveEntry, checkedArchivePath, openArchiveSource, scanArchiveFolder } from './native/Archive';
import { admitGalleryArchive } from './native/GalleryArchive';

export type GalleryArchiveJob = {
  id: string;
  folder: string;
  phase: 'queued' | 'scanning' | 'packing' | 'saving' | 'completed' | 'failed';
  files: number;
  bytes: number;
  processedBytes: number;
  skippedLinks: number;
  currentFile?: string;
  path?: string;
  error?: string;
};

const jobs = new Map<string, GalleryArchiveJob>();
const publishing = new Set<string>();
let archiveQueue = Promise.resolve();

export function getGalleryArchiveJob(id: string) { return jobs.get(id); }

export async function listGalleryArchives(fullPath: string, clientPath: string) {
  const directory = await fs.realpath(fullPath);
  const { entries } = await scanArchiveFolder('list', directory);
  const result = entries
    .filter(entry => !publishing.has(join(directory, entry.name)))
    .map(({ name, size, mtimeMs }) => ({ name, path: `${clientPath.replace(/[\\/]+$/, '')}/${name}`, size, modified: mtimeMs }));
  return result.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export function queueGalleryArchive(fullPath: string, folder: string) {
  const existing = admitGalleryArchive(jobs, folder);
  if (existing) return existing;
  const job: GalleryArchiveJob = { id: crypto.randomUUID(), folder, phase: 'queued', files: 0, bytes: 0, processedBytes: 0, skippedLinks: 0 };
  jobs.set(job.id, job);
  archiveQueue = archiveQueue.then(async () => {
    try { await createGalleryArchive(fullPath, job); }
    catch (error) { job.phase = 'failed'; job.error = error instanceof Error ? error.message : 'ZIP creation failed'; }
  });
  return job;
}

export async function createGalleryArchive(fullPath: string, job: GalleryArchiveJob) {
  const root = await fs.realpath(fullPath);
  if (!(await fs.stat(root)).isDirectory()) throw new Error('Select a folder to archive');
  const label = basename(root).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'Archive';
  const partial = join(root, `.umbra-archive-${job.id}.partial`);
  const entries: Array<ArchiveEntry & { path: string }> = [];
  job.phase = 'scanning';
  const walk = async (directory: string) => {
    const real = await checkedArchivePath(root, directory);
    const folder = await scanArchiveFolder('gallery', real, { label: directory === root ? label : '' });
    job.files += folder.files;
    job.bytes += folder.bytes;
    job.skippedLinks += folder.skippedLinks;
    for (const entry of folder.entries) {
      const path = join(directory, entry.name);
      const name = relative(root, path).split(sep).join('/');
      entries.push({ ...entry, path, name });
      if (entry.directory) await walk(path);
    }
  };
  await walk(root);
  const zip = new ZipFile();
  const zipOutput = zip.outputStream as Readable;
  const handle = await fs.open(partial, 'wx');
  const output = handle.createWriteStream();
  const inputs = new Set<Transform>();
  zip.on('error', error => zipOutput.destroy(error));
  const writing = pipeline(zipOutput, output);
  // Attach immediately: disk errors can occur while entries are being prepared.
  void writing.catch(() => {});
  try {
    job.phase = 'packing';
    for (const entry of entries) {
      if (entry.directory) { zip.addEmptyDirectory(entry.name, { mtime: new Date(entry.mtimeMs) }); continue; }
      zip.addReadStreamLazy(entry.name, { size: entry.size, mtime: new Date(entry.mtimeMs), compress: !entry.store }, callback => {
        void (async () => {
          if (zipOutput.destroyed) throw new Error('Archive writing stopped');
          const inputHandle = await openArchiveSource(root, entry.path, entry);
          if (zipOutput.destroyed) {
            await inputHandle.close();
            throw new Error('Archive writing stopped');
          }
          job.currentFile = entry.name;
          const counter = new Transform({
            transform(chunk, _encoding, done) { job.processedBytes += chunk.length; done(null, chunk); },
            flush(done) {
              void fs.stat(entry.path).then(after => {
                done(after.size === entry.size && after.mtimeMs === entry.mtimeMs ? null : new Error(`Source changed while packing: ${entry.name}`));
              }, done);
            },
          });
          inputs.add(counter);
          const source = inputHandle.createReadStream();
          void pipeline(source, counter).catch(error => {
            counter.destroy(error);
            zipOutput.destroy(error);
          });
          counter.once('close', () => inputs.delete(counter));
          callback(null, counter);
        })().catch(error => callback(error, null!));
      });
    }
    zip.end();
    await writing;
    job.phase = 'saving';
    // Exclusive copy works on cloud drives that do not support hard links.
    // The finished ZIP is never allowed to overwrite an existing archive.
    for (let suffix = 0; ; suffix++) {
      const name = `${label}${suffix ? ` (${suffix})` : ''}.zip`;
      const target = join(root, name);
      publishing.add(target);
      try {
        await fs.copyFile(partial, target, constants.COPYFILE_EXCL);
        job.path = `${job.folder.replace(/[\\/]+$/, '')}/${name}`;
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      } finally { publishing.delete(target); }
    }
    job.phase = 'completed';
    job.currentFile = undefined;
  } finally {
    zipOutput.destroy();
    for (const input of inputs) input.destroy();
    output.destroy();
    await writing.catch(() => {});
    await handle.close().catch(() => {});
    await fs.unlink(partial).catch(() => {});
  }
}
