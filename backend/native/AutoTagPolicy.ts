import { CoreError } from './CoreError';
import { generationRules } from './GenerationRules';
import { runtimeSegment } from './RuntimePaths';

const issues: Record<number, [number, string]> = {
  101: [400, 'Dataset name required'],
  102: [400, 'Invalid dataset name'],
  103: [400, 'Invalid caption request'],
  104: [400, 'dataset and concept required'],
  105: [500, 'Invalid caption lifecycle operation.'],
  106: [400, 'Invalid image selection'],
  107: [404, 'Dataset not found'],
  108: [503, 'The legacy caption helper is not installed.'],
  109: [500, 'No Python runtime available for captioning'],
  110: [500, 'Missing caption failure in save report.'],
  111: [400, 'Invalid dataset path'],
  112: [400, 'Invalid concept path'],
  113: [404, 'Concept not found'],
};

function decide(stage: number, facts: number, count = 0) {
  const decision = generationRules().captionLifecycle(stage, facts, count);
  if (decision >= 100 || !decision) {
    const [status, message] = issues[decision] ?? issues[105];
    throw new CoreError(message, status);
  }
  return decision;
}

export function captionRequest(input: Record<string, unknown> | null, legacy = false) {
  const body = input ?? {};
  const dataset = runtimeSegment(body.dataset);
  const concept = legacy ? '' : runtimeSegment(body.concept);
  decide(0, +legacy | (+!!input << 1) | (+!!body.dataset << 2) | (+!!dataset << 3) | (+!!concept << 4));
  return { body, dataset, concept };
}

export function captionWork(mode: number, persist: unknown) {
  const policy = decide(1, +(persist === false), mode);
  return { persist: !!(policy & 4), verifyMedia: !!(policy & 2), method: policy & 1 ? 'preserve' as const : 'model' as const };
}

export function captionFolder(path: string | null, legacy: boolean, accessible?: boolean) {
  decide(6, +legacy | (+!!path << 1) | (+(accessible !== undefined) << 2) | (+!!accessible << 3));
  return path!;
}

export function flatRequest(body: Record<string, unknown>) {
  const raw = body.selectedFiles ?? undefined;
  const invalid = raw !== undefined && (!Array.isArray(raw) || raw.some(item => typeof item !== 'string'));
  const task = decide(2, +invalid | (+(body.method === 'prepend') << 2) | (+!body.method << 3));
  const method = task === 2 ? 'florence' : typeof body.method === 'string' ? body.method : '';
  return { prepend: task === 1, method, selected: raw as string[] | undefined, prefix: String(body.prependTags || '') };
}

export async function captionHelper<T>(installed: boolean, candidates: () => Promise<T[]>) {
  decide(3, +installed);
  const [python] = await candidates();
  decide(3, +installed | 2 | (+!!python << 2));
  return python;
}

export function helperOutcome(code: number | null, failures?: number, rejected = false) {
  const action = decide(4, +rejected | (+(code === 0) << 1) | (+(failures !== undefined) << 2), failures);
  return { publish: action === 2, failed: action === 4, code: action === 4 ? 1 : code };
}

export function captionReceipt(filename: string, plan: { error: string } | { caption: string; tagCount: number },
  error: string | undefined) {
  const action = decide(5, +!!error | (+('error' in plan) << 1));
  if (action === 1) return { filename, success: false, error };
  return { filename, success: true, ...plan };
}
