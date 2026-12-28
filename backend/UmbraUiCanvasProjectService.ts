import { storedId } from './native/CanvasExport';
import { projectQueue, replaceCanvasFile, safeStoredFilename, type CanvasReplacementHooks } from './CanvasPublication';
import { publishCanvasMedia, stageCanvasFile, type CanvasInput } from './native/CanvasTransfer';
import { applyCanvasSavePlan, applyCanvasRestorePlan, prepareCanvasSave, prepareCanvasUploads } from './native/CanvasSave';
import { randomUUID } from 'crypto';
import { join, resolve, sep } from 'path';
import { migrateProjectDocument } from './native/CanvasProject';
import { runBlood } from './native/BloodSession';

type StoredProject = { project: Record<string, any>; etag: string };

const PROJECT_ASSET_PREFIX = 'umbra-project-asset:';
export type UmbraUiCanvasProjectAssetInput = CanvasInput;

export interface UmbraUiCanvasProjectSummary {
  id: string;
  name: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  layerCount: number;
  stagingCount: number;
  updatedAt: number;
}

export interface UmbraUiCanvasProjectSnapshotSummary {
  id: string;
  name: string;
  createdAt: number;
  revision: number;
  layerCount: number;
  stagingCount: number;
}

export interface UmbraUiCanvasProjectServiceOptions {
  atomicReplacementHooks?: CanvasReplacementHooks;
}

export class UmbraUiCanvasProjectService {
  private readonly locked = projectQueue(id => this.projectRoot(id), () => this.recoveryPromise);
  private readonly root: string;
  private readonly recoveryPromise: Promise<void>;
  private readonly atomicReplacementHooks?: UmbraUiCanvasProjectServiceOptions['atomicReplacementHooks'];

  constructor(userRoot: string, options: UmbraUiCanvasProjectServiceOptions = {}) {
    this.root = resolve(userRoot, 'UmbraUI', 'InpaintProjects');
    this.atomicReplacementHooks = options.atomicReplacementHooks;
    this.recoveryPromise = this.recoverInterruptedTransactions();
    // Startup may finish before the first request. Surface recovery errors
    // to callers without an unhandled rejection in an idle Studio session.
    void this.recoveryPromise.catch(() => undefined);
  }

  private async recoverInterruptedTransactions(): Promise<void> {
    await this.files('init');
    await this.files('recover');
  }

  private projectRoot(projectId: string): string {
    const id = storedId(projectId);
    if (!id) throw new Error('A valid inpaint project id is required.');
    const target = resolve(this.root, id);
    if (target === this.root || !target.startsWith(`${this.root}${sep}`)) throw new Error('Invalid inpaint project path.');
    return target;
  }

  private files<T>(action: string, id = '', details: object = {}): Promise<T> {
    return runBlood<T>('canvas-files', { directory: this.root, action, id, ...details }, { timeoutMs: 120_000 });
  }

  private projectAssetUrl(projectId: string, filename: string): string {
    return `/api/umbra-ui/inpaint/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(filename)}`;
  }

