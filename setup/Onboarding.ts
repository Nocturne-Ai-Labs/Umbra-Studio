import { classifyModel, Evidence, hasOnboardingRules, ModelView, onboardingRules, setupEvidence, SetupField, validateSetup } from './OnboardingPolicy';
import { checkpointAvailable, checkpointFiles, validCheckpoint } from '../backend/native/Checkpoint';
import { inspectFizgig } from './Fizgig';
import { TRAINER_DESCRIPTIONS } from '../shared/fizgig';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync, realpathSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { modelSetupCatalog, modelSetupSelection, readModelSetupManifest, type ModelSetupPack } from './ModelSetupCatalog';
import { inspectManagedDependencies } from '../updater/ManagedDependencyStatus';
import { compareUmbraVersions } from '../shared/appUpdate';
import { readManagedToolRequirements, requiredForModelSetup } from './ManagedToolRequirements';
import { ordinaryNodeRequirementsRecorded } from './OrdinaryNodeRequirements';
import { aiToolkitRequirementsVerified, aiToolkitRequirementsFingerprint } from './AIToolkitPython';
import { inspectComfyPython, inspectAIToolkitPython } from './ComfyPythonRuntime';
import { comfyPythonUpgradePending, toolPythonUpgradePending } from '../shared/toolMaintenanceLock';

export { checkpointFiles, validCheckpoint, verifyOnboardingCheckpoint } from '../backend/native/Checkpoint';

