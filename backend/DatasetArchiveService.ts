import type { BigIntStats } from 'node:fs';
import * as fs from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { constants as zlibConstants, crc32, createDeflateRaw } from 'node:zlib';
import { checkedArchivePath, openArchiveSource, scanArchiveFolder } from './native/Archive';
import { runBlood } from './native/BloodSession';
import { DatasetZipLayout, type DatasetZipMember } from './native/DatasetZip';
import { prepareGenerationRules } from './native/GenerationRules';

export type DatasetArchiveResult = {
  archivePath: string;
  archiveBytes: number;
  sourceBytes: number;
  fileCount: number;
  directoryCount: number;
};

async function collectDatasetEntries(root: string, datasetName: string, layout: DatasetZipLayout, signal?: AbortSignal) {
  const entries: DatasetZipMember[] = [];
  const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const walk = async (folderPath: string, relative: string) => {
    signal?.throwIfAborted();
    const directory = await checkedArchivePath(root, folderPath);
    const { entries: children, mtimeMs } = await scanArchiveFolder('dataset', directory, { relative });
    signal?.throwIfAborted();
    if (!relative) entries.push(layout.add({
      name: datasetName, mtimeMs, size: 0, directory: true, store: true,
    }, root, datasetName));
    children.sort((left, right) => order.compare(left.name, right.name));
    for (const child of children) {
      if (!child.stamp) throw new Error('Missing dataset archive source revision.');
      const fullPath = join(directory, child.name);
      const name = relative ? relative + '/' + child.name : child.name;
      entries.push(layout.add(child, fullPath, datasetName + '/' + name));
      if (child.directory) await walk(fullPath, name);
      if (entries.length % 512 === 0) {
        await new Promise<void>(done => setImmediate(done));
        signal?.throwIfAborted();
      }
    }
  };
  await walk(root, '');
  return entries;
}

// A session request covers a whole batch, never a round trip per file.
// The native stamp includes change time as well as device, inode and size.
async function checkSources(root: string, target: string, revision: string,
  entries: DatasetZipMember[], signal?: AbortSignal) {
  // The root itself is part of the publication revision.
  for (let i = 1; i < entries.length; i += 512) {
    const batch = entries.slice(i, i + 512);
    signal?.throwIfAborted();
    const result = await runBlood<true>('dataset-zip', {
      root, target, revision, sources: batch.map(entry => ({ path: entry.fullPath, directory: entry.directory })),
      expected: batch.map(entry => entry.stamp),
    }, { lane: 'sources', timeoutMs: 120_000 });
    if (result !== true) throw new Error('Invalid dataset archive source revisions.');
  }
}

function sameFile(actual: BigIntStats, expected: BigIntStats) {
  return actual.isFile() && actual.dev === expected.dev && actual.ino === expected.ino && actual.birthtimeNs === expected.birthtimeNs;
}

// Bound reads to the scanned length. A concurrent append cannot keep the
// packer running indefinitely, and a later truncation or replacement cannot
// silently produce a successful descriptor.
async function writeMember(root: string, entry: DatasetZipMember, layout: DatasetZipLayout,
  write: (buffer: Buffer) => Promise<void>, signal?: AbortSignal) {
  const handle = await openArchiveSource(root, entry.fullPath, entry);
  let observed = 0;
  try {
    const before = await handle.stat({ bigint: true });
    if (!entry.stamp?.startsWith(before.dev + ':' + before.ino + ':')) {
      throw new Error('Source changed while packing: ' + entry.name);
    }
    signal?.throwIfAborted();
    const input = handle.createReadStream({ end: Math.max(0, entry.size - 1), signal });
    const deflater = entry.store ? undefined : createDeflateRaw({ level: zlibConstants.Z_BEST_COMPRESSION, memLevel: 9 });
    const consume = (buffer: Buffer) => {
      entry.crc = crc32(buffer, entry.crc);
      observed += buffer.length;
    };
    try {
      if (deflater) {
        input.on('data', consume);
        input.on('error', error => deflater.destroy(error));
        input.pipe(deflater);
      }
      for await (const chunk of deflater ?? input) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (!deflater) consume(buffer);
        layout.payload(entry, buffer.length, observed);
        await write(buffer);
      }
    } finally {
      input.destroy();
      deflater?.destroy();
    }
    signal?.throwIfAborted();
    await write(layout.descriptor(entry, observed));
  } finally {
    await handle.close();
  }
}

