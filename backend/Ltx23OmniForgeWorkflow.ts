import type { Ltx23OmniForgeControls } from '../shared/umbra-ui/ltx23OmniForge';
import { normalizeLtx23OmniForgeControls } from './native/OmniControl';
import { buildNativeOmniForge } from './native/Ltx23OmniForge';
export { assertLtx23OmniForgeRuntime } from './native/Ltx23Runtime';
import { assertOmniStagedFiles } from './native/OfficialGraph';

export interface Ltx23OmniForgeNode {
  class_type: string;
  inputs: Record<string, unknown>;
  _meta: Record<string, unknown>;
}
export type Ltx23OmniForgeGraph = Record<string, Ltx23OmniForgeNode>;

export function isLtx23OmniForgeWorkflow(graph: Record<string, unknown>): boolean {
  return Object.values(graph).some((entry) => (entry as Ltx23OmniForgeNode)?._meta?.umbra_role === 'ltx23_omniforge_model');
}

export interface Ltx23OmniForgeOptions {
  controls: Ltx23OmniForgeControls;
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  frames: number;
  fps: number;
  seed: number;
  loraStack?: unknown;
  audioEnabled?: boolean;
}

/** Umbra-owned API wiring. No ComfyUI calls or graph submission. */
export async function buildLtx23OmniForgeWorkflow(options: Ltx23OmniForgeOptions): Promise<Ltx23OmniForgeGraph> {
  return buildNativeOmniForge({ ...options, controls: normalizeLtx23OmniForgeControls(options.controls) });
}

export async function assertLtx23OmniForgeStagedMedia(graph: Ltx23OmniForgeGraph, inputRoot: string): Promise<void> {
  // Project only the media fields. Timeline prompts and other widget values
  // remain in Studio. Blood selects the tracks and checks first-use order.
  const timeline = JSON.parse(String(graph.director.inputs.timeline_data));
  const text = (value: unknown) => typeof value === 'string' ? value : '';
  await assertOmniStagedFiles({
    segments: timeline.segments.map((item: { type: unknown; imageFile?: unknown }) =>
      ({ kind: text(item.type), name: text(item.imageFile) })),
    audio: timeline.audioSegments.map((item: { audioFile: unknown }) => text(item.audioFile)),
    motion: timeline.motionSegments.map((item: { videoFile: unknown }) => text(item.videoFile)),
    retake: timeline.retakeVideo ? text(timeline.retakeVideo.imageFile) : null,
    nodes: Object.values(graph).map(node => ({
      kind: text(node.class_type), name: node.class_type === 'DaSiWa_Watermark' ? String(node.inputs.watermark_path) : '',
    })),
  }, inputRoot);
}
