import { observeModelFiles } from './ManagedDependencyRules';
import { Evidence, evidence } from './ManagedRepairPolicy';
import { conditionalObservations, featureObservations, projectPackages, type PackageObservation } from './ManagedObservations';
import { moduleResult, nextNodeStage, NodeStage, pythonInputs, pythonResult } from './ManagedPolicy';
import { access, readFile } from 'node:fs/promises';
import { classEvidence, inspectPin, metadataSource, metadataVersion, patchPlan, specialRequirements,
  receiptValid, revision, Revision, Source, validMetadata } from './ManagedInspection';
import { managedProbe, collectManagedEvidence } from './ManagedProbe';
import { createHash } from 'node:crypto';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { planSetupDependencies, trustedSetupCore } from '../backend/native/SetupPlan';
import { inspectBundledPythonHelpers } from '../backend/PythonHelpers';
import { readModelSetupManifest } from '../setup/ModelSetupCatalog';
import { daSiWaCoreRequirements } from '../setup/DaSiWaRequirements';
import { reviewedDaSiWaForgePatchNames } from '../setup/DaSiWaForgeCompute';
import { inspectLocalRequirementsAsync } from '../setup/LocalRequirements';
import { inspectManagedNodeFrontend, managedChildPath, readManagedToolRequirements, type ManagedNodeRequirement, type ManagedRuntimePackage } from '../setup/ManagedToolRequirements';
import { BACKGROUND_COMPATIBILITY_VERSION, inspectBackgroundRemovalCompatibility } from '../setup/BackgroundRemovalCompatibility';
import { inspectMediaTools } from '../setup/MediaTools';
import { managedGitForTool } from '../setup/ComfyPythonRuntime';
import { gitMaintenanceFailure, sameGitCheckout } from '../setup/GitMaintenance';

export type ManagedNodeStatus = {
  name: string; minimumCommit: string; installedCommit: string;
  installedVersion: string; requiredVersion: string;
  status: 'ready' | 'missing' | 'outdated' | 'unknown'; reason?: string;
  requiredClasses: string[]; requiredFrontendClasses: string[];
  frontendAssets: string[]; runtimeVerified: boolean;
  filesVerified: boolean; runtimeReadiness: 'ready' | 'held' | 'unverified';
  pythonDependencies: ManagedPythonDependencyStatus;
};
export type ManagedPythonDependencyStatus = { verified: boolean; detail: string };
export type ManagedModuleProbeStatus = 'present' | 'missing' | 'unverified';
type PythonResult = { status: number | null; stdout?: string; error?: unknown };
export type ManagedPythonModuleProbeOptions = {
  fileExists?: (path: string) => boolean;
  runPython?: (python: string, args: string[], input?: string) => PythonResult | Promise<PythonResult>;
  runGit?: (root: string, args: string[]) => Promise<ManagedGitProbe>;
};
export type ManagedConditionalModuleStatus = ManagedRuntimePackage & {
  status: ManagedModuleProbeStatus; detail: string;
};
export type ManagedFeatureStatus = {
  id: string;
  label: string;
  optional: boolean;
  optIn?: boolean;
  modelSetupRequired?: boolean;
  active: boolean;
  minimumComfyVersion: string;
  minimumComfyCommit?: string;
  comfyCommitVerified?: boolean;
  minimumFrontendVersion: string;
  modelProfiles: string[];
  missingModels: string[];
  totalModels: number;
  customNodes: ManagedNodeStatus[];
  workflowIds: string[];
  requiredBuiltinClasses: string[];
  missingRuntimeClasses: string[];
  runtimePackages: (ManagedRuntimePackage & { status: 'missing' | 'unverified'; moduleStatus: ManagedModuleProbeStatus; detail: string })[];
};

function safeChild(root: string, path: string): string {
  const target = resolve(root, path);
  const rel = relative(root, target);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new Error('Unsafe managed dependency path.');
  return target;
}

async function filePresent(path: string) {
  try { await access(path); return true; } catch { return false; }
}