export type OnboardingState = {
  schemaVersion: 1; languageSaved: boolean; training: 'undecided' | 'skip' | 'install'; trainers?: ('aitoolkit' | 'fizgig')[];
  profiles: string[]; supportProfiles: string[]; checkpoint: string; stage: number;
  nodesFingerprint?: string; verificationFingerprint?: string; verifiedAt?: string;
  checkpointVerification?: { path: string; sha256: string; identity: ReturnType<typeof identity> };
};
const generationProfiles = new Set(['moss-image', 'moss-image-base', 'flux-3', 'iris-3b', 'iris-3b-turbo', 'anima', 'anima-2.9b', 'anima-3.8b', 'flux-1', 'flux-2', 'qwen-image', 'qwen-image-edit-2511', 'qwen-image-2.1', 'krea-2', 'wulver-turbo', 'wulver-non-turbo', 'wulver-turbo-bf16', 'ernie-image', 'z-image', 'chroma-1', 'ideogram-4', 'omni-ovis', 'hidream-o1', 'classic-sd', 'minimax-h3', 'ltx-2.3', 'ltx-2.5']);
// Resolve every existing ancestor before any read/write; junctions cannot redirect Setup
// to a different Umbra installation. Missing descendants remain local to this root.
function assertLocalPath(root: string, target: string) {
  const canonicalRoot = realpathSync(root);
  if (!contained(resolve(root), resolve(target))) throw new Error('Setup paths must remain inside this Umbra installation.');
  let ancestor = resolve(target);
  while (!existsSync(ancestor)) { const parent = resolve(ancestor, '..'); if (parent === ancestor) break; ancestor = parent; }
  const canonical = realpathSync(ancestor);
  if (canonical !== canonicalRoot && !contained(canonicalRoot, canonical)) throw new Error('Setup paths must remain inside this Umbra installation.');
}
export function assertOnboardingPaths(root: string) {
  const canonicalRoot = realpathSync(root);
  for (const path of ['User', 'User/Config', 'User/Config/settings.json', 'User/Config/onboarding.json', 'Tools', 'Tools/ComfyUI', 'Tools/ComfyUI/models', 'Tools/ComfyUI/custom_nodes', 'Tools/AI-Toolkit', 'Tools/Fizgig']) {
    const target = resolve(root, path);
    if (existsSync(target) && !contained(canonicalRoot, realpathSync(target))) throw new Error('Setup paths must remain inside this Umbra installation.');
  }
}
const statePath = (root: string) => join(root, 'User', 'Config', 'setup-onboarding.json');
// Reject non-integers and values that could wrap at the WASM boundary.
// Read and write use the same Blood stage policy after the first build.
function checkedStage(stage: unknown, bootstrapRead = false): number {
  if (bootstrapRead && !hasOnboardingRules()) {
    if (typeof stage === 'number' && Number.isInteger(stage) && stage >= 0 && stage <= 6) return stage;
    throw new Error('Unknown setup stage.');
  }
  const valid = typeof stage === 'number' && Number.isInteger(stage) && stage >= 0 && stage <= 0xffffffff;
  validateSetup(SetupField.Stage, valid, valid ? stage : 0);
  return stage as number;
}
export function readOnboarding(root: string): OnboardingState {
  const initial: OnboardingState = { schemaVersion: 1, languageSaved: false, training: 'undecided', profiles: [], supportProfiles: ['core'], checkpoint: '', stage: 0 };
  assertOnboardingPaths(root);
  try {
    const target = statePath(root);
    if (existsSync(target) && !contained(realpathSync(root), realpathSync(target))) return initial;
    const saved = JSON.parse(readFileSync(target, 'utf8'));
    if (saved.schemaVersion !== 1) return initial;
    if (typeof saved.languageSaved !== 'boolean' || !['undecided', 'skip', 'install'].includes(saved.training)
      || !Array.isArray(saved.profiles) || !saved.profiles.every((p: unknown) => typeof p === 'string')
      || !Array.isArray(saved.supportProfiles) || !saved.supportProfiles.every((p: unknown) => typeof p === 'string')
      || typeof saved.checkpoint !== 'string') return initial;
    const state: OnboardingState = { ...initial, languageSaved: saved.languageSaved, training: saved.training,
      trainers: Array.isArray(saved.trainers) ? saved.trainers.filter((id: string) => ['aitoolkit', 'fizgig'].includes(id)) : ['aitoolkit'], profiles: saved.profiles, supportProfiles: saved.supportProfiles, checkpoint: saved.checkpoint, stage: checkedStage(saved.stage, true) };
    if (state.checkpoint && (!/^(checkpoints|diffusion_models)\//.test(state.checkpoint) || state.checkpoint.split(/[\\/]/).includes('..'))) state.checkpoint = '';
    for (const field of ['nodesFingerprint', 'verificationFingerprint', 'verifiedAt'] as const) if (typeof saved[field] === 'string') state[field] = saved[field];
    if (saved.checkpointVerification && typeof saved.checkpointVerification.path === 'string'
      && /^[a-f0-9]{64}$/i.test(saved.checkpointVerification.sha256) && saved.checkpointVerification.identity
      && ['size', 'mtime', 'ctime', 'ino'].every(key => Number.isFinite(saved.checkpointVerification.identity[key]))) state.checkpointVerification = saved.checkpointVerification;
    return state;
  } catch { return initial; }
}
export function writeOnboarding(root: string, state: OnboardingState) {
  assertOnboardingPaths(root);
  const target = statePath(root); mkdirSync(join(root, 'User', 'Config'), { recursive: true });
  if (existsSync(target) && !contained(realpathSync(root), realpathSync(target))) throw new Error('Setup state must remain inside this Umbra installation.');
  const temporary = `${target}.${process.pid}.tmp`;
  if (existsSync(temporary) && !contained(realpathSync(root), realpathSync(temporary))) throw new Error('Setup state must remain inside this Umbra installation.');
  writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`); renameSync(temporary, target);
}
export async function updateOnboarding(source: string, root: string, body: Record<string, unknown>, canSave?: () => boolean) {
  if (body.checkpoint !== undefined) {
    if (typeof body.checkpoint !== 'string' || (body.checkpoint && !await checkpointAvailable(root, body.checkpoint))) {
      throw new Error('Choose a checkpoint from this installation.');
    }
  }
  // A selection check yields to the listener. Merge against the latest state
  // and recheck installer ownership before committing any user preferences.
  validateSetup(SetupField.Save, !canSave || canSave());
  const state = readOnboarding(root);
  const { trainers, training, stage } = body;
  validateSetup(SetupField.Trainers, trainers === undefined || (Array.isArray(trainers) && trainers.every(id => id === 'aitoolkit' || id === 'fizgig')),
    0, training === undefined || training === 'skip' || training === 'install');
  if (Array.isArray(trainers)) state.trainers = [...new Set(trainers)];
  if (training !== undefined) state.training = training as OnboardingState['training'];
  for (const [field, pack, code] of [['profiles', 'requirements', SetupField.Profiles], ['supportProfiles', 'support', SetupField.Support]] as const) {
    const selection = body[field];
    if (selection === undefined) continue;
    const list = Array.isArray(selection) ? selection : [];
    // The saved choice may intentionally require no downloads.
    if (validateSetup(code, Array.isArray(selection), list.length, list.length === 0 || generationProfiles.has(list[0]))) {
      modelSetupSelection(source, pack, list);
    }
    state[field] = [...new Set(list)];
  }
  if (typeof body.checkpoint === 'string') state.checkpoint = body.checkpoint;
  if (stage !== undefined) state.stage = checkedStage(stage);
  writeOnboarding(root, state); return state;
}
function identity(path: string) {
  try { const s = statSync(path); return { size: s.size, mtime: s.mtimeMs, ctime: s.ctimeMs, ino: s.ino }; }
  catch { return null; }
}
function contained(root: string, target: string) {
  const rel = relative(root, target); return !!rel && !rel.startsWith('..') && !isAbsolute(rel);
}
function modelEvidence(source: string, root: string, pack: ModelSetupPack, selection: string[]) {
  if (!selection.length) return { complete: false, files: [], generation: [] as string[] };
  const profiles = modelSetupSelection(source, pack, selection);
  const files = readModelSetupManifest(source, pack).models.flatMap(model => {
    const status = classifyModel(ModelView.Evidence, model, profiles);
    return status ? model.files.map(file => ({ ...file, manual: status === 2 })) : [];
  });
  for (const file of files) assertLocalPath(root, join(root, 'Tools', 'ComfyUI', 'models', file.destination));
  assertLocalPath(root, join(root, 'Tools', 'ComfyUI', 'models', '.umbra', pack === 'support' ? 'support-models.json' : 'model-requirements.json'));
  let receipt: any = null;
  try { receipt = JSON.parse(readFileSync(join(root, 'Tools', 'ComfyUI', 'models', '.umbra', pack === 'support' ? 'support-models.json' : 'model-requirements.json'), 'utf8')); } catch { /* Not verified yet. */ }
  const installed = new Map<string, Set<string | undefined>>();
  if (Array.isArray(receipt?.installed)) for (const entry of receipt.installed) {
    if (typeof entry?.destination !== 'string') continue;
    const hashes = installed.get(entry.destination) ?? new Set<string | undefined>();
    hashes.add(entry.sha256);
    installed.set(entry.destination, hashes);
  }
  // Use one observation per file for both the decision and fingerprint.
  const observed = files.map(f => ({ destination: f.destination, hash: f.sha256, identity: identity(join(root, 'Tools', 'ComfyUI', 'models', f.destination)) }));
  const complete = files.every((file, i) => setupEvidence(Evidence.File, observed[i].identity?.size === file.bytes, file.manual,
    installed.get(file.destination)?.has(file.sha256)));
  return { complete, files: observed,
    generation: files.filter(f => /^(checkpoints|diffusion_models)\//.test(f.destination)).map(f => f.destination) };
}
export async function inspectOnboarding(source: string, root: string) {
  const state = readOnboarding(root);
  const knownProfiles = readModelSetupManifest(source, 'requirements').profiles;
  const knownSupport = readModelSetupManifest(source, 'support').profiles;
  const profiles = state.profiles.filter(profile => Object.hasOwn(knownProfiles, profile) && generationProfiles.has(profile)).slice(0, 1);
  const supportProfiles = state.supportProfiles.filter(profile => Object.hasOwn(knownSupport, profile));
  // A newer app may retire a profile; retain the usable choices and let Setup resume.
  if (JSON.stringify(profiles) !== JSON.stringify(state.profiles) || JSON.stringify(supportProfiles) !== JSON.stringify(state.supportProfiles)) {
    state.profiles = profiles; state.supportProfiles = supportProfiles; writeOnboarding(root, state);
  }
  for (const pack of ['support', 'requirements'] as const) for (const model of readModelSetupManifest(source, pack).models) {
    for (const file of model.files) assertLocalPath(root, join(root, 'Tools', 'ComfyUI', 'models', file.destination));
  }
  for (const feature of readManagedToolRequirements(source)) for (const node of feature.customNodes) assertLocalPath(root, join(root, 'Tools', 'ComfyUI', 'custom_nodes', node.name));
  const catalog = await modelSetupCatalog(source, root);
  const dependencies = await inspectManagedDependencies(source, root), core = dependencies.comfyui;
  const python = inspectComfyPython(join(root, 'Tools', 'ComfyUI'));
  const pythonPending = comfyPythonUpgradePending(root);
  const comfyComplete = !!setupEvidence(Evidence.Comfy, core.installed, pythonPending, python.healthy, python.upgradeAvailable,
    core.filesVerified, core.pythonDependencies.verified, dependencies.features.every(feature => !feature.minimumComfyCommit || feature.comfyCommitVerified),
    compareUmbraVersions(core.version, core.minimumRequired || '0.0.0') >= 0,
    compareUmbraVersions(core.frontendVersion || '0.0.0', core.minimumFrontendRequired || '0.0.0') >= 0);
  const relevant = dependencies.features.filter(feature => requiredForModelSetup(feature, state.profiles));
  const nodeStates = relevant.flatMap(feature => feature.customNodes);
  const baseNodes = ['Umbra-Nodes', 'ComfyUI-Impact-Pack', 'ComfyUI-Impact-Subpack'].map(name => {
    const folder = join(root, 'Tools', 'ComfyUI', 'custom_nodes', name);
    assertLocalPath(root, folder);
    const requirementsFile = join(folder, 'requirements.txt'), markerFile = join(folder, '.umbra-requirements-installed');
    for (const target of [join(folder, '__init__.py'), requirementsFile, markerFile]) assertLocalPath(root, target);
    let requirementsVerified = !existsSync(requirementsFile);
    try { if (!requirementsVerified) requirementsVerified = ordinaryNodeRequirementsRecorded(requirementsFile, readFileSync(markerFile, 'utf8').trim()); } catch { /* A missing/stale installer receipt holds this step. */ }
    return { name, init: identity(join(folder, '__init__.py')), requirements: identity(markerFile), requirementsVerified };
  });
  const nodesFingerprint = createHash('sha256').update(JSON.stringify({ core: core.installedCommit, baseNodes })).digest('hex');
  const nodesComplete = !!setupEvidence(Evidence.ThreeChecks, baseNodes.every(n => n.init && n.requirementsVerified),
    nodeStates.every(n => n.filesVerified && n.pythonDependencies.verified), state.nodesFingerprint === nodesFingerprint);
  const support = modelEvidence(source, root, 'support', state.supportProfiles);
  const generation = modelEvidence(source, root, 'requirements', state.profiles);
  // Automatic packs carry their own generation model; prerequisite-only packs require an explicit local checkpoint choice.
  const choice = setupEvidence(Evidence.Checkpoint, !!state.checkpoint, state.profiles.length);
  const checkpoint = choice === 1 ? state.checkpoint : choice === 2 ? generation.generation[0] || '' : '';
  const checkpoints = await checkpointFiles(root, checkpoint);
  const valid = !!checkpoint && await validCheckpoint(root, checkpoint);
  const checkpointIdentity = checkpoint && (valid ? identity(join(root, 'Tools', 'ComfyUI', 'models', checkpoint)) : null);
  const checkpointIntegrity = !!setupEvidence(Evidence.ThreeChecks, !!checkpointIdentity, state.checkpointVerification?.path === checkpoint,
    JSON.stringify(state.checkpointVerification?.identity) === JSON.stringify(checkpointIdentity));
  const generationComplete = !!setupEvidence(Evidence.Generation, state.profiles.length, generationProfiles.has(state.profiles[0]), generation.complete, valid);
  const trainingPython = inspectAIToolkitPython(join(root, 'Tools', 'AI-Toolkit'));
  const trainingAssets = ['ui/.next/BUILD_ID', 'ui/dist/cron/worker.js', 'ui/.umbra_ui_built'].every(path => existsSync(join(root, 'Tools', 'AI-Toolkit', path)));
  const trainingInstalled = existsSync(join(root, 'Tools', 'AI-Toolkit', 'run.py'));
  const trainingPending = toolPythonUpgradePending(root, 'aitoolkit');
  const aiToolkitComplete = !!setupEvidence(Evidence.Toolkit, trainingInstalled, trainingAssets, trainingPython.healthy, trainingPython.multipleEnvironments,
    trainingInstalled && trainingAssets && trainingPython.healthy && !trainingPython.multipleEnvironments && aiToolkitRequirementsVerified(join(root, 'Tools', 'AI-Toolkit')),
    trainingPython.upgradeAvailable, trainingPending);
  const fizgig = inspectFizgig(root);
  const trainers = state.trainers ?? ['aitoolkit'];
  const trainingComplete = !!setupEvidence(Evidence.Training, ['undecided', 'skip', 'install'].indexOf(state.training),
    trainers.includes('aitoolkit'), trainers.includes('fizgig'), aiToolkitComplete, fizgig.ready);
  const media = dependencies.mediaTools;
  const fingerprint = createHash('sha256').update(JSON.stringify({ media: media.tools.map(tool => ({ tool: tool.tool, source: tool.source, ready: tool.ready, version: tool.version })), state: { languageSaved: state.languageSaved, training: state.training, trainers, fizgigReady: fizgig.ready, profiles: state.profiles, supportProfiles: state.supportProfiles, checkpoint },
    trainingPython: [trainingPython.version, trainingPython.healthy, trainingAssets, identity(join(root, 'Tools', 'AI-Toolkit', 'ui/.next/BUILD_ID')),  trainingPending, aiToolkitRequirementsFingerprint(join(root, 'Tools', 'AI-Toolkit')), identity(join(root, 'Tools', 'AI-Toolkit', trainingPython.environment, 'pyvenv.cfg'))], core: [core.installedCommit, core.version, core.frontendVersion, core.pythonDependencies.verified, python.version, identity(join(root, 'Tools', 'ComfyUI', python.environment, 'pyvenv.cfg'))], nodesFingerprint, support, generation, checkpointIdentity, checkpointVerification: state.checkpointVerification })).digest('hex');
  const stagesMask = onboardingRules().setupStage(+state.languageSaved, +comfyComplete, +trainingComplete, +nodesComplete,
    +support.complete, +generationComplete, +media.ready, +checkpointIntegrity, +(state.verificationFingerprint === fingerprint), state.profiles.length, +!!checkpoint);
  const ready = !!(stagesMask & 64);
  const details = ['Save your preferred language.', 'Install and verify managed ComfyUI and its Python environment.', 'Install AI Toolkit, Fizgig, or both for training, or skip this step.', 'Install and verify custom nodes.', 'Install or verify selected support models.', 'Select a model family and a compatible generation checkpoint.', 'Verify the selected installation.'];
  const stages = ['language', 'comfyui', 'training', 'nodes', 'support', 'generation', 'ready'].map((id, index) => ({ id, complete: !!(stagesMask & (1 << index)), detail: details[index] }));
  const issues = stages.slice(0, 6).filter(stage => !stage.complete).map(stage => stage.detail);
  const issueCodes = stages.slice(0, 6).filter(stage => !stage.complete).map(stage => stage.id);
  if (stagesMask & 128) { issueCodes.push('checkpoint'); issues.push('Add a compatible generation checkpoint in Umbra Model Manager; prerequisites alone do not include one.'); }
  if (stagesMask & 256) { issueCodes.push('media'); issues.push('Install or repair FFmpeg and ffprobe.'); }
  return { success: true, state, trainers: { aitoolkit: { ready: aiToolkitComplete, description: TRAINER_DESCRIPTIONS.aitoolkit }, fizgig: { ...fizgig, description: TRAINER_DESCRIPTIONS.fizgig + (process.platform === 'linux' ? ' Install lsof and procps for local process checks.' : '') } }, stages, issueCodes, media, trainingPython: { ...trainingPython, installed: trainingInstalled, upgradeAvailable: trainingPython.upgradeAvailable || trainingPending }, python: { installed: core.installed, version: python.version, healthy: python.healthy, target: python.targetVersion, upgradeAvailable: python.upgradeAvailable || pythonPending }, selectedCheckpoint: checkpoint, checkpointIntegrity, catalog: { ...catalog, checkpoints, generationProfiles: [...generationProfiles] }, ready, issues, fingerprint, nodesFingerprint,
    qualification: 'Installation files and model integrity verified. Launch managed ComfyUI from Umbra; GPU execution and image quality have not been tested.' };
}
