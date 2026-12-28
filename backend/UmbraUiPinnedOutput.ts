import { resolve, join } from 'node:path';
import { mkdir, stat } from 'node:fs/promises';
import { resolveAllowedExistingGalleryPath } from './GalleryPathAccess';
import { normalizeGalleryDirectoryPath } from './GalleryDirectoryPath';

const PINNED_OUTPUT_RECOVERY = 'Select a different output folder or Default dated output, then generate again.';
const UNAVAILABLE = `The pinned output folder is unavailable. ${PINNED_OUTPUT_RECOVERY}`;
const NOT_WRITABLE = `The pinned output folder cannot be written to. ${PINNED_OUTPUT_RECOVERY}`;
const OUTSIDE_ROOTS = `The pinned output folder is outside the currently allowed Gallery roots. ${PINNED_OUTPUT_RECOVERY}`;

export async function assertUmbraUiPinnedOutputAvailable(requested: unknown, pins: unknown, resolveCandidate: (value: string) => string, allowedRoots: string[]): Promise<void> {
  const root = await resolveAuthorizedPinnedOutputRoot(requested, pins, resolveCandidate, allowedRoots);
  if (!root) return;
  await requireAvailableDirectory(root);
}

async function requireAvailableDirectory(root: string) {
  const available = await stat(root).then(entry => entry.isDirectory()).catch(() => false);
  if (!available) throw new Error(UNAVAILABLE);
}

export type UmbraPinnedOutputTask = 'txt2img' | 'img2img' | 'ref2img' | 'inpainting' | 'canvas' | 'Video' | 'Upscaled' | 'Censored' | 'Watermarked' | 'GIF';

// Check physical roots on both sides of mkdir, only for local requests.
export async function resolveUmbraPinnedTaskFolder(
  requested: unknown, pins: unknown, resolveCandidate: (value: string) => string,
  task: UmbraPinnedOutputTask, allowedRoots: string[],
): Promise<string> {
  const root = await resolveAuthorizedPinnedOutputRoot(requested, pins, resolveCandidate, allowedRoots);
  if (!root) return '';
  await requireAvailableDirectory(root);
  const folder = join(root, task);
  try {
    await mkdir(folder, { recursive: true });
  } catch {
    throw new Error(NOT_WRITABLE);
  }
  const authorized = await resolveAllowedExistingGalleryPath(folder, allowedRoots);
  if (!authorized) throw new Error(OUTSIDE_ROOTS);
  return authorized;
}

async function resolveAuthorizedPinnedOutputRoot(requested: unknown, pins: unknown, resolveCandidate: (value: string) => string, allowedRoots: string[]): Promise<string> {
  const root = resolveUmbraUiPinnedOutputFolder(requested, pins, resolveCandidate);
  if (!root) return '';
  const authorizedRoot = await resolveAllowedExistingGalleryPath(root, allowedRoots);
  if (!authorizedRoot) throw new Error(OUTSIDE_ROOTS);
  return authorizedRoot;
}

function comparablePath(value: string, caseInsensitive: boolean): string {
  const resolved = resolve(value);
  return caseInsensitive ? resolved.toLowerCase() : resolved;
}

export function resolveUmbraUiPinnedOutputFolder(
  requestedFolder: unknown,
  pinnedFolders: unknown,
  resolveCandidate: (value: string) => string,
  caseInsensitive = process.platform === 'win32',
): string {
  const requested = normalizeGalleryDirectoryPath(requestedFolder);
  if (!requested) return '';

  const resolvedRequested = resolve(resolveCandidate(requested));
  const requestedKey = comparablePath(resolvedRequested, caseInsensitive);
  const pins = Array.isArray(pinnedFolders) ? pinnedFolders : [];

  for (const rawPinnedFolder of pins) {
    const pinnedFolder = normalizeGalleryDirectoryPath(rawPinnedFolder);
    if (!pinnedFolder) continue;
    const resolvedPinnedFolder = resolve(resolveCandidate(pinnedFolder));
    if (comparablePath(resolvedPinnedFolder, caseInsensitive) === requestedKey) {
      return resolvedPinnedFolder;
    }
  }

  throw new Error(`The selected Umbra UI output folder is no longer pinned. ${PINNED_OUTPUT_RECOVERY}`);
}
