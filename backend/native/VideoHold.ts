import { normalizeOfficialVideoWorkflowSelection } from '../../shared/umbra-ui/officialVideoWorkflow';
import {
  dasiwaVideoGraphRoute, isVideoGenerationGraph, videoControlsPolicyIssue, type UmbraVideoRoutePolicy,
} from '../../shared/umbra-ui/videoRoutePolicy';
import { generationRules } from './GenerationRules';

const issues = [
  null,
  'Held: official workflow captures require an explicit video job.',
  'Held: the captured graph does not match its official DaSiWa workflow. Capture the pinned original again.',
  'Held: the official workflow capture selection is invalid. Capture the pinned original again.',
  'Held: this saved job has no explicit video generation controls. Its settings are retained; choose a Dasiwa route before creating a new video job. No saved-session fallback is allowed.',
  videoControlsPolicyIssue({}, 'dasiwa-only'),
];
const videoModes = new Set<unknown>(['txt2vid', 'img2vid', 'ref2vid', 'vid2vid']);
const captures = { 'h3-26': 1, 'h3-vsa': 2, 'ltx23-50': 3 };
const pageSize = 1024;
let pointer: number | undefined;

function promptFacts(value: unknown): number {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 0;
  const generation = value as Record<string, unknown>;
  const type = generation.mediaType === 'video' ? 8 : generation.mediaType === 'image' ? 16 : 0;
  if (generation.officialWorkflow != null) {
    const capture = normalizeOfficialVideoWorkflowSelection(generation.officialWorkflow);
    return type | (capture ? captures[capture.workflowId] : 4);
  }
  const controls = generation.video;
  const populated = controls && typeof controls === 'object' && !Array.isArray(controls) && Object.keys(controls).length;
  return type | (populated ? 32 : 0) | (videoModes.has(generation.outputMode) ? 64 : 0);
}

// Only flags cross the ABI. Graph traversal is shared with the browser,
// requested lazily and cached only within this synchronous observation.
// Never retain a WASM view across a graph read or await.
function holds(values: readonly unknown[], policy: UmbraVideoRoutePolicy, graph: unknown, pipeline?: unknown,
               prompts?: (string | null)[]): string | null {
  if (policy === 'all-routes' || !values.length) return null;
  const api = generationRules();
  pointer ||= api.blood_alloc(pageSize * 2, 16);
  if (!pointer) throw new Error('Unable to allocate video policy page.');
  const input = new Uint8Array(Math.min(pageSize, values.length));
  let facts = (graph === undefined ? 0 : 32) | (videoModes.has(pipeline) ? 64 : 0);
  let first: string | null = null;
  for (let start = 0; start < values.length; start += pageSize) {
    const count = Math.min(pageSize, values.length - start);
    for (let i = 0; i < count; i++) input[i] = promptFacts(values[start + i]);
    for (;;) {
      const page = new Uint8Array(api.memory.buffer, pointer, pageSize * 2);
      page.set(input);
      const code = api.videoHoldPage(pointer, count * 2, facts);
      if (code >= 0 && code < issues.length) {
        first ??= issues[code];
        if (prompts) {
          for (let i = 0; i < count; i++) {
            const issue = issues[page[count + i]];
            if (issue === undefined) throw new Error('Invalid video policy issue.');
            prompts[start + i] = issue;
          }
        } else if (first) return first;
        break;
      }
      const need = -code;
      if (need < 1 || need > 3 || (facts & need)) throw new Error('Invalid video policy query.');
      if (need & 1) {
        const route = dasiwaVideoGraphRoute(graph);
        facts |= route === 'h3-director' ? 4 : route === 'ltx23-omniforge' ? 8 : 0;
      }
      if ((need & 2) && isVideoGenerationGraph(graph)) facts |= 16;
      facts |= need;
    }
  }
  return first;
}

export function queueVideoPolicyHolds(values: readonly unknown[], policy: UmbraVideoRoutePolicy, graph: unknown,
                                      pipeline?: unknown, readiness?: string) {
  const prompts = new Array<string | null>(values.length).fill(readiness || null);
  const first = readiness || holds(values, policy, graph, pipeline, prompts);
  // Legacy controller snapshots use the request hold for missing generations.
  if (first) for (let i = 0; i < values.length; i++) if (!values[i]) prompts[i] = first;
  return { first, prompts };
}

export function firstVideoPolicyIssue(values: readonly unknown[], policy: UmbraVideoRoutePolicy, graph?: unknown) {
  return holds(values, policy, graph);
}

export function videoGenerationPolicyIssue(value: unknown, policy: UmbraVideoRoutePolicy, graph?: unknown) {
  return holds([value], policy, graph);
}

export function assertVideoGenerationPolicy(value: unknown, policy: UmbraVideoRoutePolicy, graph?: unknown) {
  const issue = videoGenerationPolicyIssue(value, policy, graph);
  if (issue) throw new Error(issue);
}
