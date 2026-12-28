import { resolve } from 'node:path';
import {
  normalizeUmbraCanvasStudioProject,
  type UmbraCanvasStudioProject,
  type UmbraCanvasStudioProjectSummary,
} from '../shared/umbra-ui/canvasStudioTypes';
import { runBlood } from './native/BloodSession';
import { CoreError } from './native/CoreError';

export interface UmbraCanvasStudioRevisionSummary {
  id: string;
  name: string;
  revision: number;
  artboardCount: number;
  shelfCount: number;
  createdAt: number;
}

export class UmbraCanvasStudioConflictError extends Error {
  readonly status = 409;
}

export class UmbraUiCanvasStudioProjectService {
  private readonly directory: string;

  constructor(userRoot: string) {
    this.directory = resolve(userRoot, 'UmbraUI', 'CanvasStudioProjects');
  }

  private async files<T>(action: string, id = '', fields: object = {}): Promise<T> {
    try {
      return await runBlood<T>('studio-projects', { directory: this.directory, action, id, ...fields });
    } catch (error) {
      if (error instanceof CoreError) {
        if (error.status === 409) throw new UmbraCanvasStudioConflictError(error.message);
        if (error.status === 404) throw Object.assign(error, { code: 'ENOENT' });
      }
      throw error;
    }
  }

  async save(projectId: string, rawProject: unknown): Promise<UmbraCanvasStudioProject> {
    if (!rawProject || typeof rawProject !== 'object' || Array.isArray(rawProject)
      || (rawProject as { id?: unknown }).id !== projectId) {
      throw new Error('The Canvas Studio project id does not match its save target.');
    }
    // Reject an oversized client document before editor normalization drops
    // unknown fields. Blood separately limits the final, formatted file.
    if (Buffer.byteLength(JSON.stringify(rawProject)) > 16 * 1024 * 1024) {
      throw new Error('The Canvas Studio project exceeds the 16 MB limit.');
    }
    const project = normalizeUmbraCanvasStudioProject(rawProject, { projectId });
    const stamp = await this.files<Pick<UmbraCanvasStudioProject, 'revision' | 'updatedAt'>>('save', projectId, { project });
    return { ...project, ...stamp };
  }

  async get(projectId: string): Promise<UmbraCanvasStudioProject | null> {
    const saved = await this.files<{ project: unknown } | null>('read', projectId);
    return saved && normalizeUmbraCanvasStudioProject(saved.project, { projectId });
  }

  async list(): Promise<UmbraCanvasStudioProjectSummary[]> {
    const rows = await this.files<UmbraCanvasStudioProjectSummary[]>('list');
    return rows.sort((left, right) => right.updatedAt - left.updatedAt || left.name.localeCompare(right.name));
  }

  async delete(projectId: string): Promise<void> {
    await this.files('delete', projectId);
  }

  async listRevisions(projectId: string): Promise<UmbraCanvasStudioRevisionSummary[]> {
    return this.files('revisions', projectId);
  }

  async restoreRevision(projectId: string, revisionId: string): Promise<UmbraCanvasStudioProject> {
    const saved = await this.files<{ project: unknown }>('restore', projectId, { revisionId });
    return normalizeUmbraCanvasStudioProject(saved.project, { projectId });
  }
}
