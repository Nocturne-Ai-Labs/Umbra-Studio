import { newRulesInstance } from '../launcher/EmbeddedRules';
import { basename, dirname } from 'node:path';
import { hasManagedRules } from './ManagedRulesMacro' with { type: 'macro' };

const repairExports = ['managedRepairState', 'managedRepairIdle', 'managedRepairPlan',
  'managedEvidence', 'managedSchedule', 'managerNode', 'managerAction',
  'managedInstaller', 'managedConstraint', 'managedPreflight', 'managedModelFile',
  'managedRevision', 'managedMetadata', 'managedRequirements', 'managedInspection',
  'managedCheckoutStep', 'managedCheckoutPins', 'managedRequirementPage', 'managedSpecialRequirements', 'managedLocalPath', 'releaseCompare',
  'managedReviewPage', 'managedObservationPlan', 'managedAssetIndex', 'managedAssetScan', 'managedRepairJournal',
  'managedCatalog', 'managedProcessList', 'managedShutdown', 'managedConsent'] as const;
type FollowupRules = {
  managedReviewPage(ptr: number, length: number, step: number, checks: number, header: number): number;
  managedObservationPlan(ptr: number, length: number, mode: number, slots: number): number;
  managedAssetIndex(index: number, size: number, text: number, length: number, count: number): number;
  managedAssetScan(index: number, size: number, text: number, length: number, count: number,
    registrations: number, ordinal: number): number;
  managedRepairJournal(event: number, action: number, consent: number, node: number, present: number, recorded: number): number;
};
type Rules = FollowupRules & Record<Exclude<typeof repairExports[number], keyof FollowupRules>, (...args: number[]) => number> & {
  memory: WebAssembly.Memory;
  blood_alloc(bytes: number, alignment: number): number;
  managedNodeState(stage: number, fact: number): number;
  managedPythonStatus(probed: number, a: number, b: number, c: number, d: number): number;
  managedModuleStatus(ptr: number, length: number, clean: number): number;
  managedBridge(phase: number, stale: number, refreshing: number, running: number, healthy: number,
    owned: number, pid: number, same: number): number;
  managedPipeline(seen: number, compatible: number, hold: number, valid: number, online: number, nodes: number, resources: number): number;
  managedTriton(minor: number, platform: number, metadata: number): number;
};

// Bun expands the macro during bundling. A detached Setup must not load an
// executable or a rules module from its workspace or the supplied UI root.
const verified = hasManagedRules();
let instance: Rules | undefined;
function rules(): Rules | undefined {
  if (!verified) {
    const root = dirname(import.meta.dir);
    if (basename(import.meta.path) === 'ManagedPolicy.ts' && basename(import.meta.dir) === 'updater'
        && !(basename(root).toLowerCase() === 'app' && basename(dirname(root)).toLowerCase() === 'resources')) return;
    throw new Error('The packaged managed rules are unavailable. Repair Studio before retrying.');
  }
  if (!instance) {
    const candidate = newRulesInstance<Rules>(verified);
    if (repairExports.some(name => typeof candidate[name] !== 'function')) {
      throw new Error('Missing managed repair rules. Rebuild the Blood runtime before retrying.');
    }
    instance = candidate;
  }
  return instance;
}

export { rules as inspectionRules };

export function repairRules(): Rules {
  const api = rules();
  if (!api) throw new Error('Managed repair rules are unavailable. Build or repair the Studio runtime before retrying.');
  return api;
}

// Before the first source build the CLI can inspect dependencies and
// select reviewed recipes. Managed repair still requires Blood.
export const enum NodeStage {
  Source = 0, Checkout, Head, Ancestry, Patch, Frontend, Classes,
  Missing = 10, GitFailure, Foreign, InvalidHead, OldCommit, MissingPatch, OldPatch, OldFrontend,
  MissingClass, Ready, FilesOnly,
}
const bootstrapSteps = [
  [NodeStage.Missing, NodeStage.Checkout], [NodeStage.GitFailure, NodeStage.Foreign, NodeStage.Head],
  [NodeStage.InvalidHead, NodeStage.Patch, NodeStage.Ancestry], [NodeStage.OldCommit, NodeStage.Patch],
  [NodeStage.MissingPatch, NodeStage.OldPatch, NodeStage.Frontend], [NodeStage.OldFrontend, NodeStage.Classes],
  [NodeStage.MissingClass, NodeStage.Ready, NodeStage.FilesOnly],
];
export function nextNodeStage(stage: NodeStage, fact: number): NodeStage {
  const api = rules();
  return api ? api.managedNodeState(stage, fact) : bootstrapSteps[stage][fact];
}

export function pythonInputs(node: boolean, source: boolean, interpreter: boolean, requirements: boolean) {
  const api = rules();
  if (api) return api.managedPythonStatus(0, +node, +source, +interpreter, +requirements);
  return node && !source ? 1 : !interpreter ? 2 : !requirements ? node ? 3 : 4 : 0;
}

export function pythonResult(result?: { verified?: boolean; issues?: unknown }) {
  const valid = Array.isArray(result?.issues) && result.issues.every(issue => typeof issue === 'string');
  const issues = valid ? result!.issues as string[] : [];
  const manual = issues.some(issue => /direct-source|Unverified requirement/.test(issue));
  const verified = result?.verified === true;
  const api = rules();
  const decision = api ? api.managedPythonStatus(1, +verified, +valid, +!!issues.length, +manual)
    : !valid ? 8 : verified && !issues.length ? 5 : manual ? 6 : 7;
  switch (decision) {
    case 5: return { verified: true, detail: 'Managed Setup recorded these requirements and installed distribution versions satisfy them. Imports, platform/GPU compatibility and runtime readiness remain separate checks.' };
    case 6: return { verified: false, detail: 'Python requirement sources need separate verification; repeating installation cannot establish their revision: ' + issues.join('; ') };
    case 7: return { verified: false, detail: 'Python requirements need managed Setup sync: ' + issues.join('; ') };
    default: return { verified: false, detail: 'Managed Python requirement versions could not be verified. Review Setup and explicitly retry; runtime imports remain unchecked.' };
  }
}

let markerBuffer: Uint8Array | undefined;
export function moduleResult(marker: string, clean: boolean) {
  const api = rules();
  if (!api) return clean ? marker === 'UMBRA_MODULE_PROBE|present' ? 1 : marker === 'UMBRA_MODULE_PROBE|missing' ? 2 : 0 : 0;
  if (marker.length > 32) return 0;
  if (!markerBuffer || markerBuffer.buffer !== api.memory.buffer) {
    const ptr = api.blood_alloc(32, 8);
    markerBuffer = new Uint8Array(api.memory.buffer, ptr, 32);
  }
  for (let i = 0; i < marker.length; i++) {
    const byte = marker.charCodeAt(i);
    if (byte > 127) return 0;
    markerBuffer[i] = byte;
  }
  return api.managedModuleStatus(markerBuffer.byteOffset, marker.length, +clean);
}

export function tritonRecipe(torch: string, platform: string, metadataPin: string) {
  const minor = Number(/^2\.([1-9]\d?)\./.exec(torch)?.[1] || 0);
  const metadata = /^triton==\d+\.\d+\.\d+$/.test(metadataPin);
  const api = rules();
  if (api) return api.managedTriton(minor, platform === 'linux' ? 1 : platform === 'win32' ? 2 : 0, +metadata);
  if (platform === 'linux' && metadata) return 9;
  const code = [1, 1, 2, 3, 4, 5, 6, 6, 7, 7, 8][minor - 4] || 0;
  return code === 1 && platform === 'win32' ? 10 : code;
}
