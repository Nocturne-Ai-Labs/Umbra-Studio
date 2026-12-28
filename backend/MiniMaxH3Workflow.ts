import { MINIMAX_H3_TURBO_PRESETS, type MiniMaxH3TurboControls } from '../shared/umbra-ui/minimaxH3Turbo';
import type { MiniMaxH3Guide } from '../shared/umbra-ui/minimaxH3Guides';
import { normalizeMiniMaxH3Guides, normalizeMiniMaxH3Turbo } from './native/VideoTimeline';
import { readComfyInputChoices } from '../shared/umbra-ui/comfyInputChoices';
import { runBlood } from './native/BloodSession';
import { graphOperation, matchH3Catalog } from './native/GraphControls';

type PromptNode = { class_type: string; inputs: Record<string, unknown>; _meta?: Record<string, unknown> };
type PromptGraph = Record<string, unknown>;

export interface MiniMaxH3AccelerationControls extends Partial<MiniMaxH3TurboControls> {
  model?: string;
  guides?: MiniMaxH3Guide[];
  guideFrameCount?: number;
  directorMode?: string;
  sageAttention?: 'auto' | 'disabled';
  allowCompile?: boolean;
  easyCacheEnabled?: boolean;
  easyCacheReuseThreshold?: number;
  easyCacheStartPercent?: number;
  easyCacheEndPercent?: number;
  shiftVideo?: number;
  shiftAudio?: number;
}

interface H3Plan {
  applied: boolean;
  edits: Array<{
    op: 'delete' | 'merge' | 'optional' | 'guide';
    id: string;
    kind: string;
    role: string;
    inputs: Record<string, unknown>;
  }>;
  issue: string;
}

// Share preset data and persisted-control normalization with the UI. Only
// H3 roles, frame counts and staged names are needed to plan the edits.
export async function applyMiniMaxH3Acceleration(
  graph: PromptGraph,
  controls: MiniMaxH3AccelerationControls = {},
  director?: { requested: boolean; found: boolean },
): Promise<boolean> {
  const entries = Object.entries(graph) as [string, PromptNode][];
  // Validation also checks non-H3 graphs. Keep those out of the native lane.
  if (!director && !entries.some(([, node]) => graphOperation('h3', node?._meta?.umbra_role))) return false;
  const nodes = entries.map(([id, node]) => {
    const raw = node?._meta?.umbra_role;
    const role = String(raw || '');
    return {
      id, role, exact: role === raw, timed: node?._meta?.umbra_h3_timed_guide === true,
      reference: node?.class_type === 'MiniMaxH3ReferenceToVideo',
      model: role === 'minimax_h3_model' ? String(node.inputs?.unet_name || '') : undefined,
      frames: role === 'minimax_h3_conditioning' ? String(Number(node.inputs?.length)) : undefined,
    };
  });
  const turbo = normalizeMiniMaxH3Turbo({ ...controls });
  const preset = turbo.turboPreset === 'none' ? undefined : MINIMAX_H3_TURBO_PRESETS[turbo.turboPreset];
  const plan = await runBlood<H3Plan>('h3-workflow', {
    nodes, model: controls.model ?? undefined, directorMode: controls.directorMode || '',
    enforceDirector: !!director, directorRequested: director?.requested, directorFound: director?.found,
    frames: String(controls.guideFrameCount ?? ''),
    guides: normalizeMiniMaxH3Guides(controls.guides).map(guide => ({
      kind: guide.kind, name: guide.sourceName, selected: !!guide.sourcePath, frame: guide.frameIndex,
    })),
    preset: preset?.mode, expectedAdapter: preset?.lora, expectedModel: preset?.model,
    adapter: turbo.turboLora, strength: turbo.turboStrength,
    sage: controls.sageAttention === 'auto', compile: controls.allowCompile === true,
    shiftVideo: controls.shiftVideo, shiftAudio: controls.shiftAudio,
    cache: controls.easyCacheEnabled === true, threshold: controls.easyCacheReuseThreshold ?? 0.2,
    start: controls.easyCacheStartPercent ?? 0.15, end: controls.easyCacheEndPercent ?? 0.95,
  });
  // Apply in order, including any earlier changes made before a validation
  // error. Both validation and submission pass private graph copies.
  for (const { op, id, kind, inputs, role } of plan.edits) {
    const node = graph[id] as PromptNode;
    if (op === 'delete') delete graph[id];
    else if (op === 'merge') Object.assign(node.inputs, inputs);
    else {
      const _meta = op === 'optional' ? { ...node?._meta, umbra_role: role } : { umbra_h3_timed_guide: true };
      graph[id] = { class_type: kind, inputs, _meta };
    }
  }
  if (plan.issue) throw new Error(plan.issue);
  return plan.applied;
}

// A catalog can contain many unrelated entries. Query the selected names
// locally, retaining the difference between missing and unverifiable files.
export async function assertMiniMaxH3Installed(
  controls: MiniMaxH3AccelerationControls,
  objectInfo: Record<string, unknown> | null,
): Promise<void> {
  const turbo = normalizeMiniMaxH3Turbo({ ...controls });
  const guides = normalizeMiniMaxH3Guides(controls.guides);
  if (turbo.turboPreset === 'none' && !guides.length) return;
  const choices = new Map<string, Set<string> | null>();
  function availability(kind: string, field: string, name: string) {
    if (!choices.has(kind)) {
      const node = objectInfo?.[kind] as { input?: { required?: Record<string, unknown> } } | undefined;
      const input = node?.input?.required?.[field];
      const values = field === 'lora_name' ? readComfyInputChoices(input)
        : !Array.isArray(input) ? null : Array.isArray(input[0]) ? input[0] : input[1]?.options;
      if (!Array.isArray(values)) choices.set(kind, null);
      else {
        const wanted = new Set(field === 'lora_name' ? [name]
          : guides.filter(guide => guide.kind === field).map(guide => guide.sourceName));
        choices.set(kind, matchH3Catalog(values, wanted));
      }
    }
    const names = choices.get(kind);
    return !names ? 'unknown' : names.has(name) ? 'installed' : 'missing';
  }
  const plan = await runBlood<H3Plan>('h3-workflow', {
    catalog: true, preset: turbo.turboPreset === 'none' ? '' : turbo.turboPreset, adapter: turbo.turboLora,
    availability: turbo.turboPreset === 'none' ? '' : availability('LoraLoaderModelOnly', 'lora_name', turbo.turboLora),
    guides: guides.map(({ kind, sourceName: name }) => ({
      kind, name, availability: availability(kind === 'audio' ? 'LoadAudio' : 'LoadImage', kind, name),
    })),
  });
  if (plan.issue) throw new Error(plan.issue);
}
