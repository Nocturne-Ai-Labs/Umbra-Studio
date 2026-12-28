import type { BigIntStats } from 'node:fs';
import { FileCheck, moveRetry, sameEntry } from './native/FileWorker';
import { streamBooruOriginal } from './BooruTransfer';
import { booruTransferSignal, normalizeBooruMediaUrl } from './native/BooruTransfer';
import { generationRules } from './native/GenerationRules';
import { datasetText } from './native/DatasetImportRules';
import { createHash, randomUUID } from 'node:crypto';
import { basename, extname, join, resolve } from 'node:path';
import * as fs from 'node:fs/promises';
import sharp from 'sharp';
import { copyFileExclusive } from './FsTransferCopy';
import {
  fetchDanbooruPosts, fetchE621Posts,
  fetchGelbooruPosts, fetchRule34Posts,
  type BooruApiConfig, type BooruImageResult,
} from './booruApi';

export { BooruSourceUnavailableError } from './BooruTransfer';
export { normalizeBooruMediaUrl };

function mediaRule(value: string, mode: 1 | 2) {
  const rules = generationRules();
  const field = datasetText(rules, value);
  return rules.booruMedia(field.byteOffset, field.length, mode);
}

function validDigest(value: string) {
  return typeof value === 'string' && value.length === 32 && !!mediaRule(value, 2);
}

const activeFiles = new Set<string>();
const providers = { danbooru: fetchDanbooruPosts, gelbooru: fetchGelbooruPosts, e621: fetchE621Posts, rule34: fetchRule34Posts };
type Provider = keyof typeof providers;
export type BooruDownloadSource = { url: string; md5: string; source?: string; postId?: string };
export function booruSourceSidecar(filename: string): string {
  return `.${filename}.booru.json`;
}

function validateFilename(filename: string): void {
  if (filename !== basename(filename) || !mediaRule(filename, 1)) {
    throw new Error('Invalid dataset media filename.');
  }
}

function validateTags(tags: unknown): void {
  if (tags != null && (!Array.isArray(tags) || tags.some(tag => typeof tag !== 'string'))) {
    throw new Error('Dataset tags must be a list of strings.');
  }
}

function verifyFormat(extension: string, format: number) {
  const rules = generationRules();
  const text = datasetText(rules, extension);
  return rules.booruVerify(text.byteOffset, text.length, format);
}

async function validateImage(path: string, extension: string, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  if (verifyFormat(extension, 0) === 2) return;
  const image = sharp(path, { failOn: 'warning', animated: true, limitInputPixels: 100_000_000 });
  const metadata = await image.metadata();
  signal?.throwIfAborted();
  const rules = generationRules();
  const field = datasetText(rules, metadata.format || '');
  const format = rules.importFormat(field.byteOffset, field.length, +!!(metadata.width && metadata.height), 1);
  if (!verifyFormat(extension, format)) {
    throw new Error('Downloaded image format does not match its filename.');
  }
  await image.stats();
  signal?.throwIfAborted();
}

