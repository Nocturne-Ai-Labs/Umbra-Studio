import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { inspectOfficialSource, readOfficialSource, readOfficialCapture, storeOfficialCapture, verifyOfficialExports } from './native/OfficialWorkflows';
import { generationRules } from './native/GenerationRules';
import {
  assertOfficialPin, assertOfficialReceipt, describeOfficialDirector, officialReadiness, officialUiTopology, parseOfficialImport,
} from './native/OfficialCatalog';
export { officialUiTopology } from './native/OfficialCatalog';
import { isOfficialVideoWorkflowId, normalizeOfficialVideoWorkflowSelection, type OfficialVideoWorkflowId, type OfficialVideoWorkflowSelection } from '../shared/umbra-ui/officialVideoWorkflow';
import { videoGraphNodes } from '../shared/umbra-ui/videoRoutePolicy';
import { applyOfficialVideoBindings, assertOfficialApiGraph, assertOfficialApiRuntime, assertOfficialStagedMedia } from './native/OfficialGraph';
export { applyOfficialVideoBindings, assertOfficialApiGraph, assertOfficialApiRuntime, assertOfficialStagedMedia } from './native/OfficialGraph';

type Node = { class_type: string; inputs: Record<string, unknown>; _meta?: Record<string, unknown> };
export type OfficialApiGraph = Record<string, Node>;
const SOURCE_COMMIT = 'befdca4f21e5bdd671a8ebf9e6c820f5f4aa7c50';
export const OFFICIAL_VIDEO_SOURCES = {
  'h3-26': { name: 'DaSiWa H3 MythicAlchemy C-MMH3-35', sourceCommit: '7fbf5ca233fa2253bb0b9329ce3072b5c2da6f2a', family: 'minimax_h3', sha256: '686009dcde667a69d75de01b8c6cc73a454d21d9b8e37918af209ad8a08ea684', path: 'C-MMH3/DaSiWa MiniMaxH3 MythicAlchemy C-MMH3-35.json' },
  'h3-vsa': { name: 'H3 REF2VA Turbo + Sparse Attention (Experimental)', sourceCommit: '43bc259f14bdcc790d10234a53321b1c1011c29c', family: 'minimax_h3', sha256: 'a59c255e51385f7ee81efae08712113b9f1a9408374493ecae02aaa9e38f8623', path: 'C-MMH3/DaSiWa MiniMaxH3 MythicAlchemy C-MMH3-33.json' },
  'ltx23-50': { name: 'DaSiWa LTX OmniForge C-LTX23-51', sourceCommit: SOURCE_COMMIT, family: 'ltx23', sha256: '11dd7a6497511848c8c8029dac0ad1b2538404efc6683bd329e99e947472dd47', path: 'C-LTX23/DaSiWa LTX OmniForge C-LTX23-51.json' },
} as const;
const record = (value: unknown): Record<string, any> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
export const officialGraphSha256 = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export interface OfficialWorkflowCapture {
  workflowId: OfficialVideoWorkflowId;
  sourceCommit: string;
  sourceSha256: string;
  serializer: 'comfy-native-v1';
  graphSha256: string;
  workflowSha256: string;
  capturedAt: number;
  saveLastFrame?: boolean;
  nativeExport?: { workflowTextSha256: string; apiTextSha256: string };
}
export function officialCaptureMetadata(document: unknown): OfficialWorkflowCapture | null {
  const meta = record(record(document).umbra_official_workflow);
  if (!isOfficialVideoWorkflowId(meta.workflowId)) return null;
  const source = OFFICIAL_VIDEO_SOURCES[meta.workflowId];
  const digest = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  const valid = generationRules().officialCapture(0, +(meta.sourceCommit === source.sourceCommit),
    +(meta.sourceSha256 === source.sha256), +(meta.serializer === 'comfy-native-v1'),
    +digest(meta.graphSha256), +digest(meta.workflowSha256));
  return valid ? meta as OfficialWorkflowCapture : null;
}

