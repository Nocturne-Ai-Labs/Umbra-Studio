import { storedId } from './native/CanvasExport';
import { projectQueue, safeStoredFilename } from './CanvasPublication';
import { canvasSize, publishCanvasMedia, type CanvasBytes, type CanvasInput } from './native/CanvasTransfer';
import { parseFlux3LayoutRegions } from '../shared/umbra-ui/flux3Edit';
import {
  applyCanvasSavePlan, applyCanvasRestorePlan, prepareCanvasSave, prepareCanvasUploads, type SavedCanvasProjection,
} from './native/CanvasSave';
import { asRecord, normalizeCanvasDocument, safeId } from './native/CanvasDocument';
import { runBlood } from './native/BloodSession';
import { join, resolve, sep } from 'path';

const PROJECT_ASSET_PREFIX = 'umbra-canvas-asset:';
export type UmbraUiCanvasWorkspaceAssetInput = CanvasInput;

export interface UmbraUiCanvasWorkspaceProjectSummary {
  id: string;
  name: string;
  thumbnailUrl: string;
  entityCount: number;
  generationWidth: number;
  generationHeight: number;
  updatedAt: number;
}

export interface UmbraUiCanvasWorkspaceRestorePointSummary {
  id: string;
  name: string;
  createdAt: number;
  revision: number;
  entityCount: number;
  stagingCount: number;
}

function expectedRevision(input: unknown): number {
  const value = input ?? 0;
  if (!Number.isSafeInteger(value) || Number(value) < 0) throw new Error('Invalid Canvas server revision.');
  return Number(value);
}

export class UmbraUiCanvasWorkspaceProjectService {
  private readonly root: string;
  private readonly locked = projectQueue(id => this.projectRoot(id), () => this.recoveryPromise);
  private readonly recoveryPromise: Promise<void>;

  constructor(userRoot: string) {
    this.root = resolve(userRoot, 'UmbraUI', 'CanvasProjects');
    this.recoveryPromise = this.recoverInterruptedSaves();
    void this.recoveryPromise.catch(() => undefined);
  }

  private async recoverInterruptedSaves(): Promise<void> {
    await this.files('recover');
  }

  private projectRoot(projectIdInput: string): string {
    const projectId = storedId(projectIdInput, true);
    if (!projectId) throw new Error('A valid Canvas project id is required.');
    const target = resolve(this.root, projectId);
    if (!target.startsWith(`${this.root}${sep}`)) throw new Error('Invalid Canvas project path.');
    return target;
  }

  private projectAssetUrl(projectId: string, filename: string): string {
    return `/api/umbra-ui/canvas/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(filename)}`;
  }

  private projectThumbnailUrl(projectId: string, updatedAt: number): string {
    return `/api/umbra-ui/canvas/projects/${encodeURIComponent(projectId)}/thumbnail?rev=${Math.max(0, Math.round(updatedAt))}`;
  }

  private files<T>(action: string, id = '', payload: object = {}): Promise<T> {
    return runBlood<T>('workspace-files', { directory: this.root, action, id, ...payload }, {
      timeoutMs: action === 'fork' ? 120_000 : undefined,
      lane: action === 'list' || action === 'points' ? 'index' : 'documents',
    });
  }

  private hydrate(projectId: string, rawProject: unknown): Record<string, any> {
    const project = { ...asRecord(rawProject) };
    project.entities = (Array.isArray(project.entities) ? project.entities : []).map((entity: Record<string, any>) => {
      const imageUrl = String(entity.imageUrl || '');
      if (!imageUrl.startsWith(PROJECT_ASSET_PREFIX)) return entity;
      const filename = safeStoredFilename(imageUrl.slice(PROJECT_ASSET_PREFIX.length));
      return { ...entity, imageUrl: filename ? this.projectAssetUrl(projectId, filename) : '' };
    });
    const generation = { ...asRecord(project.generation) };
    for (const collectionName of ['pending', 'staging']) {
      generation[collectionName] = (Array.isArray(generation[collectionName]) ? generation[collectionName] : []).map((entry: Record<string, any>) => {
        const acceptanceMaskUrl = String(entry.acceptanceMaskUrl || '');
        if (!acceptanceMaskUrl.startsWith(PROJECT_ASSET_PREFIX)) return entry;
        const filename = safeStoredFilename(acceptanceMaskUrl.slice(PROJECT_ASSET_PREFIX.length));
        return { ...entry, acceptanceMaskUrl: filename ? this.projectAssetUrl(projectId, filename) : '' };
      });
    }
    project.generation = generation;
    return project;
  }