// Preserve source precedence without blocking on files from a custom checkout.
async function readVersion(root: string, node: boolean) {
  let source: Source = Source.None;
  let version = '';
  for (;;) {
    source = metadataSource(source, !!version, node);
    if (!source) return version;
    let value: unknown;
    try {
      switch (source) {
        case Source.CorePython:
        case Source.NodePython:
        case Source.CoreToml: {
          const file = source === Source.CoreToml ? 'pyproject.toml' : node ? '__init__.py' : 'comfyui_version.py';
          value = metadataVersion(await readFile(join(root, file), 'utf8'), source);
          break;
        }
        case Source.NodeToml: {
          const metadata = Bun.TOML.parse(await readFile(join(root, 'pyproject.toml'), 'utf8')) as {
            project?: { version?: unknown }; tool?: { poetry?: { version?: unknown } };
          };
          value = metadata.project?.version || metadata.tool?.poetry?.version;
          break;
        }
        case Source.NodeJson:
          value = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
          break;
      }
    } catch { /* Version metadata is informational. Try the next source. */ }
    if (typeof value === 'string' && validMetadata(node ? 'node' : 'core', value)) version = value;
  }
}

type ManagedGitProbe = { status: number | null; stdout: string; stderr?: string; error?: unknown };

type GitCache = Map<string, Promise<ManagedGitProbe>>;
function probeManagedGit(root: string, args: string[], probes?: GitCache, options?: ManagedPythonModuleProbeOptions) {
  const key = JSON.stringify([root, args]);
  const prior = probes?.get(key);
  if (prior) return prior;
  const probe = options?.runGit ? options.runGit(root, args) : managedProbe(managedGitForTool(root), ['-C', root, ...args]);
  probes?.set(key, probe);
  return probe;
}

function checkout(root: string, top: ManagedGitProbe) {
  const path = top.status === 0 && !top.error && typeof top.stdout === 'string' ? top.stdout.trim() : '';
  return revision(Revision.Top, top.status === 0 && !top.error, isAbsolute(path), !!path && sameGitCheckout(path, root));
}

function readHead(head: ManagedGitProbe, pin?: string) {
  const commit = head.status === 0 && !head.error && typeof head.stdout === 'string' ? head.stdout.trim() : '';
  const fact = revision(Revision.Head, head.status === 0 && !head.error, validMetadata('revision', commit), commit === pin);
  return { commit: fact ? commit : '', fact };
}

export async function inspectCoreRevision(root: string, probe: (args: string[]) => Promise<ManagedGitProbe>) {
  const top = await probe(['rev-parse', '--show-toplevel']);
  if (checkout(root, top) !== 2) return '';
  return readHead(await probe(['rev-parse', 'HEAD'])).commit;
}

const PYTHON_REQUIREMENTS_PROBE = String.raw`import importlib.metadata as m,json,re,sys
try:
 from packaging.requirements import Requirement
except ImportError:
 from pip._vendor.packaging.requirements import Requirement
issues=[]
for entry in json.loads(sys.stdin.read()):
 line=entry['text']
 try:
  requirement=Requirement(line)
  if requirement.marker and not requirement.marker.evaluate(): continue
  if requirement.url:
   issues.append(requirement.name+': direct-source revision needs separate verification')
   continue
  try: distribution=m.distribution(requirement.name)
  except m.PackageNotFoundError:
   if entry['constraint']: continue
   raise
  if not requirement.specifier.contains(distribution.version, prereleases=True): issues.append(requirement.name+': installed '+distribution.version+' does not satisfy '+str(requirement.specifier))
 except m.PackageNotFoundError:
  issues.append(requirement.name+': missing from the managed environment')
 except Exception:
  issues.append('Unverified requirement: '+line[:160])
print(json.dumps({'verified':not issues,'issues':issues[:16]}))`;

