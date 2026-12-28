import type { Anima38TextEncoderDevice } from '../shared/umbra-ui/animaTextEncoderDevice';
import { workflowNodes } from './native/WorkflowAssembly';

const RETAINED_PROMPT_NODE = 'UmbraAnima38BV2RetainedPrompt';

export function applyAnima38TextEncoderControls(
  graph: Record<string, unknown>,
  options: () => { device: Anima38TextEncoderDevice; retain: boolean },
): void {
  const plan = workflowNodes(graph, 'anima');
  if (!plan.hasAnima) return;
  const { device, retain } = options();
  if (!plan.anima(device === 'cpu', retain)) {
    throw new Error('The selected Anima pipeline does not support CPU text encoding. Update its workflow and try again.');
  }
  // Apply the device first so an invalid native input cannot leave a
  // half-rewritten graph with a retained prompt or CPU semantic loader.
  const native = plan.rows.indexOf(1);
  if (native >= 0) plan.nodes[native].inputs.device = 'cpu';
  for (let i = 0; i < plan.rows.length; i++) {
    if (plan.rows[i] === 2) plan.nodes[i].class_type = 'UmbraAnimaQwen35CpuLoader';
    if (plan.rows[i] === 4) plan.nodes[i].class_type = RETAINED_PROMPT_NODE;
  }
}

export function assertAnima38TextEncoderRetentionAvailable(
  graph: Record<string, any>,
  objectInfo: Record<string, unknown> | null,
): void {
  if (workflowNodes(graph, 'retention').missing(!!objectInfo?.[RETAINED_PROMPT_NODE])) {
    throw new Error('Anima 3.8B text encoder retention needs updated Umbra custom nodes. Restart Umbra-managed ComfyUI, or update its custom nodes through Umbra Setup, then try again.');
  }
}