  private async readStored(id: string, expected?: number): Promise<Record<string, any> | null> {
    const result = await this.files<{ project: Record<string, any> } | null>(
      expected === undefined ? 'read' : 'check', id, { expected },
    );
    if (!result) return null;
    return normalizeCanvasDocument(result.project);
  }

  private async commit(project: Record<string, any>, expected: number): Promise<void> {
    await this.files('save', project.id, { project, expected });
  }

  async save(
    projectIdInput: string,
    rawProject: unknown,
    assetInputs: UmbraUiCanvasWorkspaceAssetInput[],
    thumbnailInput?: CanvasBytes,
  ): Promise<Record<string, any>> {
    return this.locked(projectIdInput, () => this.saveProject(projectIdInput, rawProject, assetInputs, thumbnailInput));
  }

  private async saveProject(
    projectIdInput: string,
    rawProject: unknown,
    assetInputs: UmbraUiCanvasWorkspaceAssetInput[],
    thumbnailInput?: CanvasBytes,
  ): Promise<Record<string, any>> {
    const previousRevision = asRecord(rawProject).serverRevision;
    const project = await normalizeCanvasDocument(rawProject);
    const projectId = safeId(projectIdInput);
    const { expected } = await prepareCanvasSave(
      'workspace-files', projectId, project, previousRevision, thumbnailInput ? canvasSize(thumbnailInput) : 0,
    );
    const projectRoot = this.projectRoot(projectId);
    const previous = await this.files<SavedCanvasProjection | null>('check-links', projectId, { expected });
    for (const regions of previous?.layouts || []) parseFlux3LayoutRegions(regions);
    const stored = previous?.links;
    const { uploaded, files } = await prepareCanvasUploads(assetInputs);
    await applyCanvasSavePlan('workspace-files', this.root, project, stored, uploaded, expected);
    for (const file of files) await publishCanvasMedia(projectRoot, true, file.bytes, file.filename);
    project.updatedAt = Date.now();
    await this.commit(project, expected);
    if (thumbnailInput && canvasSize(thumbnailInput) > 0) {
      try {
        await publishCanvasMedia(projectRoot, true, thumbnailInput);
      } catch (error) {
        console.warn('[CanvasProjects] Project saved, but its thumbnail could not be updated:', error);
      }
    }
    // Open clients can still reference earlier immutable assets in undo/redo history.
    // A save contains only the current document, so it cannot safely identify orphans.
    // Keep project assets until explicit project deletion; archives select current references.
    return this.hydrate(projectId, project);
  }

  async get(projectIdInput: string): Promise<Record<string, any> | null> {
    const projectId = safeId(projectIdInput);
    if (!projectId || projectIdInput !== projectId) return null;
    return this.locked(projectId, async () => {
      const stored = await this.readStored(projectId);
      return stored ? this.hydrate(projectId, stored) : null;
    });
  }

  async fork(projectIdInput: string, nameInput: unknown, expectedServerRevision?: unknown): Promise<Record<string, any>> {
    return this.locked(projectIdInput, () => this.forkProject(projectIdInput, nameInput, expectedServerRevision));
  }

  private async forkProject(projectIdInput: string, nameInput: unknown, expectedServerRevision?: unknown): Promise<Record<string, any>> {
    const sourceId = safeId(projectIdInput);
    if (!sourceId) throw new Error('A valid Canvas project id is required.');
    const project = await this.readStored(sourceId, expectedServerRevision === undefined ? undefined : expectedRevision(expectedServerRevision));
    if (!project) throw new Error('Save the Canvas project before creating a copy.');
    const now = Date.now();
    const targetId = safeId(`canvas-${now}-${Math.random().toString(36).slice(2, 10)}`);
    const expected = project.serverRevision;
    project.id = targetId;
    project.name = String(nameInput || `${project.name} Copy`).trim().slice(0, 160) || `${project.name} Copy`;
    project.revision = 0;
    project.serverRevision = 1;
    project.createdAt = now;
    project.updatedAt = now;
    await this.files('fork', sourceId, { expected, project });
    return this.hydrate(targetId, project);
  }

