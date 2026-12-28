import { resolve } from 'node:path';
import { readRequestJson } from './BoundedRequestBody';
import { runBlood } from './native/BloodSession';
import { validVideoProjectId, validateVideoProject, type VideoStudioProject, type VideoStudioSummary } from '../shared/umbra-ui/videoStudioProject';

const MAX_BYTES = 16 * 1024 * 1024;
type Output = { path: string; name: string; type: string };
type Inventory = {
  inputs: Array<Output & { filename: string; shots: string[]; type: VideoStudioProject['media'][number]['kind'] }>;
  outputs: Output[];
};

export class VideoStudioProjectService {
  private readonly directory: string;
  constructor(userRoot: string) {
    const directory = resolve(userRoot, 'UmbraUI', 'VideoStudioProjects');
    this.directory = process.platform === 'win32' ? directory.replaceAll('\\', '/') : directory;
  }
  private run<T>(action: string, fields: object = {}) {
    return runBlood<T>('video-projects', { directory: this.directory, action, ...fields });
  }
  private async read(id: string): Promise<VideoStudioProject | null> {
    const data = await this.run<{ project: VideoStudioProject } | null>('read', { id });
    return data?.project ?? null;
  }
  async save(raw: unknown) {
    // Validate and snapshot the same schema the editor uses. Blood owns the
    // on-disk revision check, timestamp, size limit and atomic replacement.
    const snapshot = validateVideoProject(raw);
    const { revision, updatedAt: _updatedAt, ...project } = snapshot;
    const saved = await this.run<Pick<VideoStudioProject, 'revision' | 'updatedAt'>>('save', { id: project.id, revision, project });
    return Object.assign(snapshot, saved);
  }
  async registerCapture(id: string, captureId: string) {
    await this.run('capture', { id, captureId });
  }
  async recordOutputs(captureId: string, outputs: Output[]) {
    if (!outputs.length || typeof captureId !== 'string') return;
    await this.run('outputs', { captureId, outputs: outputs.map(({ path, name, type }) => ({ path, name, type })) });
  }
  media(id: string) {
    return this.run<Inventory>('media', { id });
  }
  async handle(req: Request): Promise<Response> {
    try {
      const url = new URL(req.url);
      const suffix = url.pathname.slice('/api/video/projects'.length);
      if (!suffix && req.method === 'GET') {
        return Response.json({ projects: await this.run<VideoStudioSummary[]>('list') });
      }
      const parts = suffix.slice(1).split('/');
      const id = parts[0];
      if (validVideoProjectId(id) && parts.length === 2) {
        if (parts[1] === 'media' && req.method === 'GET') return Response.json(await this.media(id));
        if (parts[1] === 'captures' && req.method === 'POST') {
          const body = await readRequestJson(req, 4096);
          await this.registerCapture(id, body.captureId);
          return Response.json({ success: true });
        }
      }
      if (parts.length !== 1) return Response.json({ error: 'Unknown project operation.' }, { status: 404 });
      if (!validVideoProjectId(id)) return Response.json({ error: 'Invalid project id.' }, { status: 400 });
      if (req.method === 'GET') {
        const project = await this.read(id);
        return Response.json(project ? { project } : { error: 'Project not found.' }, { status: project ? 200 : 404 });
      }
      if (req.method === 'PUT') {
        const body = await readRequestJson(req, MAX_BYTES);
        if (body?.id !== id) throw new Error('Project identity mismatch.');
        return Response.json({ project: await this.save(body) });
      }
      return Response.json({ error: 'Unsupported project operation.' }, { status: 405 });
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : 'Project operation failed.' },
        { status: Number((error as { status?: number }).status) || 400 });
    }
  }
}
