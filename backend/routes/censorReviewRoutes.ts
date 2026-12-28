import { basename } from 'path';
import type { UmbraUiCensorReviewService } from '../UmbraUiCensorReviewService';
import { CensorReviewError } from '../native/ReviewProject';
import {
  exceedsReviewBudget, reviewImport, reviewLinkStatus, reviewObject, reviewReceipt, reviewRoute, type ReviewRoutePlan,
} from '../native/ReviewRoutes';

interface Context {
  service: UmbraUiCensorReviewService;
  source: (path: unknown) => string | Promise<string>;
  overlay: (path: string) => string | Promise<string>;
  tags: (path: string) => string[] | Promise<string[]>;
  output: (source: string, folder: unknown, pinned: unknown) => string | Promise<string>;
  links: (path: string) => Promise<{ previewUrl?: string; downloadUrl?: string }>;
  register: (path: string, censored: boolean, protectedMedia: boolean) => Promise<void>;
}
const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
async function readLimited(req: Request, plan: ReviewRoutePlan): Promise<Uint8Array> {
  if (exceedsReviewBudget(Number(req.headers.get('content-length')), plan))
    throw new CensorReviewError(plan.message, 413);
  const reader = req.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (exceedsReviewBudget(size, plan)) {
        await reader.cancel();
        throw new CensorReviewError(plan.message, 413);
      }
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
async function body(req: Request, plan: ReviewRoutePlan): Promise<Record<string, any>> {
  const bytes = await readLimited(req, plan);
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (!reviewObject(data)) throw new CensorReviewError('Invalid review request.');
  return data;
}

async function importImage(req: Request, plan: ReviewRoutePlan, context: Context, project: string) {
  const bytes = await readLimited(req, plan);
  const form = await new Response(bytes.buffer as ArrayBuffer, {
    headers: { 'Content-Type': req.headers.get('content-type') || '' },
  }).formData();
  const file = form.get('file');
  const path = await context.source(form.get('path'));
  const initial = JSON.parse(String(form.get('settings') || '{}'));
  if (initial.overlayPath) initial.overlayPath = await context.overlay(initial.overlayPath);
  switch (reviewImport(path, file)) {
    case 1:
      return context.service.importImage(project, { path, name: basename(path), tags: await context.tags(path) }, initial);
    case 2: {
      const upload = file as File;
      return context.service.importImage(project, {
        name: upload.name, bytes: new Uint8Array(await upload.arrayBuffer()),
      }, initial);
    }
    default:
      throw new CensorReviewError('Choose an upload up to 120 MB, or import a local image up to 256 MB.');
  }
}

async function currentLinks(context: Context, project: string, id: string) {
  const { service } = context;
  const item = await service.getItem(project, id);
  const receipt = reviewReceipt(item);
  const unavailable = () => json({ error: 'The current export is unavailable.' }, 404);
  if (!receipt || !await Bun.file(receipt.path).exists()) return unavailable();
  const links = await context.links(receipt.path).catch(() => ({}));
  // A user may edit, unapprove or detach the image while Gallery resolves
  // the file. Never send links for the old receipt in that case.
  const current = await service.getItem(project, id).catch(() => null);
  switch (reviewLinkStatus(item, current, links)) {
    case 200: return json({ path: receipt.path, ...links });
    case 403: return json({ error: 'The current export cannot be opened from this device.' }, 403);
    default: return unavailable();
  }
}

export async function handleCensorReviewRoute(req: Request, context: Context): Promise<Response> {
  try {
    const { project, item, filename, plan } = await reviewRoute(req);
    const { service } = context;
    const data = plan.body === 'json' ? await body(req, plan) : {};
    switch (plan.operation) {
      case 'list': return json(await service.list());
      case 'create': return json(await service.create(String(data.name || 'Censor review')));
      case 'project': return json(await service.getProject(project));
      case 'rename': return json(await service.rename(project, String(data.name || '')));
      case 'import': return json(await importImage(req, plan, context, project));
      case 'item': return json(await service.getItem(project, item));
      case 'remove': return json(await service.removeItem(project, item, data.revision));
      case 'edit': return json(await service.saveEdits(project, item, data, context.overlay));
      case 'asset':
        return new Response(Bun.file(await service.asset(project, item, filename)), {
          headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
        });
      case 'links': return await currentLinks(context, project, item);
      case 'detect': return json(await service.detect(project, item, data.revision));
      case 'render': return json(await service.render(project, item, data.revision));
      case 'approve-uncensored': return json(await service.approveUncensored(project, item, data.revision));
      case 'review': return json(await service.review(project, item, data.revision, data.approve === true));
      case 'export': {
        const exported = await service.exportItem(project, item, data.revision,
          source => context.output(source, data.outputFolder, data.pinnedOutputFolder), context.register);
        const links = await context.links(exported.path).catch(() => ({}));
        const current = await service.getItem(project, item).catch(() => null);
        // A successful export stays successful even if its receipt changed
        // before the optional links were ready.
        if (reviewLinkStatus(exported.item, current, links) === 404) return json(exported);
        return json({ ...exported, ...links });
      }
      default: return json({ error: 'Review route not found.' }, 404);
    }
  } catch (error) {
    return json(
      { error: error instanceof Error ? error.message : 'Review operation failed.' },
      error instanceof CensorReviewError ? error.status : 400,
    );
  }
}