async function inspect(path: string): Promise<BigIntStats | null> {
  try { return await fs.lstat(path, { bigint: true }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function sameSnapshot(current: BigIntStats | null, prior: BigIntStats | null) {
  if (!prior) return !current;
  return current?.ctimeNs === prior.ctimeNs && sameEntry(current, prior, FileCheck.Open);
}

function destinationPlan(media: BigIntStats | null, replace: boolean, source: BigIntStats | null,
  unchangedMedia = true, unchangedSource = true) {
  const kind = (entry: BigIntStats | null) => !entry ? 0 : entry.isFile() ? 1 : 2;
  const result = generationRules().booruDestination(kind(media), +replace, kind(source), +unchangedMedia, +unchangedSource);
  if (result === -1) throw new Error('The destination is not a regular image file.');
  if (result === -2) throw new Error('This image changed during the download. Retry to avoid overwriting another edit.');
  if (result === -3) throw new Error('The saved download source is not a regular file. The existing image was kept.');
  if (result === -4) throw new Error('The saved download source changed during the download. Retry to avoid overwriting another edit.');
  return result;
}

async function fileMatches(path: string, md5: string, signal?: AbortSignal): Promise<boolean> {
  try {
    signal?.throwIfAborted();
    const stat = await fs.lstat(path);
    if (!stat.isFile() || stat.size === 0 || generationRules().importBytes(0, stat.size, 0, Infinity)) return false;
    const hash = createHash('md5');
    const handle = await fs.open(path, 'r');
    try {
      for await (const chunk of handle.createReadStream()) {
        signal?.throwIfAborted();
        hash.update(chunk);
      }
    }
    finally { await handle.close(); }
    if (hash.digest('hex') !== md5) return false;
    await validateImage(path, extname(path).slice(1).toLowerCase(), signal);
    return true;
  } catch {
    signal?.throwIfAborted();
    return false;
  }
}

// A new file must never replace an entry that arrived during the download.
// Portable filesystems without hard links can still create exclusively.
async function publishNew(temporary: string, destination: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  try { await fs.link(temporary, destination); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EACCES' && moveRetry(code, 0, 0, true) !== -1) throw error;
    signal?.throwIfAborted();
    await copyFileExclusive(temporary, destination, () => signal?.throwIfAborted());
  }
}

async function ensureCaption(conceptPath: string, filename: string, tags?: string[], signal?: AbortSignal): Promise<void> {
  if (!tags?.length) return;
  const destination = join(conceptPath, `${basename(filename, extname(filename))}.txt`);
  const existingCaption = async () => {
    let found = false;
    // Gallery-dl captions use image.png.txt. Creating image.txt would shadow
    // that caption in Data Forge, including a deliberately empty edit.
    for (const path of [destination, join(conceptPath, `${filename}.txt`)]) {
      const existing = await inspect(path);
      if (existing && !existing.isFile()) throw new Error('The caption destination is not a regular file.');
      found ||= Boolean(existing);
    }
    return found;
  };
  // Existing captions, including empty ones, may have been edited deliberately.
  if (await existingCaption()) return;
  const temporary = join(conceptPath, `.caption-${randomUUID()}.tmp`);
  const handle = await fs.open(temporary, 'wx');
  try {
    try {
      await handle.writeFile(tags.join(', '), 'utf8');
      await handle.sync();
    } finally { await handle.close(); }
    if (await existingCaption()) return;
    try { await publishNew(temporary, destination, signal); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !await existingCaption()) throw error;
    }
  } finally { await fs.unlink(temporary).catch(() => undefined); }
}

export async function downloadBooruOriginal(options: {
  conceptPath: string; filename: string; source: BooruDownloadSource;
  replace?: boolean; tags?: string[]; signal?: AbortSignal;
}): Promise<{ filename: string; revision: number; alreadyExists: boolean }> {
  validateFilename(options.filename);
  validateTags(options.tags);
  options.signal?.throwIfAborted();
  const md5 = String(options.source.md5 || '').toLowerCase();
  if (!validDigest(md5)) throw new Error('The source did not provide a valid image checksum.');
  const url = normalizeBooruMediaUrl(options.source.url);
  if (!url) throw new Error('The image URL is not from a supported Data Forge source.');
  const destination = join(options.conceptPath, options.filename);
  const sourceDestination = join(options.conceptPath, booruSourceSidecar(options.filename));
  const lock = process.platform === 'win32' ? resolve(destination).toLowerCase() : resolve(destination);
  if (activeFiles.has(lock)) throw new Error('This image is already being downloaded.');
  activeFiles.add(lock);
  const id = randomUUID();
  const temporary = join(options.conceptPath, `.download-${id}.part`);
  const sourceTemporary = join(options.conceptPath, `.source-${id}.tmp`);
  let ownsImage = false;
  let ownsSource = false;
  try {
    const original = await inspect(destination);
    const replace = !!options.replace;
    if (destinationPlan(original, replace, null) === 1) {
      if (!await fileMatches(destination, md5, options.signal)) {
        throw new Error('An image with this name already exists and differs from the original. Use Re-download to replace it.');
      }
      destinationPlan(original, replace, null, sameSnapshot(await inspect(destination), original));
      options.signal?.throwIfAborted();
      await ensureCaption(options.conceptPath, options.filename, options.tags, options.signal);
      return { filename: options.filename, revision: (await fs.stat(destination)).mtimeMs, alreadyExists: true };
    }
    const existingSource = await inspect(sourceDestination);
    destinationPlan(original, replace, existingSource);
    const signal = booruTransferSignal('original', options.signal);
    const hash = createHash('md5');
    await streamBooruOriginal(url, signal, async () => {
      const output = await fs.open(temporary, 'wx');
      ownsImage = true;
      return {
        write(chunk) {
          hash.update(chunk);
          return output.writeFile(chunk);
        },
        sync: () => output.sync(),
        close: () => output.close(),
      };
    });
    signal.throwIfAborted();
    if (hash.digest('hex') !== md5) throw new Error('Image checksum mismatch. The existing file was kept.');
    await validateImage(temporary, extname(options.filename).slice(1).toLowerCase(), signal);
    const record = { version: 1, url: url.href, md5, source: options.source.source, postId: options.source.postId };
    const handle = await fs.open(sourceTemporary, 'wx');
    ownsSource = true;
    try { await handle.writeFile(JSON.stringify(record)); }
    finally { await handle.close(); }

    const [current, sidecar] = await Promise.all([inspect(destination), inspect(sourceDestination)]);
    const action = destinationPlan(original, replace, existingSource,
      sameSnapshot(current, original), sameSnapshot(sidecar, existingSource));
    signal.throwIfAborted();
    if (action === 2) await publishNew(temporary, destination, signal);
    else {
      await fs.rename(temporary, destination);
      ownsImage = false;
    }
    // Once the verified image is installed, finish pairing its repair metadata
    // even if the caller cancels. Never remove a competing edit on failure.
    try {
      if (!existingSource) await publishNew(sourceTemporary, sourceDestination);
      else {
        destinationPlan(original, replace, existingSource, true, sameSnapshot(await inspect(sourceDestination), existingSource));
        await fs.rename(sourceTemporary, sourceDestination);
        ownsSource = false;
      }
    } catch (error) {
      if (existingSource && sameSnapshot(await inspect(sourceDestination).catch(() => null), existingSource)) {
        await fs.unlink(sourceDestination).catch(() => undefined);
      }
      throw error;
    }
    await ensureCaption(options.conceptPath, options.filename, options.tags);
    return { filename: options.filename, revision: (await fs.stat(destination)).mtimeMs, alreadyExists: false };
  } finally {
    if (ownsImage) await fs.unlink(temporary).catch(() => undefined);
    if (ownsSource) await fs.unlink(sourceTemporary).catch(() => undefined);
    activeFiles.delete(lock);
  }
}

export async function resolveBooruRepairSource(
  conceptPath: string, filename: string, config: BooruApiConfig, signal?: AbortSignal,
  lookup: (provider: Provider, md5: string) => Promise<BooruImageResult[]> = (provider, md5) =>
    providers[provider](`md5:${md5}`, 1, 1, config[provider] as never, signal),
  refresh = false,
): Promise<BooruDownloadSource> {
  signal?.throwIfAborted();
  validateFilename(filename);
  let saved: BooruDownloadSource | null = null;
  let sourceContents: string | null = null;
  try {
    const sourcePath = join(conceptPath, booruSourceSidecar(filename));
    const sourceStat = await fs.lstat(sourcePath);
    if (!sourceStat.isFile() || sourceStat.size > 64 * 1024) throw new Error('The saved download source is unreadable.');
    sourceContents = await fs.readFile(sourcePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('The saved download source is unreadable.');
  }
  let malformed = false;
  if (sourceContents !== null) {
    try { saved = JSON.parse(sourceContents); }
    catch { malformed = true; }
  }
  signal?.throwIfAborted();
  const filenameHash = basename(filename, extname(filename)).toLowerCase();
  const savedHash = String(saved?.md5 || '').toLowerCase();
  const rules = generationRules();
  const selected = rules.booruSource(+validDigest(filenameHash), +!!(saved && validDigest(saved.md5)),
    +(savedHash === filenameHash), +!!(saved && normalizeBooruMediaUrl(saved.url)), +refresh, +malformed);
  if (selected === -2) throw new Error('The saved download source is unreadable.');
  if (selected === -1) throw new Error('No booru source is saved for this image, and its original hash filename is unavailable.');
  if (selected === 1) return saved!;
  const md5 = selected === 2 ? savedHash : filenameHash;
  let failed = false;
  const names = Object.keys(providers) as Provider[];
  const preferred = selected === 2 ? names.indexOf(saved?.source as Provider) : -1;
  for (let index = 0; index < names.length; index++) {
    const provider = names[rules.booruProviderAt(index, preferred, names.length)];
    signal?.throwIfAborted();
    try {
      const posts = await lookup(provider, md5);
      signal?.throwIfAborted();
      const post = posts.find(post => post.md5?.toLowerCase() === md5 && normalizeBooruMediaUrl(post.fullUrl));
      if (post?.fullUrl) return { url: post.fullUrl, md5, source: provider, postId: post.id };
    } catch {
      signal?.throwIfAborted();
      failed = true;
    }
  }
  throw new Error(failed
    ? 'Could not recover the original. Check Data Forge source API keys and network access, then retry. The existing file was kept.'
    : 'The original image is no longer available from the supported booru sources. The existing file was kept.');
}
