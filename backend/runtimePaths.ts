import { canonicalCandidate, isInsidePhysicalRoot } from './CanonicalCandidate';
import { isAbsolute, relative, resolve } from 'path';
import { settingsManager } from './settings/SettingsManager';
import { normalizeGalleryDirectoryPath } from './GalleryDirectoryPath';
import {
  runtimeDatasetPath, runtimeDrive, runtimeRoot, runtimeSegment, runtimeSpelling, runtimeUnder,
} from './native/RuntimePaths';

export interface ResolvedPath {
  fullPath: string;
  baseDir: string;
  relativePath: string;
}

export interface RuntimePathOptions {
  rootDir: string;
  comfyOutputRoot?: string;
  legacyOutputRoot?: string;
  trashRoot?: string;
  datasetsRelativeRoot?: string;
}

export function createRuntimePathHelpers(options: RuntimePathOptions) {
  const ROOT_DIR_RESOLVED = resolve(options.rootDir);
  const COMFY_OUTPUT_ROOT = options.comfyOutputRoot || 'Tools/ComfyUI/output';
  const LEGACY_OUTPUT_ROOT = options.legacyOutputRoot || 'User/Outputs';
  const TRASH_ROOT = options.trashRoot || 'User/Trash';
  const DATASETS_ROOT = resolve(ROOT_DIR_RESOLVED, options.datasetsRelativeRoot || 'User/Datasets');

  function isAbsolutePathInput(input: string): boolean {
    return runtimeDrive(input, isAbsolute(input)) === 1;
  }

  function comparisonKey(resolved: string, publicSpelling = false): string {
    // A backslash in an absolute POSIX filename is not a separator.
    // Keep display normalization separate from authorization.
    if (!publicSpelling && process.platform !== 'win32' && resolved.includes('\\')) return resolved;
    const normalized = runtimeSpelling(resolved, 'compare');
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
  }

  function normalizePathForCompare(input: string): string {
    return comparisonKey(resolve(input), true);
  }

  // Only these lexical roots are immutable. Re-read configured locations
  // and recheck physical ancestry on every operation.
  let workspaceKey: string | undefined;
  let datasetsKey: string | undefined;
  const workspace = (target: string) => runtimeUnder(target, workspaceKey ??= comparisonKey(ROOT_DIR_RESOLVED));

  function normalizeConfiguredPath(value: unknown): string {
    if (typeof value !== 'string') return '';
    return normalizeGalleryDirectoryPath(value);
  }

  function getDefaultOutputRootPath(): string {
    return COMFY_OUTPUT_ROOT;
  }

  function getConfiguredTrashStoragePath(): string {
    const configured = normalizeConfiguredPath(settingsManager.getAppSettings()['library.trashStoragePath']);
    return configured || TRASH_ROOT;
  }

  function normalizeOutputPathInput(inputPath: string): string {
    const normalized = runtimeSpelling(String(inputPath || ''), 'slashes');
    return runtimeUnder(normalized, LEGACY_OUTPUT_ROOT)
      ? COMFY_OUTPUT_ROOT + normalized.slice(LEGACY_OUTPUT_ROOT.length) : normalized;
  }

  function resolvePathCandidate(candidate: string): string {
    const path = normalizeOutputPathInput(candidate);
    const kind = runtimeDrive(path, isAbsolute(path));
    if (kind === 2) return resolve(path + '/');
    return kind === 1 ? resolve(path) : resolve(ROOT_DIR_RESOLVED, path);
  }

  function getResolvedTrashStorageDir(): string {
    return resolvePathCandidate(getConfiguredTrashStoragePath());
  }

  function getConfiguredExternalRoots(): string[] {
    const appSettings = settingsManager.getAppSettings();
    const roots = new Set<string>();

    const configuredOutput = normalizeConfiguredPath(appSettings['comfyui.externalOutputPath']);
    if (configuredOutput) roots.add(configuredOutput);

    const extraRootsEnabled = appSettings['library.enableExternalRoots'] !== false;
    if (extraRootsEnabled) {
      const configuredRoots = Array.isArray(appSettings['library.externalRoots']) ? appSettings['library.externalRoots'] : [];
      for (const entry of configuredRoots) {
        const normalized = normalizeConfiguredPath(entry);
        if (normalized && normalized !== TRASH_ROOT) roots.add(normalized);
      }
    }

    return Array.from(roots);
  }

  function isPathInsideRoot(fullPath: string): boolean {
    return Boolean(workspace(comparisonKey(resolve(fullPath))));
  }

  function external(target: string): boolean {
    for (const root of getConfiguredExternalRoots()) {
      if (runtimeUnder(target, comparisonKey(resolvePathCandidate(root)))) return true;
    }
    return false;
  }

  function isPathInsideAllowedRoots(fullPath: string): boolean {
    const target = comparisonKey(resolve(fullPath));
    return Boolean(workspace(target) || runtimeUnder(target, comparisonKey(getResolvedTrashStorageDir())) || external(target));
  }

  // Permission and presentation use the same spelling of the configured
  // trash location. Never save a permission decision for a later request.
  function project(fullPath: string, outside: boolean, trash = getResolvedTrashStorageDir()): string | null {
    const target = comparisonKey(fullPath);
    const inTrash = runtimeUnder(target, comparisonKey(trash));
    const inProject = workspace(target);
    let kind = runtimeRoot(inTrash, inProject, outside);
    if (kind === 5) kind = runtimeRoot(inTrash, inProject, outside, external(target));
    if (kind === 1) return runtimeSpelling(relative(ROOT_DIR_RESOLVED, fullPath), 'slashes') || '.';
    if (kind === 2) return TRASH_ROOT;
    if (kind === 3) {
      const suffix = runtimeSpelling(relative(trash, fullPath), 'slashes');
      return suffix && suffix !== '.' ? (TRASH_ROOT + '/' + suffix).replace(/\/+/, '/') : TRASH_ROOT;
    }
    return kind === 4 ? runtimeSpelling(fullPath, 'slashes') : null;
  }

  function toClientPath(fullPath: string): string {
    return project(resolve(fullPath), true)!;
  }

  const sanitizeDatasetSegment = runtimeSegment;
  const sanitizeDatasetRelativePath = runtimeDatasetPath;

  async function resolveDatasetPathSafe(...segments: Array<unknown>): Promise<string | null> {
    const safeSegments: string[] = [];
    for (const rawSegment of segments) {
      if (rawSegment == null || rawSegment === '') continue;
      const safeSegment = sanitizeDatasetSegment(rawSegment);
      if (!safeSegment) return null;
      safeSegments.push(safeSegment);
    }
    const candidate = resolve(DATASETS_ROOT, ...safeSegments);
    if (!runtimeUnder(comparisonKey(candidate), datasetsKey ??= comparisonKey(DATASETS_ROOT))) return null;
    const root = await canonicalCandidate(DATASETS_ROOT).catch(() => null);
    if (!root) return null;
    if (candidate === DATASETS_ROOT) return candidate;
    const physical = await canonicalCandidate(candidate).catch(() => null);
    return physical && isInsidePhysicalRoot(root, physical) ? candidate : null;
  }

  function resolvePath(inputPath: string, resolveOptions: { allowOutsideRoot?: boolean } = {}): ResolvedPath | null {
    let raw = String(inputPath || '');
    if (!raw || raw.includes('\0')) return null;
    raw = raw.trim();
    if (!raw) return null;

    const absolute = isAbsolutePathInput(raw);
    const logical = absolute ? raw : normalizeOutputPathInput(raw);
    const trash = !absolute && runtimeUnder(logical, TRASH_ROOT) ? getResolvedTrashStorageDir() : undefined;
    const fullPath = absolute ? resolve(logical)
      : trash ? resolve(trash, logical.slice(TRASH_ROOT.length).replace(/^\/+/, ''))
        : resolve(ROOT_DIR_RESOLVED, logical.replace(/^\/+/, ''));
    const relativePath = project(fullPath, resolveOptions.allowOutsideRoot === true, trash);
    return relativePath === null ? null : { fullPath, baseDir: ROOT_DIR_RESOLVED, relativePath };
  }

  return {
    COMFY_OUTPUT_ROOT,
    LEGACY_OUTPUT_ROOT,
    TRASH_ROOT,
    DATASETS_ROOT,
    isAbsolutePathInput,
    normalizePathForCompare,
    normalizeConfiguredPath,
    getDefaultOutputRootPath,
    getConfiguredTrashStoragePath,
    normalizeOutputPathInput,
    resolvePathCandidate,
    getResolvedTrashStorageDir,
    getConfiguredExternalRoots,
    isPathInsideRoot,
    isPathInsideAllowedRoots,
    toClientPath,
    sanitizeDatasetSegment,
    sanitizeDatasetRelativePath,
    resolveDatasetPathSafe,
    resolvePath,
  };
}