export class OfficialVideoWorkflowService {
  constructor(private sourceRoot: string, private captureRoot: string, private inputRoot?: () => string,
    private nativeExportRoot = join(captureRoot, '..', 'OfficialNativeExports'),
    private runtimePackages?: (graph: OfficialApiGraph, id: OfficialVideoWorkflowId) => Promise<void>) {}
  async source(id: OfficialVideoWorkflowId): Promise<string> {
    return readOfficialSource(this.sourceRoot, { workflowId: id, sourceSha256: OFFICIAL_VIDEO_SOURCES[id].sha256 });
  }
  async catalog(objectInfo: Record<string, any> | null, managed: boolean, current?: () => Promise<boolean>) {
    const sources = await Promise.all((Object.keys(OFFICIAL_VIDEO_SOURCES) as OfficialVideoWorkflowId[]).map(async id => {
      const definition = OFFICIAL_VIDEO_SOURCES[id];
      const issues: string[] = [];
      let nodeTypes: string[] = [];
      try {
        nodeTypes = await inspectOfficialSource(this.sourceRoot, { workflowId: id, sourceSha256: definition.sha256 });
      } catch (error) { issues.push(String((error as Error).message)); }
      return { id, definition, nodeTypes, issues };
    }));
    // A slow inventory scan can outlive the owned ComfyUI process. Retain
    // source diagnostics while discarding a superseded runtime catalog.
    if (managed && current && !await current().catch(() => false)) {
      managed = false;
      objectInfo = null;
    }
    return sources.map(({ id, definition, nodeTypes, issues }) => {
      return { id, ...definition, sourceUrl: `https://github.com/darksidewalker/dasiwa-comfyui-workflows/blob/${definition.sourceCommit}/${encodeURI(definition.path)}`, sourceCommit: definition.sourceCommit, license: 'GPL-3.0', nodeTypes, ...officialReadiness(id, nodeTypes, objectInfo, managed, issues), qualification: id === 'h3-vsa' ? 'Umbra adaptation of DaSiWa with Kablex Ref2VA-VSA (Apache-2.0). Requires Turbo LoRA, VSA gate and CUDA sol_attn; Short Director GPU render verified on RTX 4090; other hardware and extended modes remain unqualified.' : id === 'h3-26' ? 'Short REF2VA timeline render and Results playback verified on RTX 4090.' : 'GPU execution and quality are unverified.' };
    });
  }
  async importNativeExports(id: OfficialVideoWorkflowId, payload: any, objectInfo: Record<string, any> | null,
    beforeStore?: () => Promise<void>) {
    const workflowText = payload?.workflowText, apiText = payload?.apiText, sourceSha256 = payload?.sourceSha256;
    const workflow = await parseOfficialImport(workflowText, 'Workflow JSON');
    const promptGraph = await parseOfficialImport(apiText, 'API JSON');
    return this.capture(id, { sourceSha256, serializer: 'comfy-native-v1', workflow, promptGraph }, objectInfo,
      { workflowText, apiText }, beforeStore);
  }
  async capture(id: OfficialVideoWorkflowId, payload: any, objectInfo: Record<string, any> | null,
    nativeExports?: { workflowText: string; apiText: string }, beforeStore?: () => Promise<void>) {
    if (payload?.saveLastFrame !== undefined && typeof payload.saveLastFrame !== 'boolean') throw new Error('Last-frame export must be enabled or disabled.');
    const sourceUi = JSON.parse(await this.source(id));
    assertOfficialPin(payload?.sourceSha256 === OFFICIAL_VIDEO_SOURCES[id].sha256, payload?.serializer,
      () => officialUiTopology(payload.workflow) === officialUiTopology(sourceUi));
    const graph = videoGraphNodes(payload.promptGraph) as OfficialApiGraph;
    await assertOfficialApiGraph(graph, id, payload.workflow);
    await assertOfficialApiRuntime(graph, objectInfo);
    if (this.runtimePackages) await this.runtimePackages(graph, id);
    if (this.inputRoot) await assertOfficialStagedMedia(graph, this.inputRoot());
    const captureId = `official-dasiwa-${id}-${randomUUID()}`;
    if (beforeStore) await beforeStore();
    const metadata = await storeOfficialCapture({
      directory: this.captureRoot, exportRoot: this.nativeExportRoot, workflowId: id, captureId,
      sourceCommit: OFFICIAL_VIDEO_SOURCES[id].sourceCommit, sourceSha256: OFFICIAL_VIDEO_SOURCES[id].sha256,
      saveLastFrame: payload.saveLastFrame,
    }, graph, payload.workflow, nativeExports);
    const document = { prompt: graph, workflow: payload.workflow, umbra_official_workflow: metadata };
    return { captureId, document, ...this.describe(document) };
  }
  describe(document: any) {
    const metadata = officialCaptureMetadata(document);
    if (!metadata) throw new Error('Official workflow provenance is invalid. Capture the pinned original again.');
    const graph = videoGraphNodes(document) as OfficialApiGraph;
    const source = OFFICIAL_VIDEO_SOURCES[metadata.workflowId];
    const kind = source.family === 'minimax_h3' ? 'MiniMaxH3Director' : 'LTXDirector';
    const { videoMode, prompt } = describeOfficialDirector(Object.values(graph).find(node => node.class_type === kind));
    return { workflowId: metadata.workflowId, name: source.name, videoFamily: source.family, videoMode, prompt: prompt || source.name };
  }
  async load(selection: OfficialVideoWorkflowSelection): Promise<any> {
    const normalized = normalizeOfficialVideoWorkflowSelection(selection);
    if (!normalized) throw new Error('Official workflow capture selection is invalid.');
    const document = await readOfficialCapture(this.captureRoot, normalized);
    const metadata = officialCaptureMetadata(document);
    assertOfficialReceipt(metadata?.workflowId === normalized.workflowId);
    if (metadata!.nativeExport) await verifyOfficialExports(this.nativeExportRoot, normalized, metadata!.nativeExport);
    // Verify the parsed values, preserving reformatting of the envelope.
    assertOfficialReceipt(true, officialGraphSha256(document.prompt) === metadata!.graphSha256);
    assertOfficialReceipt(true, true, officialGraphSha256(document.workflow) === metadata!.workflowSha256);
    const sourceUi = JSON.parse(await this.source(normalized.workflowId));
    if (officialUiTopology(document.workflow) !== officialUiTopology(sourceUi)) throw new Error('The saved upstream workflow wiring changed. Capture its original again.');
    await assertOfficialApiGraph(document.prompt, normalized.workflowId, document.workflow);
    return document;
  }
  async compile(document: any, selection: OfficialVideoWorkflowSelection, objectInfo: Record<string, any> | null) {
    const stored = await this.load(selection);
    // load() already verified the stored graph's exact JSON digest.
    assertOfficialReceipt(true, stored.umbra_official_workflow.graphSha256 === officialGraphSha256(document.prompt), true, true);
    const graph = await applyOfficialVideoBindings(stored.prompt, selection.bindings);
    await assertOfficialApiRuntime(graph, objectInfo);
    if (this.runtimePackages) await this.runtimePackages(graph, stored.umbra_official_workflow.workflowId);
    if (this.inputRoot) await assertOfficialStagedMedia(graph, this.inputRoot());
    return { promptGraph: graph, workflowPayload: structuredClone(stored.workflow), officialProvenance: { ...stored.umbra_official_workflow, captureId: selection.captureId, bindings: structuredClone(selection.bindings), submittedGraphSha256: officialGraphSha256(graph) } };
  }
}
