import { workflowNodes } from './native/WorkflowAssembly';

type Graph = Record<string, unknown>;
type Controls = { checkpointName: string; width: number; height: number; batchSize: number; seed: number; steps: number; cfg: number; samplerName: string; scheduler: string; negativePrompt?: string; img2img?: { denoise: number }; tiledVae?: { enabled: boolean } };

export function normalizeIrisSamplingControls(graph: Graph, controls: Controls): void {
  const rules = workflowNodes(graph, 'sampling').sampling();
  if ((rules & 1) && controls.tiledVae) controls.tiledVae.enabled = false;
  if (!(rules & 2)) return;
  // CFG and the four-step schedule are distilled into the official checkpoint.
  controls.steps = 4; controls.cfg = 1; controls.samplerName = 'euler'; controls.scheduler = 'iris_turbo'; controls.negativePrompt = '';
}
export function applyIrisPipelineControls(graph: Graph, controls: Controls): void {
  const plan = workflowNodes(graph, 'iris');
  plan.iris();
  for (let i = 0; i < plan.rows.length; i++) {
    const patch = plan.rows[i];
    if (!patch) continue;
    const { inputs } = plan.nodes[i];
    if (patch & 1) inputs.model_name = controls.checkpointName;
    if (patch & 2) inputs.weight_dtype = 'float32';
    if (patch & 4) Object.assign(inputs, { width: controls.width, height: controls.height, batch_size: controls.batchSize,
      denoise: patch & 8 ? controls.img2img?.denoise ?? 0.65 : 1 });
    if (patch & 16) Object.assign(inputs, { seed: controls.seed, steps: controls.steps,
      cfg: controls.cfg, sampler_name: controls.samplerName, scheduler: controls.scheduler });
    if (patch & 32) inputs.sampler_name = 'euler';
    if (patch & 64) inputs.sigmas = '1, 0.938, 0.833, 0.625, 0';
  }
}
