import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { bloodRoot, runBlood } from './BloodSession';
import { CoreError, decodeBlood } from './CoreError';

type MangaFonts = {
  fonts: Array<{ id: string; filename: string; label: string; url: string }>;
  issues: string[];
  folder: string;
};
type MangaDocument = { project: unknown; etag: string };

export const listMangaFonts = (directory: string) =>
  runBlood<MangaFonts>('manga', { action: 'fonts', directory }, { lane: 'fonts', timeoutMs: 120_000 });

export const listMangaProjects = (directory: string) =>
  runBlood<string[]>('manga', { action: 'list', directory });

// Keep large project transfers off the shared 64 MiB session. The header
// contains no body data, so the exact bytes are hashed and saved once.
function mangaFile<T>(header: object, body: string | Buffer = '',
    decode: (output: Buffer) => T = output => decodeBlood<T>(output.toString('utf8'))): Promise<T> {
  return new Promise((resolve, reject) => {
    const exe = join(bloodRoot, 'native', 'bin', process.platform === 'win32' ? 'umbra-core.exe' : 'umbra-core');
    const child = execFile(exe, ['manga-file'], {
      cwd: bloodRoot, windowsHide: true, timeout: 120_000, maxBuffer: 100_262_144, encoding: 'buffer',
    }, (error, stdout) => {
      if (error) return reject(new CoreError('Manga file operation stopped. Check the saved project before retrying.'));
      try { resolve(decode(stdout)); }
      catch (problem) { reject(problem); }
    });
    child.stdin?.on('error', () => { /* execFile reports child exit. Never replay an unacknowledged save. */ });
    child.stdin?.write(JSON.stringify(header) + '\n');
    child.stdin?.end(body);
  });
}

export async function readMangaProject(directory: string, name: string): Promise<MangaDocument> {
  const request = { action: 'get', directory, name };
  const result = await runBlood<MangaDocument | { large: true }>('manga', request);
  return 'large' in result ? mangaFile<MangaDocument>(request) : result;
}

export const writeMangaProject = (directory: string, name: string, expected: string | null, data: string) =>
  mangaFile<{ etag: string }>({ action: 'save', directory, name, expected: expected ?? '' }, data);

export const readMangaFont = (directory: string, hash: string) =>
  mangaFile({ action: 'font', directory, name: hash }, '', output => {
    // Errors use the standard JSON reply. Success appends LF and the raw font.
    const split = output.indexOf(10);
    const { ext } = decodeBlood<{ ext: string }>(output.toString('utf8', 0, split < 0 ? output.length : split));
    if (split < 0 || split + 1 === output.length) throw new CoreError('Incomplete Manga font response.');
    return { ext, bytes: output.subarray(split + 1) };
  });

export const writeMangaTransfer = (directory: string, extension: string, bytes: Buffer) =>
  mangaFile<{ name: string }>({ action: 'transfer', directory, name: extension }, bytes);
