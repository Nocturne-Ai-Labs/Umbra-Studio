import { extname } from 'node:path';
import type { CensorReviewItem as Item } from '../../shared/umbra-ui/censorReview';
import type { UmbraUiBackgroundRemovalSettings, UmbraUiLayerUpscaleSettings } from '../UmbraUiInpaintService';
import { runBlood } from './BloodSession';
import { generationRules } from './GenerationRules';

type Operation = 'missing' | 'list' | 'create' | 'project' | 'rename' | 'import' | 'item' | 'remove' | 'edit'
  | 'asset' | 'links' | 'detect' | 'render' | 'approve-uncensored' | 'review' | 'export';
export type ReviewRoutePlan = {
  operation: Operation; body: 'none' | 'json' | 'upload'; limit: number; message: string;
};

export async function reviewRoute(req: Request) {
  const parts = new URL(req.url).pathname.slice('/api/umbra-ui/censor-review/projects'.length)
    .split('/').filter(Boolean).map(decodeURIComponent);
  const [project, , item, , filename] = parts;
  const plan = await runBlood<ReviewRoutePlan>('review-routes', { action: 'route', method: req.method, parts });
  return { project, item, filename, plan };
}

export const exceedsReviewBudget = (total: number, plan: ReviewRoutePlan) =>
  generationRules().reviewGatePolicy(0, total, plan.limit, 0, 0, 0, 0) === 413;

export const reviewObject = (value: unknown) =>
  !!generationRules().reviewGatePolicy(1, 0, 0, +!!value, +(typeof value === 'object'), +Array.isArray(value), 0);

export function reviewImport(path: string, file: ReturnType<FormData['get']>) {
  return generationRules().reviewGatePolicy(2, file instanceof File ? file.size : 0, 0, +!!path, +(file instanceof File), 0, 0);
}

export function reviewReceipt(item: Item) {
  const receipt = item.lastExport;
  const usable = generationRules().reviewGatePolicy(3, 0, 0, +(item.status === 'approved'), +!!receipt?.registered,
    +(receipt?.editRevision === item.editRevision), +!!receipt?.path);
  return usable ? receipt : undefined;
}

type Links = { previewUrl?: string; downloadUrl?: string };

export function reviewLinkStatus(expected: Item, current: Item | null, links: Links) {
  const before = reviewReceipt(expected);
  const after = current && reviewReceipt(current);
  const same = current?.id === expected.id && current?.revision === expected.revision;
  const receipt = !!before && !!after && before.path === after.path && before.editRevision === after.editRevision
    && before.exportedAt === after.exportedAt;
  return generationRules().reviewGatePolicy(4, 0, 0, +same, +receipt, +!!links.previewUrl, +!!links.downloadUrl);
}

function numberField(value: unknown) {
  const n = Number(value) || 0;
  return Number.isFinite(n) ? n : Math.sign(n) * Number.MAX_SAFE_INTEGER;
}

function describe(raw: unknown) {
  const file = raw as { name?: unknown; arrayBuffer?: unknown; size?: unknown } | null;
  const named = !!file && typeof file === 'object' && typeof file.name === 'string';
  return {
    named, readable: typeof file?.arrayBuffer === 'function', file: raw instanceof File, bytes: numberField(file?.size),
    extension: named ? extname(file.name as string).toLowerCase().slice(1) : '',
  };
}

type ToolPlan = {
  layer: UmbraUiLayerUpscaleSettings; background: UmbraUiBackgroundRemovalSettings; cpu: {}; inpaint: {};
};

// Send only upload facts. The form and all file readers remain with Bun.
export function reviewTool<K extends keyof ToolPlan>(action: K, form: Pick<FormData, 'get'>, image: unknown, mask?: unknown) {
  return runBlood<ToolPlan[K] | { issue: string }>('review-routes', {
    action, image: describe(image), mask: describe(mask),
    modelName: action === 'layer' ? String(form.get('modelName') || '') : '',
    maxDimension: action === 'layer' ? numberField(form.get('maxDimension')) : 0,
    model: action === 'background' ? String(form.get('model') || '') : '',
  });
}
