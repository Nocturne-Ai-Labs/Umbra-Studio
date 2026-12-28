import { resolve } from 'node:path';
import type {
  UmbraUiControlPreprocessorSettings as ControlSettings, UmbraUiLayerUpscaleSettings as LayerSettings,
  UmbraUiBackgroundRemovalSettings as RemovalSettings,
  UmbraUiInpaintReferenceLayer as Reference, UmbraUiInpaintSettings as Settings, UmbraUiInpaintOutput as Output,
} from '../UmbraUiInpaintService';
import { inferUmbraUiClassicModelArchitecture, inferUmbraUiIpAdapterArchitecture } from './PipelineCatalog';
import { runBlood } from './BloodSession';
import { projectControlPreprocessor } from './InpaintBuild';
import type { InpaintHistoryLabel } from './ServiceHistory';

type Group = 'source' | 'mask' | 'control' | 'reference' | 'influence';
export type InpaintUpload = { group: Group; index: number; role: string; safeName: string; subfolder: string };
export type InpaintTool =
  | { route: 'control-preview'; settings: ControlSettings }
  | { route: 'layer-upscale'; settings: LayerSettings }
  | { route: 'background-removal'; settings: RemovalSettings };
type Requirements = { nodes: string[]; queryNode: string; queryInput: string; optionNode: string };
type ToolPlan = {
  label: Exclude<InpaintHistoryLabel, 'inpaint'>; upload: InpaintUpload; clientId: string;
  graph: Record<string, any>; metadataKey: string; metadata: Record<string, unknown> | null;
  rejected: string; missingId: string; missingOutput: string; maxBytes: number;
};

function descriptor(tool: InpaintTool) {
  if (tool.route === 'control-preview') return { control: projectControlPreprocessor(tool.settings) };
  if (tool.route === 'background-removal') return { modelName: String(tool.settings.model || '') };
  return { modelName: String(tool.settings.modelName || ''), maxDimension: tool.settings.maxDimension };
}

// Validate model selection before any source read. Send only the
// requested node names and input descriptors from the provider snapshot.
export async function prepareInpaintTool(job: string, tool: InpaintTool) {
  const request = { route: tool.route, job, ...descriptor(tool) };
  const profile = await runBlood<Requirements>('inpaint-tools', { ...request, action: 'requirements' });
  return async (
    source: string, size: number, nodes: ReadonlySet<string>,
    descriptor: (node: string, key: string) => unknown, requiredInputs: (node: string) => string[],
  ) => {
    const plan = await runBlood<ToolPlan>('inpaint-tools', {
      ...request, action: 'preview', source, size,
      nodes: profile.nodes.filter(node => nodes.has(node)),
      modelInput: profile.queryNode ? descriptor(profile.queryNode, profile.queryInput) : undefined,
      requiredInputs: profile.optionNode ? requiredInputs(profile.optionNode) : [],
    });
    const payload = {
      client_id: plan.clientId, prompt: plan.graph,
      extra_data: { extra_pnginfo: { workflow: plan.graph, [plan.metadataKey]: plan.metadata ?? tool.settings } },
    };
    return { ...plan, payload };
  };
}

type Payload = Partial<Record<Group, Array<Uint8Array | null>>>;
type Receipt = { name?: unknown; subfolder?: unknown; type?: unknown } | null;

export async function sendInpaintInputs(
  uploads: InpaintUpload[], bytes: Payload,
  send: (upload: InpaintUpload, payload: Uint8Array) => Promise<Receipt>,
) {
  const pending = uploads.map(async upload => {
    const payload = bytes[upload.group]?.[upload.index];
    if (!payload) throw new Error('Missing Inpaint upload payload.');
    const reply = await send(upload, payload);
    return {
      upload, input: reply?.type === 'input',
      name: typeof reply?.name === 'string' ? reply.name : undefined,
      subfolder: typeof reply?.subfolder === 'string' ? reply.subfolder : undefined,
    };
  });
  // No cleanup while a sibling upload can still recreate its directory.
  const receipts = await Promise.all(pending).catch(async error => {
    await Promise.allSettled(pending);
    throw error;
  });
  return runBlood<{
    source: string; mask: string; control: string[];
    reference: { imageInputName: string; maskInputName: string }[];
  }>('inpaint-tools', { action: 'confirm', receipts });
}

