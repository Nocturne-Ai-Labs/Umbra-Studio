import { lstat } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { resolveAllowedGalleryPath } from './GalleryPathAccess';
import { copyMediaIntoComfyInput } from './UmbraUiMediaUploadService';
import { generationRules } from './native/GenerationRules';
import {
  StageRoute, stageKindRequired, stageKinds, stageKind, sourceKind, stagedKind, StagingError,
} from './native/ComfyStaging';

export async function stageComfyMedia(
  route: StageRoute, body: Record<string, unknown>,
  inputRoot: string, galleryRoots: string[], rootDir: string, signal: AbortSignal,
) {
  const policy = generationRules().comfyStageRequest;
  const ensure = route === StageRoute.Ensure;
  const image = route === StageRoute.Image;
  const rawKind = image ? '' : String(body?.kind || '').trim();
  const requested = ensure ? rawKind : rawKind.toLowerCase();
  const kind = stageKind(requested);
  const filename = ensure && typeof body?.filename === 'string' ? body.filename.trim() : '';
  const check = policy(route, 1, kind, filename ? stagedKind(filename) : 0, +!!filename);
  if (check === 4) throw new StagingError(stageKindRequired, 400);
  if (check === 400) throw new StagingError('Invalid staged ' + requested + ' name.', 400);

  // Keep the narrower input-root check separate from Gallery authorization.
  const staged = check === 1 ? await resolveAllowedGalleryPath(join(inputRoot, filename), [inputRoot]) : null;
  const reusable = staged ? await lstat(staged, { bigint: true }).catch(() => null) : null;
  const source = typeof body?.sourcePath === 'string' ? body.sourcePath : '';
  const trimmed = source.trim();
  switch (policy(route, 2, kind, 0, +!!reusable?.isFile() | (+!!trimmed << 1))) {
    case 1: return { filename, destPath: staged!, kind: stageKinds[kind], copied: false, expected: reusable! };
    case 400: throw new StagingError('sourcePath required', 400);
    case 409: throw new StagingError('The staged ' + requested + ' is unavailable. Choose or upload it again.', 409);
  }

  // The original image-only endpoint accepts leading spaces in a filename.
  const path = image ? source : trimmed;
  const resolved = await resolveAllowedGalleryPath(isAbsolute(path) ? path : join(rootDir, path), galleryRoots);
  const info = resolved ? await lstat(resolved, { bigint: true }).catch(() => null) : null;
  const decision = policy(route, 3, kind, resolved ? sourceKind(resolved) : 0, +!!resolved | (+!!info?.isFile() << 1));
  switch (decision) {
    case 403: throw new StagingError('Source ' + (image ? 'image' : 'media') + ' is outside available Gallery folders', 403);
    case 409: throw new StagingError('The staged ' + requested + ' is unavailable and its source cannot be restored from Gallery. Choose or upload it again.', 409);
    case 404: throw new StagingError(ensure ? 'The source ' + requested + ' is unavailable. Choose it again.'
      : image ? 'Source file not found' : 'Source media file not found', 404);
    case 400: throw new StagingError(image ? 'Select an image file'
      : 'Unsupported ' + (requested || 'media') + ' file: ' + basename(resolved!), 400);
  }
  if (!resolved || !info || !stageKinds[decision]) throw new Error('Invalid media staging decision.');
  signal.throwIfAborted();
  const copied = await copyMediaIntoComfyInput(resolved, inputRoot, info, signal);
  return { ...copied, kind: stageKinds[decision], copied: true };
}