async function inspectPythonDependencies(comfyRoot: string, dependencyRoot: string, nodeName?: string, options: ManagedPythonModuleProbeOptions = {}): Promise<ManagedPythonDependencyStatus> {
  const python = join(comfyRoot, 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const requirementsPath = join(dependencyRoot, 'requirements.txt');
  const source = !nodeName || await filePresent(join(dependencyRoot, '__init__.py'));
  const interpreter = source && await filePresent(python);
  switch (pythonInputs(!!nodeName, source, interpreter, interpreter && await filePresent(requirementsPath))) {
    case 0: break;
    case 1: return { verified: false, detail: 'The node source is unavailable; its Python requirements remain unverified.' };
    case 2: return { verified: false, detail: 'The managed tool-local Python environment needs Setup.' };
    case 3: return { verified: true, detail: 'No node requirements.txt is declared.' };
    case 4: return { verified: false, detail: 'ComfyUI requirements.txt is unavailable.' };
    default: throw new Error('Unrecognized managed Python policy.');
  }
  try {
    const receipt = evidence(Evidence.Receipt, +!!nodeName, nodeName === 'ComfyUI-DaSiWa-Nodes');
    const marker = (await readFile(join(dependencyRoot, nodeName ? '.umbra-requirements-installed' : '.requirements_installed'), 'utf8')).trim();
    const snapshot = receipt === 2 ? null : await inspectLocalRequirementsAsync(requirementsPath);
    const inputText = snapshot ? receipt === 1 ? snapshot.fingerprint : snapshot.content
      : daSiWaCoreRequirements(await readFile(requirementsPath, 'utf8'));
    const receiptMatches = receiptValid(receipt, marker, inputText);
    if (receiptMatches) {
      const declarations = snapshot?.declarations ?? specialRequirements(inputText);
      const args = ['-I', '-c', PYTHON_REQUIREMENTS_PROBE];
      const input = JSON.stringify(declarations);
      const probe = await (options.runPython || managedProbe)(python, args, input);
      if (probe.status === 0 && !probe.error) {
        const result = JSON.parse(String(probe.stdout || '')) as { verified?: boolean; issues?: unknown };
        return pythonResult({ verified: result.verified, issues: result.issues });
      }
      return pythonResult();
    }
  } catch (error) { return { verified: false, detail: `Python requirement verification is held: ${error instanceof Error ? error.message : String(error)}` }; }
  return { verified: false, detail: 'Python requirement installation is unverified or stale. Repair using the existing managed Setup installer.' };
}

export async function inspectManagedPythonModule(selectedToolRoot: string, module: string, options: ManagedPythonModuleProbeOptions = {}): Promise<{ status: ManagedModuleProbeStatus; detail: string }> {
  if (!evidence(Evidence.Module, +isAbsolute(selectedToolRoot), /^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(module))) {
    return { status: 'unverified', detail: 'Module availability could not be verified: an explicit absolute tool root and declared module are required. The active branch is held.' };
  }
  const python = join(selectedToolRoot, 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  let available = false;
  try { available = options.fileExists ? options.fileExists(python) : await filePresent(python); } catch { /* An unreadable interpreter remains unverified. */ }
  if (!available) {
    return { status: 'unverified', detail: `Module ${module} could not be verified because the selected tool-local Python environment is unavailable. The active branch is held.` };
  }
  const script = 'import importlib.util,sys\ntry:\n print("UMBRA_MODULE_PROBE|present" if importlib.util.find_spec(sys.argv[1]) is not None else "UMBRA_MODULE_PROBE|missing")\nexcept Exception:\n print("UMBRA_MODULE_PROBE|unverified")';
  try {
    const probe = await (options.runPython || managedProbe)(python, ['-I', '-c', script, module]);
    const clean = probe.status === 0 && !probe.error;
    const status = moduleResult(clean ? String(probe.stdout || '').trim() : '', clean);
    if (status === 1) {
      return { status: 'present', detail: `Module ${module} is present in the selected tool-local environment. Torch/platform compatibility, native GPU execution and quality remain unqualified.` };
    }
    if (status === 2) {
      return { status: 'missing', detail: `Module ${module} is missing from the selected tool-local environment. The active branch is held until its compatible dependency is installed.` };
    }
  } catch { /* A failed interpreter/probe is unknown evidence, not proof of a missing module. */ }
  return { status: 'unverified', detail: `Module ${module} availability could not be verified in the selected tool-local environment. The active branch is held; review the Python environment and retry readiness.` };
}

export async function inspectActiveManagedWorkflowRuntimePackages(sourceRoot: string, selectedToolRoot: string, workflowId: string, apiClasses: ReadonlySet<string>, options: ManagedPythonModuleProbeOptions = {}): Promise<ManagedConditionalModuleStatus[]> {
  const requirements = readManagedToolRequirements(sourceRoot);
  if (!requirements.length) throw new Error('Managed workflow dependency declarations are unavailable. Native readiness is held until the Umbra installation is repaired.');
  const { modules, selected } = conditionalObservations(requirements, workflowId, apiClasses);
  const observed = await collectManagedEvidence(modules,
    name => inspectManagedPythonModule(selectedToolRoot, name, options));
  return selected.map(({ entry, slot }) => ({ ...entry, ...observed[slot] }));
}

type NodeInput = { installedVersion: string; pythonDependencies: ManagedPythonDependencyStatus };
type NodeInputs = Map<string, Promise<NodeInput>>;

export async function inspectManagedNode(sourceRoot: string, comfyRoot: string, requirement: ManagedNodeRequirement, registeredClasses?: ReadonlySet<string>, options: ManagedPythonModuleProbeOptions = {}, gitProbes?: GitCache, inputs?: NodeInputs): Promise<ManagedNodeStatus> {
  const nodePath = managedChildPath(join(comfyRoot, 'custom_nodes'), requirement.name);
  let input = inputs?.get(nodePath);
  if (!input) {
    input = (async () => ({
      installedVersion: await readVersion(nodePath, true),
      pythonDependencies: await inspectPythonDependencies(comfyRoot, nodePath, requirement.name, options),
    }))();
    inputs?.set(nodePath, input);
  }
  const { installedVersion, pythonDependencies } = await input;
  const base = {
    name: requirement.name, minimumCommit: requirement.minimumCommit,
    installedVersion, requiredVersion: (requirement as ManagedNodeRequirement & { version?: string }).version || '',
    requiredClasses: requirement.requiredClasses || [], requiredFrontendClasses: requirement.requiredFrontendClasses || [],
    frontendAssets: requirement.frontendAssets?.map((asset) => asset.path) || [], runtimeVerified: registeredClasses !== undefined,
    filesVerified: false, runtimeReadiness: 'unverified' as ManagedNodeStatus['runtimeReadiness'],
    pythonDependencies: { ...pythonDependencies },
  };
  let stage = nextNodeStage(NodeStage.Source, +await filePresent(join(nodePath, '__init__.py')));
  let installedCommit = '', gitError = '';
  let frontendProblems: string[] = [], missingClasses: string[] = [];
  const held = (status: 'missing' | 'unknown' | 'outdated', reason?: string): ManagedNodeStatus =>
    ({ ...base, installedCommit, status, ...(reason === undefined ? {} : { reason }) });
  // Blood chooses the next observation. A missing or foreign checkout
  // terminates before any ancestry, patch, asset or class probe.
  for (;;) {
    switch (stage) {
      case NodeStage.Checkout: {
        const top = await probeManagedGit(nodePath, ['rev-parse', '--show-toplevel'], gitProbes, options);
        gitError = top.stderr || '';
        stage = nextNodeStage(stage, checkout(nodePath, top));
        break;
      }
      case NodeStage.Head: {
        const head = await probeManagedGit(nodePath, ['rev-parse', 'HEAD'], gitProbes, options);
        const observed = readHead(head, requirement.minimumCommit);
        installedCommit = observed.commit;
        stage = nextNodeStage(stage, observed.fact);
        break;
      }
      case NodeStage.Ancestry: {
        const verified = await inspectPin(installedCommit, requirement.minimumCommit,
          args => probeManagedGit(nodePath, args, gitProbes, options));
        stage = nextNodeStage(stage, +verified);
        break;
      }
      case NodeStage.Patch: {
        const folder = join(sourceRoot, 'setup');
        const required = requirement.requiredPatch;
        const action = patchPlan(!!required, !!required && await filePresent(safeChild(folder, required)),
          requirement.name === 'ComfyUI-DaSiWa-Nodes');
        let patch = action === 0 ? 2 : action === 1 ? 0 : 1;
        if (required && (action === 2 || action === 3)) {
          const names = action === 2 ? reviewedDaSiWaForgePatchNames(required) : [required];
          for (const name of names) {
            const path = safeChild(folder, name);
            if (!await filePresent(path)) continue;
            const result = await probeManagedGit(nodePath, ['apply', '--reverse', '--check', path], gitProbes, options);
            if (result.status === 0 && !result.error) {
              patch = 2;
              break;
            }
          }
        }
        stage = nextNodeStage(stage, patch);
        break;
      }
      case NodeStage.Frontend:
        frontendProblems = await inspectManagedNodeFrontend(nodePath, requirement);
        stage = nextNodeStage(stage, +!frontendProblems.length);
        break;
      case NodeStage.Classes:
        if (registeredClasses) missingClasses = base.requiredClasses.filter(name => !registeredClasses.has(name));
        stage = nextNodeStage(stage, classEvidence(!!registeredClasses, !!missingClasses.length));
        break;
      case NodeStage.Missing: return held('missing', 'Install the declared node suite in Setup.');
      case NodeStage.GitFailure: return held('unknown', gitMaintenanceFailure(requirement.name, gitError));
      case NodeStage.Foreign: return held('unknown', 'The suite is not an independent Git checkout; local files were preserved.');
      case NodeStage.InvalidHead: return held('unknown');
      case NodeStage.OldCommit: return held('outdated', 'Install the reviewed node suite version in Setup.');
      case NodeStage.MissingPatch: return held('unknown', 'Bundled compatibility patch is missing; repair the Umbra Studio installation.');
      case NodeStage.OldPatch: return held('outdated', 'Umbra compatibility patch needs to be installed or refreshed.');
      case NodeStage.OldFrontend: return held('outdated', 'Frontend repair required: ' + frontendProblems.join(' '));
      case NodeStage.MissingClass:
        return { ...base, filesVerified: true, runtimeReadiness: 'held', installedCommit, status: 'unknown',
          reason: `ComfyUI has not registered: ${missingClasses.join(', ')}. Review its node import log and Python dependencies, then restart the managed ComfyUI instance.` };
      case NodeStage.Ready:
      case NodeStage.FilesOnly:
        return { ...base, filesVerified: true, runtimeReadiness: stage === NodeStage.Ready ? 'ready' : 'unverified', installedCommit, status: 'ready' };
      default: throw new Error('Unrecognized managed node inspection stage.');
    }
  }
}

function requirementsHash(requirements: ReturnType<typeof readManagedToolRequirements>) {
  return createHash('sha256').update(JSON.stringify(requirements)).digest('hex');
}

export function assertManagedRequirementsCurrent(sourceRoot: string, expected: string) {
  if (requirementsHash(readManagedToolRequirements(sourceRoot)) !== expected) {
    throw new Error('Managed requirements changed. Review and approve the new repair plan.');
  }
}

// Mutation checks deliberately omit media and helper probes. Those independent
// tools cannot change a node plan and may take seconds to verify on every run.
export async function inspectManagedRequirements(sourceRoot: string, runtimeRoot: string, registeredClasses?: ReadonlySet<string>,
  options: ManagedPythonModuleProbeOptions & { background?: (root: string) =>
    Awaited<ReturnType<typeof inspectBackgroundRemovalCompatibility>> | ReturnType<typeof inspectBackgroundRemovalCompatibility> } = {}) {
  const comfyRoot = join(runtimeRoot, 'Tools', 'ComfyUI');
  const modelsRoot = join(comfyRoot, 'models');
  const installedVersion = await readVersion(comfyRoot, false);
  const requirements = readManagedToolRequirements(sourceRoot);
  const python = join(comfyRoot, 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  // Cache the promise before awaiting so duplicate declarations on separate
  // workers share one observation. No evidence survives this inspection.
  const gitProbes: GitCache = new Map();
  const pythonProbes = new Map<string, Promise<PythonResult>>();
  const runPython = (executable: string, args: string[], input?: string) => {
    const key = JSON.stringify([executable, args, input]);
    if (!pythonProbes.has(key)) pythonProbes.set(key, Promise.resolve((options.runPython || managedProbe)(executable, args, input)));
    return pythonProbes.get(key)!;
  };
  const probeOptions = { ...options, runPython };
  const frontendProbe = requirements.some(feature => feature.minimumFrontendVersion) && await filePresent(python)
    ? await runPython(python, ['-I', '-c', 'import importlib.metadata; print(importlib.metadata.version("comfyui-frontend-package"))']) : null;
  const frontendVersion = frontendProbe?.status === 0 && !frontendProbe.error ? frontendProbe.stdout?.trim() || '' : '';
  const packageProbes = new Map<string, ReturnType<typeof inspectManagedPythonModule>>();
  const { models } = requirements.length ? readModelSetupManifest(sourceRoot, 'requirements') : { models: [] };
  const nodeProbes = new Map<string, Promise<ManagedNodeStatus>>();
  // Differing pins/classes share the same source snapshot, but never
  // share an ancestry verdict or carry evidence into another inspection.
  const inputs: NodeInputs = new Map();
  const coreProbe = (args: string[]) => probeManagedGit(comfyRoot, args, gitProbes, options);
  const installedCommit = await filePresent(comfyRoot) ? await inspectCoreRevision(comfyRoot, coreProbe) : '';
  const observations = featureObservations(requirements, installedCommit);
  const features = await collectManagedEvidence(observations, async ({ feature, checks, tasks }): Promise<ManagedFeatureStatus> => {
    const customNodes: ManagedNodeStatus[] = [];
    const packages: PackageObservation[] = [];
    for (const [index, task] of tasks.entries()) {
      if (task === 1) {
        const node = feature.customNodes[index];
        // Share identical declarations only within this inspection, never
        // across a repair boundary. Each output keeps its own status object.
        const key = JSON.stringify(node);
        const prior = nodeProbes.get(key);
        if (prior) customNodes.push(structuredClone(await prior));
        else {
          const probe = inspectManagedNode(sourceRoot, comfyRoot, node, registeredClasses, probeOptions, gitProbes, inputs);
          nodeProbes.set(key, probe);
          customNodes.push(await probe);
        }
        continue;
      }
      if (task !== 2) throw new Error('Invalid managed dependency probe schedule.');
      const entry = feature.runtimePackages![index - feature.customNodes.length];
      if (!packageProbes.has(entry.module)) packageProbes.set(entry.module, inspectManagedPythonModule(comfyRoot, entry.module, probeOptions));
      packages.push({ entry, probe: await packageProbes.get(entry.module)! });
    }
    const runtimePackages = projectPackages(packages);
    return {
      id: feature.id,
      label: feature.label,
      optional: feature.optional === true,
      optIn: feature.optIn === true,
      modelSetupRequired: feature.modelSetupRequired,
      active: !!(checks & 1) || (!!(checks & 2) && await filePresent(safeChild(modelsRoot, feature.activationFile!))),
      minimumComfyVersion: feature.minimumComfyVersion,
      minimumComfyCommit: feature.minimumComfyCommit,
      comfyCommitVerified: !!(checks & 4) || (!!(checks & 8)
        && await inspectPin(installedCommit, feature.minimumComfyCommit, coreProbe)),
      minimumFrontendVersion: feature.minimumFrontendVersion || '',
      modelProfiles: feature.modelProfiles,
      missingModels: [], totalModels: 0, customNodes, runtimePackages,
      workflowIds: feature.workflowIds || [],
      requiredBuiltinClasses: feature.requiredBuiltinClasses || [],
      missingRuntimeClasses: registeredClasses ? (feature.requiredBuiltinClasses || []).filter((name) => !registeredClasses.has(name)) : [],
    };
  });
  const core = {
    installed: Boolean(installedVersion), version: installedVersion, frontendVersion,
    installedCommit,
    filesVerified: Boolean(installedVersion) && await filePresent(join(comfyRoot, 'main.py')),
    pythonDependencies: await inspectPythonDependencies(comfyRoot, comfyRoot, undefined, probeOptions),
    runtimeReadiness: 'unverified' as const,
  };
  // Preserve the trust check before the compatibility probe. The planner rechecks at launch.
  trustedSetupCore(runtimeRoot);
  const backgroundCompatibility = await (options.background || inspectBackgroundRemovalCompatibility)(runtimeRoot);
  const { files, suites, groups, repairOrder, ...minimums } = await planSetupDependencies(
    runtimeRoot, features, models, core, backgroundCompatibility, BACKGROUND_COMPATIBILITY_VERSION);
  const declarations = models.flatMap(model => model.installPolicy === 'automatic' ? model.files : []);
  const missing = await observeModelFiles(files, declarations, name => safeChild(modelsRoot, name));
  for (const [i, feature] of features.entries()) {
    feature.totalModels = files[i].length;
    feature.missingModels = missing[i];
  }
  const hash = requirementsHash(requirements);
  assertManagedRequirementsCurrent(sourceRoot, hash);
  return {
    requirementsHash: hash,
    comfyui: { ...core, ...minimums },
    features, repairEvidence: { suites, groups, repairOrder },
    backgroundCompatibility,
  };
}

export async function inspectManagedDependencies(sourceRoot: string, runtimeRoot: string, registeredClasses?: ReadonlySet<string>) {
  return {
    ...await inspectManagedRequirements(sourceRoot, runtimeRoot, registeredClasses),
    mediaTools: inspectMediaTools(runtimeRoot),
    pythonHelpers: await inspectBundledPythonHelpers(runtimeRoot),
  };
}