export function inpaintOutputRequest(
  source: string, settings: Pick<Settings, 'sourceFreeGeneration' | 'outputFolder' | 'modelFamily' | 'checkpointName'>,
  references: Pick<Reference, 'name' | 'method' | 'modelName'>[],
) {
  return {
    action: 'output', source, sourceFree: !!settings.sourceFreeGeneration, outputFolder: settings.outputFolder,
    model: settings.modelFamily, checkpoint: settings.checkpointName,
    architecture: inferUmbraUiClassicModelArchitecture(settings.modelFamily, settings.checkpointName),
    references: references.map(({ name, method, modelName }) => ({
      name, method, architecture: inferUmbraUiIpAdapterArchitecture(modelName),
    })),
  };
}

export function planInpaintOutput(...args: Parameters<typeof inpaintOutputRequest>) {
  return runBlood<{ stem: string; prefix: string; folder: string; title: string }>(
    'inpaint-tools', inpaintOutputRequest(...args),
  );
}

export function planInpaintCleanup(job: string) {
  return runBlood<{ parent: string; child: string; delays: number[] } | null>('inpaint-tools', { action: 'cleanup', job });
}

// Only native code interprets directory, device and file identities. Keep
// them opaque across a restart. The configured root is never taken from
// the portable ledger.
export type InpaintTicket = { job: string };
type InpaintFiles = 'prepare' | 'observe' | 'probe' | 'retire' | 'destinations';

function files<T>(action: InpaintFiles, root: string, request: object) {
  return runBlood<T>('inpaint-tools', { action, root: resolve(root), ...request }, { lane: 'provider' });
}

export async function stageInpaintInputs(
  job: string, root: string, tickets: Map<string, InpaintTicket>,
  uploads: InpaintUpload[], bytes: Payload, send: Parameters<typeof sendInpaintInputs>[2],
  allowed: () => boolean = () => true,
) {
  const ticket = root && await files<InpaintTicket | false | null>('prepare', root, {
    job, files: await Promise.all(uploads.map(async upload => {
      const data = bytes[upload.group]?.[upload.index];
      if (!data) throw new Error('Missing Inpaint upload payload.');
      const view = data.buffer instanceof ArrayBuffer
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : Uint8Array.from(data);
      const digest = Buffer.from(await crypto.subtle.digest('SHA-256', view)).toString('hex');
      return { name: upload.safeName, size: data.byteLength, digest };
    })),
  });
  if (!allowed()) return;
  try {
    return await sendInpaintInputs(uploads, bytes, send);
  } finally {
    // Even an invalid provider reply may have created files. Only the
    // original, previously absent folder and matching uploads qualify.
    if (ticket) {
      const observed = await files<InpaintTicket | false | null>('observe', root, { job, ticket }).catch(() => null);
      if (observed) tickets.set(job, observed);
    }
  }
}

export async function retireInpaintInputs(
  job: string, getRoot: () => string, tickets: Map<string, InpaintTicket>, allowed: () => boolean,
) {
  if (!allowed()) return;
  const root = getRoot();
  const ticket = tickets.get(job);
  if (!ticket || !root) return;
  const owns = () => allowed() && tickets.get(job) === ticket && getRoot() === root;
  try {
    const plan = await planInpaintCleanup(job);
    if (!plan) return;
    for (const delay of plan.delays) {
      if (delay) await Bun.sleep(delay);
      if (!owns()) return;
      // The extra probe permits a late cancellation or configuration
      // change to retire this owner before the destructive call.
      const probe = await files<boolean | null>('probe', root, { job, ticket });
      if (probe === null || !owns()) return;
      if (probe && await files<boolean | null>('retire', root, { job, ticket }) !== false) return;
    }
  } finally {
    if (tickets.get(job) === ticket) tickets.delete(job);
  }
}

export function inpaintMetadataPaths(root: string, outputs: Output[]) {
  return files<string[]>('destinations', root, { outputs });
}