  async list(): Promise<UmbraUiCanvasWorkspaceProjectSummary[]> {
    await this.recoveryPromise;
    type Entry = Omit<UmbraUiCanvasWorkspaceProjectSummary, 'thumbnailUrl'> & { image: string; thumbnail: boolean };
    const entries = await this.files<Entry[]>('list');
    return entries.map(({ image, thumbnail, ...project }) => ({
      ...project,
      name: project.name.trim().slice(0, 240) || 'Untitled Canvas',
      thumbnailUrl: thumbnail ? this.projectThumbnailUrl(project.id, project.updatedAt)
        : image ? this.projectAssetUrl(project.id, image) + '?thumb=1' : '',
    })).sort((left, right) => right.updatedAt - left.updatedAt || left.name.localeCompare(right.name));
  }

  async listRestorePoints(projectIdInput: string): Promise<UmbraUiCanvasWorkspaceRestorePointSummary[]> {
    await this.recoveryPromise;
    const projectId = safeId(projectIdInput);
    if (!projectId || projectId !== projectIdInput) return [];
    const points = await this.files<UmbraUiCanvasWorkspaceRestorePointSummary[]>('points', projectId);
    return points.map(point => ({ ...point, name: point.name.trim().slice(0, 160) || 'Restore Point' }))
      .sort((left, right) => right.createdAt - left.createdAt || left.name.localeCompare(right.name));
  }

  async createRestorePoint(projectIdInput: string, nameInput: unknown): Promise<UmbraUiCanvasWorkspaceRestorePointSummary> {
    return this.locked(projectIdInput, () => this.createProjectRestorePoint(projectIdInput, nameInput));
  }

  private async createProjectRestorePoint(projectIdInput: string, nameInput: unknown): Promise<UmbraUiCanvasWorkspaceRestorePointSummary> {
    const projectId = safeId(projectIdInput);
    if (!projectId) throw new Error('A valid Canvas project id is required.');
    const project = await this.readStored(projectId);
    if (!project) throw new Error('Save the Canvas project before creating a restore point.');
    const createdAt = Date.now();
    const name = String(nameInput || 'Restore Point').trim().slice(0, 160) || 'Restore Point';
    const id = safeId(`${createdAt}-${name}-${Math.random().toString(36).slice(2, 8)}`);
    await this.files('add-point', projectId, {
      pointId: id, expected: project.serverRevision, point: { id, name, createdAt, project },
    });
    return {
      id,
      name,
      createdAt,
      revision: project.revision,
      entityCount: project.entities.length,
      stagingCount: project.generation.staging.length,
    };
  }

  async restoreRestorePoint(projectIdInput: string, restorePointIdInput: string, expectedServerRevision?: unknown): Promise<Record<string, any>> {
    return this.locked(projectIdInput, () => this.restoreProjectRestorePoint(projectIdInput, restorePointIdInput, expectedServerRevision));
  }

  private async restoreProjectRestorePoint(projectIdInput: string, restorePointIdInput: string, expectedServerRevision?: unknown): Promise<Record<string, any>> {
    const projectId = safeId(projectIdInput);
    if (!projectId) throw new Error('A valid Canvas project id is required.');
    const restored = await this.files<{ point: { project: unknown } } | null>('point', projectId, { pointId: restorePointIdInput });
    if (!restored) throw new Error('The Canvas restore point was not found.');
    const project = await normalizeCanvasDocument(restored.point.project);
    const expected = expectedRevision(expectedServerRevision);
    await this.readStored(projectId, expected);
    await applyCanvasRestorePlan('workspace-files', this.root, project, expected);
    await this.commit(project, expected);
    return this.hydrate(projectId, project);
  }

  async deleteRestorePoint(projectIdInput: string, restorePointIdInput: string): Promise<void> {
    const projectId = safeId(projectIdInput);
    if (!projectId) throw new Error('A valid Canvas project id is required.');
    await this.locked(projectIdInput, () => this.files('remove-point', projectId, { pointId: restorePointIdInput }));
  }

  async delete(projectIdInput: string): Promise<void> {
    await this.locked(projectIdInput, async () => {
      const saved = await this.readStored(projectIdInput);
      if (saved) await this.files('delete', projectIdInput, { expected: saved.serverRevision });
    });
  }

  private async media(id: string, key?: string): Promise<{ path: string; size: number } | null> {
    await this.recoveryPromise;
    const root = this.projectRoot(id);
    const size = await this.files<number | null>(key === undefined ? 'thumbnail' : 'asset', id, { key });
    return size === null ? null : { path: key === undefined ? join(root, 'thumbnail.png') : join(root, 'assets', key), size };
  }

  resolveAsset(id: string, filename: string) { return this.media(id, filename); }
  resolveThumbnail(id: string) { return this.media(id); }
}
