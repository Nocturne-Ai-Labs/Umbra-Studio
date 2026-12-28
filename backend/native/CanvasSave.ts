import { createHash } from 'node:crypto';
import { extname } from 'node:path';
import { asRecord, safeId } from './CanvasDocument';
import { runBlood } from './BloodSession';
import { canvasSize, canvasSlices, type CanvasBytes, type CanvasInput } from './CanvasTransfer';

type Row = Record<string, any>;
type Family = 'workspace-files' | 'canvas-files';
type Link = { slot: string; kind: string; key: string; label: string; url: string; transient: number };
type Plan = { urls: (string | null)[]; revision: number; serverRevision: number };

export type SavedCanvasLink = { key: string; name: string };
export type SavedCanvasProjection = { links: SavedCanvasLink[]; layouts: unknown[] };
type Upload = { index: number; key: string; stem: string; extension: string };

export function prepareCanvasSave(
  family: Family, id: string, project: Row, revision?: unknown, thumbnailBytes = 0,
) {
  const workspace = family === 'workspace-files';
  return runBlood<{ expected: number; name: string }>('canvas-uploads', {
    action: 'prepare', workspace, id, projectId: workspace ? project.id : undefined,
    name: workspace ? undefined : String(project.name || ''), thumbnailBytes,
    documentBytes: Buffer.byteLength(JSON.stringify(project), 'utf8'),
    // Invalid revision types must not arrive as a JSON null (the new-project default).
    revision: revision == null || Number.isFinite(revision) ? revision : 'invalid',
  });
}

// Bytes never enter JSON or the database. Reuse one digest per upload and
// yield while hashing large files or long runs of smaller uploads.
export async function prepareCanvasUploads(inputs: CanvasInput[]) {
  const uploaded = new Map<string, string>();
  const files: Array<{ filename: string; bytes: CanvasBytes }> = [];
  if (!inputs.length) return { uploaded, files };
  const batch = inputs.map(({ key, name, bytes }) => ({
    key: String(key || ''), extension: extname(String(name || '')), size: canvasSize(bytes),
  }));
  const plan = await runBlood<Upload[]>('canvas-uploads', { action: 'files', inputs: batch });
  let until = performance.now() + 2;
  for (const { index, key, stem, extension } of plan) {
    const { bytes } = inputs[index];
    const digest = createHash('sha256');
    for await (const part of canvasSlices(bytes, batch[index].size)) {
      digest.update(part);
      if (performance.now() >= until) {
        await new Promise<void>(resolve => setImmediate(resolve));
        until = performance.now() + 2;
      }
    }
    const filename = `${stem}-${digest.digest('hex').slice(0, 20)}${extension}`;
    uploaded.set(key, filename);
    files.push({ filename, bytes });
  }
  return { uploaded, files };
}

// Project IDs are already authorized by the service. Keep the ordinal-to-field
// binding here, and send the native planner just the link and upload facts.
export async function applyCanvasSavePlan(
  family: Family, directory: string, project: Row, stored: Row | SavedCanvasLink[] | null | undefined,
  uploaded: ReadonlyMap<string, string>, serverRevision = 0,
) {
  const workspace = family === 'workspace-files';
  const id = project.id;
  const prefix = workspace ? 'umbra-canvas-asset:' : 'umbra-project-asset:';
  const base = `/api/umbra-ui/${workspace ? 'canvas' : 'inpaint'}/projects/${encodeURIComponent(id)}/assets/`;
  const targets: { row: Row; field: string }[] = [];
  const links: Link[] = [];
  const previous: SavedCanvasLink[] = Array.isArray(stored) ? stored : [];
  const aliases = new Map<string, number>();
  const collect = (document: Row, saved: boolean) => {
    const bind = (row: Row, field: string, slot: string, kind: string, key: string, label: string) => {
      const raw = String(row[field] || '');
      if (saved) {
        previous.push({ key: slot, name: raw.startsWith(prefix) ? raw : '' });
        return;
      }
      let url = raw.trim();
      if (url.startsWith(base)) {
        const name = decodeURIComponent(url.slice(base.length).split(/[?#]/, 1)[0] || '');
        url = name || !workspace ? prefix + name : '';
      }
      let transient = 0;
      if (/^(blob:|data:)/i.test(url)) {
        if (!aliases.has(raw)) aliases.set(raw, aliases.size + 1);
        transient = aliases.get(raw)!;
      }
      // Opaque user-provided and embedded URLs stay local to the host.
      links.push({ slot, kind, key, label, url: url.startsWith(prefix) ? url : url ? 'external' : '', transient });
      targets.push({ row, field });
    };
    if (workspace) {
      for (const entity of document.entities || []) {
        if (entity.kind !== 'raster' && entity.kind !== 'mask') continue;
        bind(entity, 'imageUrl', 'entity:' + entity.id, entity.kind, entity.id, entity.name);
      }
      for (const row of document.generation?.pending || []) {
        bind(row, 'acceptanceMaskUrl', 'pending:' + row.jobId, 'pending', safeId(`pending-mask-${row.jobId}`), row.jobId);
      }
      for (const row of document.generation?.staging || []) {
        bind(row, 'acceptanceMaskUrl', `stage:${row.jobId}:${row.itemId}`, 'staging', safeId(`stage-mask-${row.jobId}-${row.itemId}`), row.id);
      }
      return;
    }
    const asset = (row: Row, slot: string) => {
      const item = asRecord(row.asset);
      const key = safeId(item.id);
      bind(item, 'imageUrl', slot, 'asset', key, String(item.name || key));
    };
    for (const row of document.layers || []) {
      const key = safeId(row.id);
      if (saved || row.kind === 'raster' || row.kind === 'control' || row.kind === 'reference') asset(row, 'layer:' + (row.id || ''));
      if (saved || row.kind === 'mask') bind(row, 'dataUrl', 'mask:' + (row.id || ''), 'ink', key, String(row.name || key));
    }
    for (const row of document.staging || []) {
      const key = safeId(row.id);
      asset(row, 'stage:' + (row.id || ''));
      bind(row, 'maskDataUrl', 'stage-mask:' + (row.id || ''), 'stage', safeId(key + '-mask'), String(row.name || key));
    }
    for (const row of document.pendingJobs || []) {
      const key = safeId(row.id);
      bind(row, 'maskDataUrl', 'job:' + (row.id || ''), 'job', safeId(key + '-pending-mask'), key);
    }
  };
  if (stored && !Array.isArray(stored)) collect(stored, true);
  collect(project, false);
  const plan = await runBlood<Plan>(family, {
    action: 'plan-save', directory, id, serverRevision, links, previous,
    uploads: Array.from(uploaded, ([key, name]) => ({ key, name })),
  }, { lane: workspace ? 'documents' : undefined, timeoutMs: 120_000 });
  if (plan.urls.length !== targets.length) throw new Error('Incomplete Canvas asset plan.');
  plan.urls.forEach((url, index) => {
    const { row, field } = targets[index];
    if (url !== null) row[field] = url;
  });
  if (workspace) project.serverRevision = plan.serverRevision;
}

export async function applyCanvasRestorePlan(
  family: Family, directory: string, project: Row, serverRevision: number, currentRevision = 0,
) {
  const workspace = family === 'workspace-files';
  const plan = await runBlood<Plan>(family, {
    action: 'plan-restore', directory, id: project.id, revision: project.revision ?? 0, currentRevision, serverRevision,
  }, { lane: workspace ? 'documents' : undefined });
  project.revision = plan.revision;
  project.updatedAt = Date.now();
  if (workspace) project.serverRevision = plan.serverRevision;
}