async function writeDatasetZip(root: string, entries: DatasetZipMember[], layout: DatasetZipLayout,
  output: fs.FileHandle, signal?: AbortSignal) {
  const write = async (buffer: Buffer) => {
    let cursor = 0;
    do {
      signal?.throwIfAborted();
      const { bytesWritten } = await output.write(buffer, cursor, buffer.length - cursor);
      if (!bytesWritten) throw new Error('Dataset archive write did not advance.');
      cursor += bytesWritten;
    } while (cursor < buffer.length);
  };
  for (const entry of entries) {
    await write(layout.local(entry));
    if (!entry.directory) await writeMember(root, entry, layout, write, signal);
  }

  // Rebuild the central directory in bounded windows. A large dataset no
  // longer retains a second copy of every path or needs one write per row.
  const window: Buffer[] = [];
  let length = 0;
  for (const entry of entries) {
    const row = layout.central(entry);
    window.push(row);
    length += row.length;
    if (length >= 128 * 1024) {
      await write(Buffer.concat(window, length));
      window.length = 0;
      length = 0;
    }
  }
  window.push(layout.end());
  await write(Buffer.concat(window));
  return layout.summary();
}

export async function createDatasetArchive(options: {
  datasetPath: string;
  datasetName: string;
  archivePath: string;
  signal?: AbortSignal;
}): Promise<DatasetArchiveResult> {
  const { signal, archivePath } = options;
  signal?.throwIfAborted();
  const root = await fs.realpath(options.datasetPath);
  const target = resolve(archivePath);
  const [revision] = await Promise.all([
    runBlood<string>('dataset-zip', { root, target }),
    prepareGenerationRules(),
  ]);
  signal?.throwIfAborted();
  const layout = new DatasetZipLayout();
  const entries = await collectDatasetEntries(root, options.datasetName, layout, signal);
  // Reject a replaced output or root before creating any partial file.
  signal?.throwIfAborted();
  await runBlood('dataset-zip', { root, target, revision });
  signal?.throwIfAborted();
  const staging = join(dirname(target), '.' + basename(target) + '.' + randomBytes(5).toString('hex') + '.partial');
  const output = await fs.open(staging, 'wx');
  let owner: BigIntStats | undefined;
  try {
    let summary: ReturnType<DatasetZipLayout['summary']>;
    try {
      owner = await output.stat({ bigint: true });
      summary = await writeDatasetZip(root, entries, layout, output, signal);
    } finally {
      await output.close();
    }
    const sealed = await fs.lstat(staging, { bigint: true });
    if (!sameFile(sealed, owner) || sealed.size !== BigInt(summary.archiveBytes)) {
      throw new Error('Dataset archive changed while packing.');
    }
    await checkSources(root, target, revision, entries, signal);
    // Publication is the commit point. Once submitted it must finish,
    // even if the client disconnects before receiving the response.
    signal?.throwIfAborted();
    await runBlood('dataset-zip', {
      root, target, staging, revision, device: String(owner.dev), inode: String(owner.ino),
      modified: String(sealed.mtimeNs), bytes: summary.archiveBytes,
    });
    return { archivePath, ...summary };
  } catch (error) {
    const current = await fs.lstat(staging, { bigint: true }).catch(() => null);
    if (owner && current && sameFile(current, owner)) await fs.unlink(staging).catch(() => {});
    signal?.throwIfAborted();
    throw error;
  }
}