  // Migration returns a detached document. Resolve its URLs only after
  // the immutable copy sent to storage has been acknowledged.
  private hydrateProject(projectId: string, project: Record<string, any>): Record<string, any> {
    const hydrate = (value: unknown): unknown => {
      if (typeof value === 'string' && value.startsWith(PROJECT_ASSET_PREFIX)) {
        return this.projectAssetUrl(projectId, value.slice(PROJECT_ASSET_PREFIX.length));
      }
      if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index++) value[index] = hydrate(value[index]);
        return value;
      }
      if (value && typeof value === 'object') {
        for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
          (value as Record<string, unknown>)[key] = hydrate(child);
        }
      }
      return value;
    };
    return hydrate(project) as Record<string, any>;
  }

  private async readStored(projectId: string): Promise<StoredProject | null> {
    const saved = await this.files<StoredProject | null>('read', projectId);
    return saved && { project: await migrateProjectDocument(saved.project), etag: saved.etag };
  }

  async save(
    projectIdInput: string,
    rawProject: unknown,
    assetInputs: UmbraUiCanvasProjectAssetInput[],
  ): Promise<Record<string, any>> {
    return this.locked(projectIdInput, () => this.saveProject(projectIdInput, rawProject, assetInputs));
  }

  private async saveProject(
    projectIdInput: string,
    rawProject: unknown,
    assetInputs: UmbraUiCanvasProjectAssetInput[],
  ): Promise<Record<string, any>> {
    await this.recoveryPromise;
    const projectId = storedId(projectIdInput);
    const project = await migrateProjectDocument(rawProject);
    const { name } = await prepareCanvasSave('canvas-files', projectId, project);
    const projectRoot = this.projectRoot(projectId);
    const saved = await this.readStored(projectId);
    const stored = saved?.project;
    project.id = projectId;
    project.name = name;
    project.updatedAt = Date.now();
    const { uploaded, files: pendingAssetWrites } = await prepareCanvasUploads(assetInputs);
    await applyCanvasSavePlan('canvas-files', this.root, project, stored, uploaded);

    for (const asset of pendingAssetWrites) {
      await publishCanvasMedia(projectRoot, false, asset.bytes, asset.filename, this.atomicReplacementHooks);
    }
    if (this.atomicReplacementHooks?.forceBackupPath) {
      const transactionId = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      // The hard-stop drill deliberately interrupts the legacy backup rename.
      const temporaryPath = join(projectRoot, `project.${transactionId}.tmp`);
      await stageCanvasFile(temporaryPath, JSON.stringify(project),
        () => replaceCanvasFile(temporaryPath, join(projectRoot, 'project.json'), 'inpaint', this.atomicReplacementHooks));
    } else {
      const cleaned = await this.files<boolean>('save', projectId, { expected: saved?.etag ?? '', project });
      if (!cleaned) console.warn('[InpaintProjects] Project saved. Unused images were retained because recovery data could not be checked.');
    }
    return this.hydrateProject(projectId, project);
  }

  async get(projectIdInput: string): Promise<Record<string, any> | null> {
    await this.recoveryPromise;
    const projectId = storedId(projectIdInput);
    if (!projectId) return null;
    return this.locked(projectId, async () => {
      const stored = await this.readStored(projectId);
      return stored ? this.hydrateProject(projectId, stored.project) : null;
    });
  }

  async list(): Promise<UmbraUiCanvasProjectSummary[]> {
    await this.recoveryPromise;
    const summaries = await this.files<UmbraUiCanvasProjectSummary[]>('list');
    return summaries.sort((left, right) => right.updatedAt - left.updatedAt || left.name.localeCompare(right.name));
  }

  async listSnapshots(projectIdInput: string): Promise<UmbraUiCanvasProjectSnapshotSummary[]> {
    await this.recoveryPromise;
    const projectId = storedId(projectIdInput);
    if (!projectId) return [];
    const snapshots = await this.files<UmbraUiCanvasProjectSnapshotSummary[]>('points', projectId);
    return snapshots.sort((left, right) => right.createdAt - left.createdAt || left.name.localeCompare(right.name));
  }

  async createSnapshot(projectId: string, nameInput: unknown): Promise<UmbraUiCanvasProjectSnapshotSummary> {
    const name = String(nameInput || 'Restore Point').trim().slice(0, 160) || 'Restore Point';
    return this.locked(projectId, () => this.files<UmbraUiCanvasProjectSnapshotSummary>('add-point', projectId, {
      key: randomUUID(), name,
    }));
  }

  async restoreSnapshot(projectIdInput: string, snapshotIdInput: string): Promise<Record<string, any>> {
    return this.locked(projectIdInput, () => this.restoreProjectSnapshot(projectIdInput, snapshotIdInput));
  }

  private async restoreProjectSnapshot(projectIdInput: string, snapshotIdInput: string): Promise<Record<string, any>> {
    await this.recoveryPromise;
    const projectId = storedId(projectIdInput);
    if (!projectId) throw new Error('A valid inpaint project id is required.');
    const current = await this.readStored(projectId);
    const result = await this.files<{ point: { project: unknown } } | null>('point', projectId, { key: snapshotIdInput });
    if (!result) throw new Error('The canvas restore point was not found.');
    const project = await migrateProjectDocument(result.point.project);
    project.id = projectId;
    await applyCanvasRestorePlan('canvas-files', this.root, project, 0, current?.project.revision);
    await this.files('restore', projectId, { expected: current?.etag ?? '', project });
    return this.hydrateProject(projectId, project);
  }

  async deleteSnapshot(projectIdInput: string, snapshotIdInput: string): Promise<void> {
    await this.recoveryPromise;
    const projectId = storedId(projectIdInput);
    if (!projectId) throw new Error('A valid inpaint project id is required.');
    await this.locked(projectId, () => this.files('remove-point', projectId, { key: snapshotIdInput }));
  }

  async delete(projectIdInput: string): Promise<void> {
    await this.locked(projectIdInput, () => this.files('delete', projectIdInput));
  }

  async resolveAsset(projectIdInput: string, filenameInput: string): Promise<{ path: string; size: number } | null> {
    await this.recoveryPromise;
    const projectRoot = this.projectRoot(projectIdInput);
    const filename = safeStoredFilename(filenameInput);
    if (!filename) return null;
    const size = await this.files<number | null>('asset', projectIdInput, { key: filename });
    return size === null ? null : { path: join(projectRoot, 'assets', filename), size };
  }
}
