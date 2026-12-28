import { Inspection, inspectionKind, validLanguage, initialTab, setupDocument, useBootstrap, assertSession, setupPort,
  recheckSetup, Boundary, detectToolOwner, assertToolOwner, verifyMaintenance, verifyDependency, pythonEvidenceTarget,
  Task, jobTerminal, repairDecision, preflightPhase, Launch, launchStep, setupCloser, modelSelection, modelCheck,
  needsModelHelper } from './SetupAppPolicy';
import { setupRoute, SetupRoute, setupConflict, setupSteps, Preparation, SetupStep, ScriptPolicy,
  assertScriptResult, scriptPolicy, scriptEvidence, admitSetup, cancelChannel, dependencyArgs, dependencyFailure, Evidence, maintenanceDecision, setupEvidence, classifyModel, InstallStep, ModelView, nextInstallStep, onboardingRules, setupBusy as installerBusy, SetupField, validateSetup } from './OnboardingPolicy';
import { inspectUmbraRuntimeHealth } from '../shared/umbraRuntimeHealth';
import { assertFizgigStopped } from './Fizgig';
import { SetupJobLogStore, redactSetupOutput, validSetupJobId, type SetupLogStatus } from './SetupJobLogs';
import { appendSetupTail } from './SetupLogPolicy';
import { createSetupInspector } from './SetupInspection';
import { launchVisibleWindowsUmbra } from '../shared/visibleUmbraLaunch';
import { cleanupLegacyUmbraUpdater } from '../shared/legacyUmbraUpdater';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { assertOnboardingPaths, inspectOnboarding, readOnboarding, updateOnboarding, verifyOnboardingCheckpoint, writeOnboarding } from './Onboarding';
import { pathToFileURL } from 'node:url';
import { invalidateManagedPythonSetupEvidence, managedMaintenanceAction, prepareManagedDependencyInstallPolicy } from '../updater/ManagedDependencyInstallPolicy';
import { resolveUmbraWindowsLauncher } from '../shared/portableLauncher';
import { MODEL_MANIFESTS, SHARED_VISION_PROFILES, sharedSupportCatalog, readModelSetupManifest, modelSetupCatalog, modelSetupSelection } from './ModelSetupCatalog';
import { assertManagedRequirementsCurrent, inspectManagedDependencies, inspectManagedRequirements } from '../updater/ManagedDependencyStatus';
import { inspectFrameForge, installFrameForge } from './FrameForge';
import { assertAIToolkitStopped, inspectToolMaintenance, toolMaintenanceArgs } from './ToolMaintenance';
import { claimToolMaintenance, readToolMaintenance, trackToolMaintenanceChild } from '../shared/toolMaintenanceLock';
import { createUmbraUpdateController } from '../updater/UmbraUpdateController';
import { createSetupSourceMonitor } from '../launcher/SetupAssets';
import { installerFailureMessage, parseInstallerFailure } from '../shared/installerFailure';
import { compareUmbraVersions } from '../shared/appUpdate';
import { installMediaTools, inspectMediaTools } from './MediaTools';
import { ensureUmbraRuntimeReady } from '../shared/umbraRuntimeLaunch';
import { shutdownUmbraForInstallation } from '../shared/umbraInstallationShutdown';
import { assertManagedDependencyRepairIdle, createManagedWorkflowRepairPlan, managedRepairStepArgs, managedRepairStatePath, managedWorkflowRepairPlans, preflightManagedWorkflowRepair, readManagedRepairState, runManagedWorkflowRepair, type ManagedRepairState } from '../updater/ManagedDependencyRepair';

const DEFAULT_SETUP_PORT = 8215;

type SetupJobKind = 'data-forge' | 'data-forge-pixai' | 'umbra-ui' | 'requirements' | 'support' | 'managed-tools' | 'media-tools' | 'python-helpers' | 'readiness';
export type SetupJobState = {
  id: string;
  kind: SetupJobKind;
  phase: 'running' | 'complete' | 'failed' | 'cancelled';
  step: string;
  lines: string[];
  startedAt: string;
  completedAt: string | null;
  error: string;
  log?: SetupLogStatus;
  cancellable?: boolean;
  maintenanceTool?: 'comfyui' | 'aitoolkit' | 'fizgig';
  cancelRequested?: boolean;
  cancelInProcess?: boolean;
  progress?: { stage?: string; file?: string; bytes?: number; totalBytes?: number; completedFiles?: number; totalFiles?: number };
};
const jobChildren = new Map<string, ReturnType<typeof spawn>>();
const jobLogStores = new WeakMap<SetupJobState, SetupJobLogStore>();
export function attachSetupJobLog(job: SetupJobState, store: SetupJobLogStore, secrets: string[] = []) { jobLogStores.set(job, store); store.start(job, secrets); }
export function finishSetupJobLog(job: SetupJobState) { jobLogStores.get(job)?.finish(job); }

function settleJob(job: SetupJobState, task: Task, success: boolean, error?: unknown, tool = '') {
  Object.assign(job, jobTerminal(task, success, job.cancelRequested, tool));
  job.completedAt = new Date().toISOString();
  if (!success) {
    job.error = error instanceof Error ? error.message : String(error);
    appendOutput(job, job.error);
  }
}

function readArg(name: string, fallback = ''): string {
  const args = Bun.argv.slice(2);
  const index = args.indexOf(name);
  if (index >= 0) return String(args[index + 1] || fallback);
  const inline = args.find((entry) => entry.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : fallback;
}

function hasArg(name: string): boolean {
  return Bun.argv.slice(2).includes(name);
}

function json(value: unknown, status = 200): Response {
  return Response.json(value, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function writeJsonAtomic(filePath: string, value: unknown) {
  mkdirSync(dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  renameSync(temporaryPath, filePath);
}

function readSettings(settingsPath: string): Record<string, unknown> {
  if (!existsSync(settingsPath)) return {};
  const parsed = JSON.parse(readFileSync(settingsPath, 'utf8').replace(/^\uFEFF/, '')) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('User/Config/settings.json does not contain a settings object.');
  }
  return parsed as Record<string, unknown>;
}

export function saveSetupLanguage(runtimeRoot: string, languageValue: unknown): string {
  assertOnboardingPaths(runtimeRoot);
  onboardingRules();
  const language = String(languageValue || '').trim();
  if (!validLanguage(language)) throw new Error('Choose a supported Umbra Studio language.');

  const configRoot = join(resolve(runtimeRoot), 'User', 'Config');
  const settingsPath = join(configRoot, 'settings.json');
  const settings = readSettings(settingsPath);
  const currentApp = settings.app;
  const app = currentApp && typeof currentApp === 'object' && !Array.isArray(currentApp)
    ? currentApp as Record<string, unknown>
    : {};

  writeJsonAtomic(settingsPath, {
    ...settings,
    app: {
      ...app,
      'ui.language': language,
    },
  });
  writeJsonAtomic(join(configRoot, 'onboarding.json'), {
    schemaVersion: 1,
    phase: 'complete',
    language,
    completedAt: new Date().toISOString(),
    migration: null,
  });
  writeOnboarding(runtimeRoot, { ...readOnboarding(runtimeRoot), languageSaved: true });
  return language;
}

function openBrowser(url: string) {
  const browser = process.platform === 'win32'
    ? spawn('cmd.exe', ['/d', '/c', 'start', '', url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    : spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
  // Headless Linux testing and hosts without a browser launcher must keep
  // Setup alive. The launch API also returns the verified destination URL.
  browser.once('error', () => console.warn('[UmbraSetup] Default browser launch is unavailable.'));
  browser.unref();
}

export function appendOutput(job: SetupJobState, value: string) {
  const safe = jobLogStores.get(job)?.append(job, value) ?? redactSetupOutput(value);
  appendSetupTail(job.lines, safe);
}

export async function runScript(runtimeRoot: string, scriptPath: string, args: string[], job: SetupJobState, hfToken = '', sourceRoot = '', installEnv: Record<string, string> = {}) {
  if (!existsSync(scriptPath)) throw new Error(`Required installer script is missing: ${scriptPath}`);
  const child = spawn(process.execPath, [scriptPath, ...args], {
    cwd: runtimeRoot,
    env: {
      ...process.env,
      ...installEnv,
      UMBRA_ROOT: runtimeRoot,
      ...(sourceRoot ? { UMBRA_SOURCE_ROOT: sourceRoot } : {}),
      ...(hfToken ? { HF_TOKEN: hfToken } : {}),
    },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  jobChildren.set(job.id, child);
  if (job.maintenanceTool && child.pid) {
    try { trackToolMaintenanceChild(runtimeRoot, job.maintenanceTool, child.pid); }
    catch (error) { child.kill(); child.on('error', () => {}); jobChildren.delete(job.id); throw error; }
  }
  jobLogStores.get(job)?.addSecrets(job, [hfToken]);
  const redact = (value: string) => redactSetupOutput(value, [hfToken]);
  child.stdin?.on('error', (error) => {
    appendOutput(job, redact(`Installer input pipe failed: ${error.message}`));
  });
  let lastFailureLine = '';
  const attachOutput = (stream: typeof child.stdout) => {
    let pending = '';
    const line = (value: string) => {
      value = jobLogStores.get(job)?.sanitize(job, value) ?? redact(value);
      if (parseInstallerFailure(value)) lastFailureLine = value;
      if (value.startsWith('UMBRA_MODEL_PROGRESS|')) {
        jobLogStores.get(job)?.append(job, value);
        try { job.progress = { ...job.progress, ...JSON.parse(value.slice('UMBRA_MODEL_PROGRESS|'.length)) }; } catch { /* Ignore incomplete worker messages. */ }
      } else appendOutput(job, redact(value));
    };
    stream?.setEncoding('utf8');
    stream?.on('data', (chunk) => {
      pending += String(chunk);
      const lines = pending.split(/[\r\n]/);
      pending = lines.pop() || '';
      lines.forEach(line);
    });
    stream?.on('end', () => { if (pending) line(pending); });
  };
  attachOutput(child.stdout);
  attachOutput(child.stderr);
  const code = await new Promise<number>((resolveExit, reject) => {
    child.once('error', reject);
    child.once('close', (value) => resolveExit(value ?? 1));
  }).finally(() => jobChildren.delete(job.id));
  assertScriptResult(!!job.cancelRequested, code, () => installerFailureMessage(lastFailureLine ? [lastFailureLine] : job.lines, code));
}

type ManagedStatus = Awaited<ReturnType<typeof inspectManagedRequirements>>;
type InspectManaged = () => Promise<ManagedStatus>;

function verifyManagedInstall(verified: ManagedStatus, kind: string, target: string, repair: boolean) {
  const requirements = kind === 'node' ? verified.features.flatMap(feature => feature.customNodes.filter(node => node.name === target)) : [];
  const failed = requirements.filter(node => !node.filesVerified || !node.pythonDependencies.verified);
  const core = verified.comfyui;
  let evidence = true;
  if (kind === 'package') evidence = verified.backgroundCompatibility.verified;
  if (kind === 'comfyui') {
    evidence = !!setupEvidence(Evidence.CoreBundle, core.installed,
      verified.features.every(feature => !feature.minimumComfyCommit || feature.comfyCommitVerified),
      (!repair && !core.minimumRequired) || compareUmbraVersions(core.version || '0.0.0', core.minimumRequired || '0.0.0') >= 0,
      (!repair && !core.minimumFrontendRequired) || compareUmbraVersions(core.frontendVersion || '0.0.0', core.minimumFrontendRequired || '0.0.0') >= 0);
  }
  switch (dependencyFailure(kind, requirements.length, failed.length, evidence)) {
    case 1: throw new Error(`Managed ${target} verification failed. ${failed.map(node => node.pythonDependencies.detail || node.reason || node.status).join(' ')}`);
    case 2: throw new Error(repair ? 'The core/frontend bundle still needs repair.' : `ComfyUI ${core.minimumRequired || 'installation'} is still required. Review the setup log.`);
    case 3: throw new Error(verified.backgroundCompatibility.detail);
  }
}

async function runManagedToolScript(runtimeRoot: string, sourceRoot: string, args: string[], job: SetupJobState,
  inspectManaged: InspectManaged, approval?: { featureId: string; id: string }) {
  // Old interpreter constraints cannot be applied to a fresh Python ABI. The migration
  // snapshots optional attention packages and rolls back if they cannot be restored.
  const selection = managedMaintenanceAction(args[0] || '');
  const mode = scriptPolicy(args[0], selection);
  if (mode === ScriptPolicy.Direct) {
    await runScript(runtimeRoot, join(sourceRoot, 'setup-tools.ts'), args, job, '', sourceRoot);
    return;
  }
  const before = mode === ScriptPolicy.Inspect ? await inspectManaged() : null;
  scriptEvidence(!!approval, !!(approval && before && createManagedWorkflowRepairPlan(before, approval.featureId).id === approval.id));
  const policy = await prepareManagedDependencyInstallPolicy(runtimeRoot, before?.features.flatMap((feature) => feature.runtimePackages) || [], selection);
  try {
    if (before) assertManagedRequirementsCurrent(sourceRoot, before.requirementsHash);
    const target = pythonEvidenceTarget(args);
    const pythonVerified = target === 'ComfyUI' ? before!.comfyui.pythonDependencies.verified
      : target ? before!.features.flatMap((feature) => feature.customNodes.filter((node) => node.name === target)).every((node) => node.pythonDependencies.verified) : true;
    if (scriptEvidence(false, true, !!target, pythonVerified) && target) invalidateManagedPythonSetupEvidence(runtimeRoot, target);
    await runScript(runtimeRoot, join(sourceRoot, 'setup-tools.ts'), args, job, '', sourceRoot,
      { PIP_CONSTRAINT: pathToFileURL(policy.path).href });
  } finally { policy.cleanup(); }
}

async function runModelInstall(
  runtimeRoot: string,
  sourceRoot: string,
  kind: SetupJobKind,
  job: SetupJobState,
  profiles: string[] = ['core'],
  check = false,
  hfToken = '',
) {
  const helper = needsModelHelper(kind) && existsSync(join(runtimeRoot, 'Runtime', 'PythonHelpers', 'venv',
    process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python'));
  let step = InstallStep.Done;
  for (;;) {
    step = nextInstallStep(kind, step, helper, profiles.length);
    switch (step) {
      case InstallStep.Done: return;
      case InstallStep.Helpers:
        job.step = 'Installing Python Helpers';
        await runScript(runtimeRoot, join(sourceRoot, 'setup-tools.ts'), ['python-helpers'], job, '', sourceRoot);
        if (!job.lines.some((line) => line === 'UMBRA_VERIFY_OK|setup-tools')) {
          throw new Error('Python Helpers verification did not complete. Review the setup log.');
        }
        break;
      case InstallStep.Tagger:
        job.step = 'Installing WD tagger models';
        await runScript(runtimeRoot, join(sourceRoot, 'scripts', 'download-waifu-models.mjs'), [], job);
        break;
      case InstallStep.Captions:
        job.step = 'Installing natural-language caption models';
        await runScript(runtimeRoot, join(sourceRoot, 'scripts', 'download-caption-models.mjs'), [], job);
        break;
      case InstallStep.PixaiDependencies:
        job.step = 'Installing PixAI Python dependencies';
        await runScript(runtimeRoot, join(sourceRoot, 'scripts', 'install-pixai-tagger-deps.mjs'), [], job);
        break;
      case InstallStep.PixaiTagger:
        job.step = 'Installing optional PixAI tagger';
        await runScript(runtimeRoot, join(sourceRoot, 'scripts', 'download-waifu-models.mjs'), ['--only', 'pixai-tagger-v1.0'], job);
        break;
      case InstallStep.Requirements:
      case InstallStep.Support: {
        const pack = step === InstallStep.Requirements ? 'requirements' : 'support';
        job.step = check ? 'Verifying selected models' : 'Installing selected models';
        await runScript(runtimeRoot, join(sourceRoot, 'scripts', 'download-umbra-ui-models.mjs'),
          ['--manifest', join(sourceRoot, 'defaults', 'UmbraUI', MODEL_MANIFESTS[pack]),
            '--profile', profiles.join(','), '--comfy-root', join(runtimeRoot, 'Tools', 'ComfyUI'),
            '--state-file', pack === 'requirements' ? 'model-requirements.json' : 'support-models.json',
            '--json-progress', '--cancel-stdin', ...(check ? ['--check'] : [])], job, hfToken);
        break;
      }
      default: throw new Error('Unknown model installation step.');
    }
  }
}

async function launchUmbra(runtimeRoot: string, port: number): Promise<void> {
  const windowsLauncher = process.platform === 'win32'
    ? resolveUmbraWindowsLauncher(runtimeRoot)
    : null;
  const launcher = process.platform === 'win32'
    ? windowsLauncher?.launcherPath || ''
    : join(runtimeRoot, 'start-umbra.sh');
  if (!launcher || !existsSync(launcher)) throw new Error('Umbra Studio launcher is missing.');
  if (windowsLauncher) {
    launchVisibleWindowsUmbra({ runtimeRoot, command: windowsLauncher.command, args: windowsLauncher.args, port });
    return;
  }
  const child = spawn(
    process.platform === 'win32' ? windowsLauncher!.command : launcher,
    process.platform === 'win32' ? windowsLauncher!.args : [],
    {
      cwd: runtimeRoot,
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      env: { ...process.env, UMBRA_ROOT: runtimeRoot, UMBRA_PORT: String(port) },
    },
  );
  await new Promise<void>((done, fail) => {
    child.once('error', fail);
    child.once('spawn', done);
  });
  child.unref();
}

async function main() {
  const runtimeRoot = resolve(readArg('--root', process.env.UMBRA_ROOT || process.cwd()));
  const sourceRoot = resolve(readArg('--source', join(runtimeRoot, 'resources', 'app')));
  const inspection = readArg('--inspect');
  if (inspection) {
    try {
      assertOnboardingPaths(runtimeRoot);
      let result: unknown;
      switch (inspectionKind(inspection)) {
        case Inspection.Onboarding: result = await inspectOnboarding(sourceRoot, runtimeRoot); break;
        case Inspection.Managed: result = await inspectManagedRequirements(sourceRoot, runtimeRoot); break;
        case Inspection.Fizgig: await assertFizgigStopped(runtimeRoot); result = true; break;
        case Inspection.Toolkit: await assertAIToolkitStopped(runtimeRoot); result = true; break;
        case Inspection.Tools: result = inspectToolMaintenance(runtimeRoot); break;
        case Inspection.Media: result = inspectMediaTools(runtimeRoot); break;
        case Inspection.Dependencies: {
          const status = await inspectManagedDependencies(sourceRoot, runtimeRoot);
          const { repairEvidence: _, ...visible } = status;
          result = { success: true, ...visible, frameforge: inspectFrameForge(runtimeRoot),
            maintenanceTools: inspectToolMaintenance(runtimeRoot), sharedSupport: sharedSupportCatalog(sourceRoot),
            repairPlans: managedWorkflowRepairPlans(status) };
          break;
        }
        default: throw new Error('Unknown Setup inspection.');
      }
      console.log(JSON.stringify({ success: true, result }));
    } catch (error) {
      console.log(JSON.stringify({ success: false, error: redactSetupOutput(error instanceof Error ? error.message : String(error)) }));
      process.exitCode = 1;
    }
    return;
  }
  const sessionPath = readArg('--session');
  const bootstrap = join(sourceRoot, 'launcher', 'UmbraUpdaterBootstrap.js');
  // Run outside replaceable application files so the shared app survives an update.
  if (useBootstrap(!!sessionPath, () => existsSync(bootstrap), () => existsSync(join(sourceRoot, 'setup', 'UmbraSetupApp.js')))) {
    const child = spawn(process.execPath, [bootstrap, '--tab', readArg('--tab', 'onboarding'), ...Bun.argv.slice(2)], { cwd: runtimeRoot, windowsHide: true, stdio: 'inherit' });
    const code = await new Promise<number>((done, fail) => { child.once('error', fail); child.once('close', code => done(code ?? 1)); });
    if (code) throw new Error(`Setup bootstrap exited with code ${code}.`);
    return;
  }
  const requestedPort = Number(readArg('--port', String(DEFAULT_SETUP_PORT)));
  const port = setupPort(requestedPort, DEFAULT_SETUP_PORT);
  const token = readArg('--token') || randomUUID();
  const session = sessionPath ? JSON.parse(readFileSync(sessionPath, 'utf8')) : null;
  if (sessionPath) assertSession(!!session && resolve(session.runtimeRoot) === runtimeRoot,
    !!session && resolve(session.sourceRoot) === sourceRoot, session?.token === token);
  const uiSourceRoot = resolve(readArg('--ui-source', sourceRoot));
  // Consult the same snapshot whose session ownership was just checked.
  const sourceFingerprint = sessionPath ? session.sourceFingerprint : '';
  const htmlPath = join(uiSourceRoot, 'setup', 'index.html');
  if (!existsSync(htmlPath)) throw new Error(`Setup page is missing: ${htmlPath}`);
  const updateBundlePath = join(uiSourceRoot, 'updater', 'update-panel.bundle.js');
  let updatePanelScript: string;
  if (existsSync(updateBundlePath)) updatePanelScript = readFileSync(updateBundlePath, 'utf8');
  else {
    const built = await Bun.build({ entrypoints: [join(uiSourceRoot, 'updater', 'update-panel.js')], target: 'browser', format: 'iife', minify: true });
    if (!built.success) throw new Error(`Update panel build failed: ${built.logs.join('\n')}`);
    updatePanelScript = await built.outputs[0].text();
  }
  const html = readFileSync(htmlPath, 'utf8')
    .replace('/* MODEL_SETUP_SCRIPT */', () => readFileSync(join(uiSourceRoot, 'setup', 'models.js'), 'utf8'))
    .replace('/* ONBOARDING_SCRIPT */', () => readFileSync(join(uiSourceRoot, 'setup', 'onboarding.js'), 'utf8'))
    .replace('<!-- UPDATE_PANEL -->', () => readFileSync(join(uiSourceRoot, 'updater', 'update-panel.html'), 'utf8'))
    .replace('/* UPDATE_STYLE */', () => readFileSync(join(uiSourceRoot, 'updater', 'update-panel.css'), 'utf8'))
    .replace('/* UPDATE_SCRIPT */', () => updatePanelScript);
  onboardingRules();
  const jobLogs = new SetupJobLogStore(runtimeRoot);
  let activeJob = jobLogs.latest() as SetupJobState | null;
  const startJob = (job: SetupJobState) => { closer.invalidate(); attachSetupJobLog(job, jobLogs, [token]); activeJob = job; };
  process.once('exit', () => jobLogs.close());
  let appLaunch: Promise<void> | null = null;
  let managedRepairState = readManagedRepairState(runtimeRoot);
  const persistManagedRepair = async (state: ManagedRepairState) => { managedRepairState = state; writeJsonAtomic(managedRepairStatePath(runtimeRoot), state); };
  const umbraOrigin = () => {
    const settings = readSettings(join(runtimeRoot, 'User', 'Config', 'settings.json'));
    const servers = settings.servers as { umbra?: { port?: number } } | undefined;
    const appPort = setupPort(Number(session?.appPort || process.env.UMBRA_PORT || servers?.umbra?.port || 8212));
    return `http://${session?.appHost === '::1' ? '[::1]' : '127.0.0.1'}:${appPort}`;
  };
  const assertDependencyIdle = () => assertManagedDependencyRepairIdle({ runtimeRoot, origin: umbraOrigin() });
  const inspector = createSetupInspector({ entrypoint: Bun.main, runtimeRoot, sourceRoot });
  let installationPreparing = false;
  const prepareForInstallation = async (job?: SetupJobState) => {
    if (installationPreparing) throw new Error('Another installation is preparing. Wait for it to finish.');
    closer.invalidate();
    installationPreparing = true;
    try {
      for (const step of setupSteps(Preparation.Installation)) {
        // Idle checks can yield before shutdown. Exclude only this job's
        // own preparation flag and live log from the ownership probe.
        const conflict = recheckSetup(SetupRoute.Tool, Boundary.Prepare, step === SetupStep.Shutdown && needsReopen(),
          () => installerBusy(false, activeJob?.phase === 'running' && activeJob !== job,
            !job && jobLogs.hasLiveJobs(), updateController?.isBusy() === true), !!job && activeJob !== job, !!appLaunch);
        if (conflict) throw new Error(conflict.error);
        switch (step) {
          case SetupStep.FizgigIdle: await inspector.fresh('fizgig-idle'); break;
          case SetupStep.Shutdown:
            await shutdownUmbraForInstallation({ runtimeRoot, origin: umbraOrigin(), serverPid: session?.serverPid, launcherPid: session?.launcherPid,
              onProgress: message => { if (job) { job.step = message; appendOutput(job, message); } } });
            break;
          case SetupStep.DependencyIdle: await assertDependencyIdle(); break;
          case SetupStep.ToolkitIdle: await inspector.fresh('aitoolkit-idle'); break;
          default: throw new Error('Invalid installation step.');
        }
      }
    } finally { installationPreparing = false; }
  };
  let updateController: Awaited<ReturnType<typeof createUmbraUpdateController>> | null = null;
  const inspectManaged = async () => {
    const status = await inspector.fresh<ManagedStatus>('managed');
    if (needsReopen()) throw new Error('Close and reopen Setup after updating Umbra Studio.');
    return status;
  };
  const freshOnboarding = () => inspector.fresh<Awaited<ReturnType<typeof inspectOnboarding>>>('onboarding');
  const freshTools = () => inspector.fresh<ReturnType<typeof inspectToolMaintenance>>('tools');
  const localBusy = () => installerBusy(installationPreparing, activeJob?.phase === 'running', false, false);
  const setupBusy = () => !!appLaunch || localBusy() || jobLogs.hasLiveJobs() || !!readToolMaintenance(runtimeRoot, 'comfyui') || !!readToolMaintenance(runtimeRoot, 'aitoolkit') || !!readToolMaintenance(runtimeRoot, 'fizgig');
  const hasRunningInstaller = () => localBusy() || installerBusy(false, false, jobLogs.hasLiveJobs(), updateController?.isBusy() === true);
  const closeSetup = () => { inspector.close(); updateController?.close(); server.stop(true); process.exit(0); };
  // A tool may already own a maintenance lease while the health probe
  // is pending, before it has a job log or has started preparation.
  let pendingTools = 0;
  const lifecycleBusy = () => pendingTools > 0 || hasRunningInstaller();
  const closer = setupCloser(closeSetup, lifecycleBusy, () => !!appLaunch);
  process.once('exit', () => inspector.close());
  const source = createSetupSourceMonitor(sourceRoot, sourceFingerprint);
  const needsReopen = () => updateController?.needsReopen() ?? source.fresh();
  const pollReopen = (full = false) => updateController?.pollReopen(full) ?? source.poll(full);
  if (sessionPath) updateController = await createUmbraUpdateController(sessionPath, {
    isSetupBusy: setupBusy, needsReopen: source.fresh, pollReopen: source.poll, onClose: closeSetup,
  });

  const server = Bun.serve({
    idleTimeout: 255,
    hostname: '127.0.0.1',
    port,
    async fetch(request) {
      const url = new URL(request.url);
      const suppliedToken = url.searchParams.get('token')
        || request.headers.get('x-umbra-setup-token')
        || '';
      if (suppliedToken !== token) return json({ success: false, error: 'Unauthorized setup session.' }, 403);
      const route = setupRoute(url.pathname, request.method);
      if (route === SetupRoute.Updates) {
        return await updateController?.fetch(request) || json({ success: false, error: 'Open the packaged Umbra Setup launcher to manage updates.' }, 503);
      }
      // Yield before checking paths or sampling installer state.
      const statusReopen = route === SetupRoute.Status && await pollReopen();
      if (route !== SetupRoute.Health) {
        try { assertOnboardingPaths(runtimeRoot); }
        catch (error) { return json({ success: false, error: (error as Error).message }, 409); }
      }
      const conflict = setupConflict(route, request.method, needsReopen, hasRunningInstaller);
      if (conflict) return json(conflict, 409);

      // Capture the active slot before yielding. A completed intervening
      // job can invalidate an inspection even when the installer is idle.
      const observed = activeJob;
      const recheck = (at: Boundary = Boundary.Body) => {
        const hold = recheckSetup(route, at, needsReopen(), hasRunningInstaller, observed !== activeJob, !!appLaunch);
        return hold ? json(hold, 409) : null;
      };

      if (route === SetupRoute.Logs) return json({ success: true, jobs: jobLogs.history() });
      if (route === SetupRoute.Log) {
        const id = url.pathname.slice('/api/logs/'.length);
        if (!validSetupJobId(id)) return json({ success: false, error: 'Invalid setup job ID.' }, 400);
        try {
          const log = jobLogs.download(id);
          return log ? new Response(new Uint8Array(log), { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename=setup-${id}.log`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
            : json({ success: false, error: 'Saved installer log not found.' }, 404);
        } catch (error) { return json({ success: false, error: redactSetupOutput(error instanceof Error ? error.message : String(error), [token]) }, 500); }
      }
      if (route === SetupRoute.Health) {
        return json({ success: true, port: server.port, runtimeRoot, sourceFingerprint, needsReopen: await pollReopen(true) });
      }
      if (route === SetupRoute.Models) {
        try { return json({ success: true, ...await modelSetupCatalog(sourceRoot, runtimeRoot) }); }
        catch (error) { return json({ success: false, error: error instanceof Error ? error.message : String(error) }, 500); }
      }
      if (route === SetupRoute.Onboarding) {
        try { return json(await inspector.inspect('onboarding')); }
        catch (error) { return json({ success: false, error: (error as Error).message }, 500); }
      }
      if (route === SetupRoute.SaveOnboarding) {
        try {
          const body = await request.json() as Record<string, unknown>;
          const hold = recheck();
          if (hold) return hold;
          closer.invalidate();
          const state = await updateOnboarding(sourceRoot, runtimeRoot, body, () => !recheck());
          return json({ success: true, state });
        } catch (error) { return json({ success: false, error: (error as Error).message }, 400); }
      }
      if (route === SetupRoute.Verify) {
        const launchHold = recheckSetup(route, Boundary.Body, false, () => false, false, !!appLaunch);
        if (launchHold) return json(launchHold, 409);
        const state = readOnboarding(runtimeRoot);
        try { validateSetup(SetupField.Verify, state.languageSaved, state.profiles.length); }
        catch (error) { return json({ success: false, error: (error as Error).message }, 400); }
        const job: SetupJobState = { id: randomUUID(), kind: 'readiness', phase: 'running', step: 'Verifying installation', lines: [], startedAt: new Date().toISOString(), completedAt: null, error: '', cancellable: true };
        startJob(job);
        void (async () => {
          for (const step of setupSteps(Preparation.Verify)) {
            const kind = step === SetupStep.CheckSupport ? 'support' : 'requirements';
            const profiles = kind === 'support' ? state.supportProfiles : state.profiles;
            await runModelInstall(runtimeRoot, sourceRoot, kind, job, modelSetupSelection(sourceRoot, kind, profiles), true);
          }
          job.cancelInProcess = true;
          job.step = 'Verifying generation checkpoint';
          const checkpoint = await freshOnboarding();
          const checkpointVerification = await verifyOnboardingCheckpoint(runtimeRoot, checkpoint.selectedCheckpoint, {
            isCancelled: () => job.cancelRequested === true,
            onProgress: (bytes, totalBytes) => { job.progress = { stage: 'checking', file: checkpoint.selectedCheckpoint, bytes, totalBytes, completedFiles: 0, totalFiles: 1 }; },
          });
          if (job.cancelRequested) throw new Error('Checkpoint verification cancelled.');
          job.cancelInProcess = false; job.cancellable = false;
          writeOnboarding(runtimeRoot, { ...readOnboarding(runtimeRoot), checkpointVerification });
          job.progress = { stage: 'verified', file: checkpoint.selectedCheckpoint, bytes: checkpointVerification.identity.size, totalBytes: checkpointVerification.identity.size, completedFiles: 1, totalFiles: 1 };
          const result = await freshOnboarding();
          validateSetup(SetupField.Receipt, result.checkpointIntegrity, result.issues.length,
            result.selectedCheckpoint === checkpointVerification.path, result.issues);
          writeOnboarding(runtimeRoot, { ...readOnboarding(runtimeRoot), verificationFingerprint: result.fingerprint, verifiedAt: new Date().toISOString() });
          appendOutput(job, result.qualification);
          settleJob(job, Task.Verify, true);
        })().catch(error => settleJob(job, Task.Verify, false, error))
          .finally(() => { job.cancelInProcess = false; finishSetupJobLog(job); });
        return json({ success: true, accepted: true, job }, 202);
      }
      if (route === SetupRoute.Dependencies) {
        try {
          const status = await inspector.inspect<Record<string, unknown>>('dependencies');
          return json({ ...status, repairState: managedRepairState });
        }
        catch (error) { return json({ success: false, error: error instanceof Error ? error.message : String(error) }, 500); }
      }
      if (route === SetupRoute.FrameForge) {
        let release: (() => void) | undefined;
        try {
          release = claimToolMaintenance(runtimeRoot, 'frameforge');
          await prepareForInstallation();
          const hold = recheck(Boundary.Prepare);
          if (hold) { release(); return hold; }
          const job: SetupJobState = { id: randomUUID(), kind: 'managed-tools', phase: 'running', step: 'Installing Frame Forge', lines: [], startedAt: new Date().toISOString(), completedAt: null, error: '', cancellable: false };
          startJob(job);
          const unlock = release;
          void installFrameForge(runtimeRoot, line => appendOutput(job, line), pid => trackToolMaintenanceChild(runtimeRoot, 'frameforge', pid))
            .then(() => settleJob(job, Task.FrameForge, true))
            .catch(error => settleJob(job, Task.FrameForge, false, error))
            .finally(() => { finishSetupJobLog(job); unlock(); });
          return json({ success: true, accepted: true, job }, 202);
        } catch (error) { release?.(); return json({ error: String((error as Error).message) }, 409); }
      }
      if (route === SetupRoute.Tool) {
        const body = await request.json().catch(() => ({})) as Record<string, unknown>;
        const hold = recheck();
        if (hold) return hold;
        let args: string[];
        try { args = toolMaintenanceArgs(body.tool, body.action, body.ref); }
        catch (error) { return json({ success: false, error: String((error as Error).message) }, 400); }
        let releaseMaintenance: (() => void) | null = null;
        try {
          const release = claimToolMaintenance(runtimeRoot, String(body.tool));
          releaseMaintenance = release;
          pendingTools++;
          closer.invalidate();
          const origin = umbraOrigin();
          const health = await inspectUmbraRuntimeHealth(runtimeRoot, Number(new URL(origin).port), session?.appHost);
          if (detectToolOwner(health)) {
            const detection = await fetch(`${origin}/api/tools/detect`, { signal: AbortSignal.timeout(1500), redirect: 'error' })
              .then(response => response.json()) as any;
            const action = detection[body.tool as string]?.activeAction;
            assertToolOwner(!!action, action?.ownerPid === process.pid);
          }
          // Ownership probes can race a new installer. Stop before any
          // shutdown, then check again before accepting fresh tool state.
          const before = recheck(Boundary.Prepare);
          if (before) { release(); return before; }
          for (const step of setupSteps(Preparation.Tool, body.tool)) {
            switch (step) {
              case SetupStep.Prepare: await prepareForInstallation(); break;
              case SetupStep.DependencyIdle: await assertDependencyIdle(); break;
              case SetupStep.FizgigIdle: await inspector.fresh('fizgig-idle'); break;
              case SetupStep.ToolkitIdle: await inspector.fresh('aitoolkit-idle'); break;
              default: throw new Error('Invalid tool preparation step.');
            }
          }
          const prepared = recheck(Boundary.Prepare);
          if (prepared) { release(); return prepared; }
          const tool = (await freshTools()).find(item => item.id === body.tool)!;
          const inspected = recheck(Boundary.Tools);
          if (inspected) { release(); return inspected; }
          const maintenance = maintenanceDecision(tool.installed, tool.id, String(body.action));
          if (!maintenance) { release(); return json({ success: false, error: `Install ${tool.name} first.` }, 400); }
          const job: SetupJobState = { id: randomUUID(), kind: 'managed-tools', maintenanceTool: tool.id, phase: 'running', step: `${tool.name}: ${String(body.action).replaceAll('_', ' ')}`,
            lines: [], startedAt: new Date().toISOString(), completedAt: null, error: '', cancellable: false };
          startJob(job);
          // The wrapper selects this tool's own environment and action-specific policy.
          void runManagedToolScript(runtimeRoot, sourceRoot, args, job, inspectManaged)
            .then(async () => {
              if (await verifyMaintenance(tool.name, maintenance, job.lines.includes('UMBRA_VERIFY_OK|setup-tools'),
                async () => !!(await freshTools()).find(item => item.id === body.tool)?.installed)) {
                const inspected = await freshOnboarding();
                writeOnboarding(runtimeRoot, { ...readOnboarding(runtimeRoot), nodesFingerprint: inspected.nodesFingerprint });
              }
              appendOutput(job, 'Maintenance verified. Launch the tool from Umbra Studio to check runtime readiness.');
              settleJob(job, Task.Tool, true, undefined, tool.name);
            }).catch(error => settleJob(job, Task.Tool, false, error, tool.name))
            .finally(() => { finishSetupJobLog(job); release(); });
          return json({ success: true, accepted: true, job }, 202);
        } catch (error) { releaseMaintenance?.(); return json({ success: false, error: error instanceof Error ? error.message : String(error) }, 409); }
        finally { if (releaseMaintenance) pendingTools--; }
      }
      if (route === SetupRoute.Dependency) {
        const body = await request.json().catch(() => ({})) as Record<string, unknown>;
        const hold = recheck();
        if (hold) return hold;
        try {
          closer.invalidate();
          const target = String(body.target || '');
          const kind = String(body.kind || '');
          const status = await inspectManaged();
          const changed = recheck(Boundary.Prepare);
          if (changed) return changed;
          const args = dependencyArgs(kind, target, kind === 'node' && status.features.some(feature => feature.customNodes.some(node => node.name === target)));
          const media = args?.[0] === 'media-tools';
          if (!args) return json({ success: false, error: 'Choose a dependency declared by this Umbra Studio build.' }, 400);
          await prepareForInstallation();
          if (!media) await assertDependencyIdle();
          const prepared = recheck(Boundary.Prepare);
          if (prepared) return prepared;
          const job: SetupJobState = {
            id: randomUUID(), kind: media ? 'media-tools' : 'managed-tools', phase: 'running', step: `Installing ${target}`,
            lines: [], startedAt: new Date().toISOString(), completedAt: null, error: '', cancellable: false,
          };
          startJob(job);
          void (media ? installMediaTools(runtimeRoot, (line) => appendOutput(job, line))
            : runManagedToolScript(runtimeRoot, sourceRoot, args, job, inspectManaged))
            .then(async () => {
              const ready = media && (await inspector.fresh<ReturnType<typeof inspectMediaTools>>('media')).ready;
              if (verifyDependency(media, ready, job.lines.includes('UMBRA_VERIFY_OK|setup-tools')) === 'managed') {
                verifyManagedInstall(await inspectManaged(), kind, target, false);
                appendOutput(job, 'Managed files verified. Restart managed ComfyUI and refresh its frontend before opening the workflow. Runtime class registration remains to be checked.');
              }
              settleJob(job, media ? Task.Media : Task.Managed, true);
            })
            .catch(error => settleJob(job, media ? Task.Media : Task.Managed, false, error))
            .finally(() => finishSetupJobLog(job));
          return json({ success: true, accepted: true, job }, 202);
        } catch (error) { return json({ success: false, error: error instanceof Error ? error.message : String(error) }, 500); }
      }
      if (route === SetupRoute.Repair) {
        const body = await request.json().catch(() => ({})) as Record<string, unknown>;
        const hold = recheck();
        if (hold) return hold;
        try {
          closer.invalidate();
          const plan = createManagedWorkflowRepairPlan(await inspectManaged(), String(body.featureId || ''));
          const changed = recheck(Boundary.Prepare);
          if (changed) return changed;
          if (!repairDecision(plan, managedRepairState, body.planId)) return json({ success: false, error: 'Review and approve the current managed dependency plan.' }, 409);
          await prepareForInstallation();
          await assertDependencyIdle();
          const prepared = recheck(Boundary.Prepare);
          if (prepared) return prepared;
          assertManagedRequirementsCurrent(sourceRoot, plan.requirementsHash);
          const prior = managedRepairState;
          const state: ManagedRepairState = prior && repairDecision(plan, prior, body.planId) === 2
            ? { ...prior, completedTargets: [...prior.completedTargets], priorVersions: { ...prior.priorVersions }, lines: [...prior.lines] }
            : { schemaVersion: 1, planId: plan.id, featureId: plan.featureId, phase: 'held', completedTargets: [], priorVersions: {}, lines: [], error: '', updatedAt: new Date().toISOString() };
          const job: SetupJobState = { id: randomUUID(), kind: 'managed-tools', phase: 'running', step: `Preparing ${plan.label}`,
            lines: [], startedAt: new Date().toISOString(), completedAt: null, error: '', cancellable: false };
          startJob(job);
          void (async () => {
            for (const step of setupSteps(Preparation.Repair, plan.featureId)) {
              switch (step) {
                case SetupStep.Helpers: await runModelInstall(runtimeRoot, sourceRoot, 'python-helpers', job); break;
                case SetupStep.Pixai: await runModelInstall(runtimeRoot, sourceRoot, 'data-forge-pixai', job); break;
                case SetupStep.Forge: await runModelInstall(runtimeRoot, sourceRoot, 'data-forge', job); break;
                case SetupStep.Support: await runModelInstall(runtimeRoot, sourceRoot, 'support', job, ['core']); break;
                case SetupStep.Requirements: await runModelInstall(runtimeRoot, sourceRoot, 'requirements', job, SHARED_VISION_PROFILES); break;
                default: throw new Error('Invalid managed repair step.');
              }
            }
            await runManagedWorkflowRepair(plan, state, {
            assertIdle: assertDependencyIdle, persist: persistManagedRepair,
            inspect: inspectManaged,
            install: async (step) => {
              job.step = `Installing ${step.target}`;
              job.lines = [];
              try {
                await runManagedToolScript(runtimeRoot, sourceRoot, managedRepairStepArgs(step), job, inspectManaged, plan);
                if (!job.lines.some((line) => line === 'UMBRA_VERIFY_OK|setup-tools')) throw new Error(`${step.target} did not finish managed verification.`);
                verifyManagedInstall(await inspectManaged(), step.kind, step.target, true);
              } finally { state.lines.push(...job.lines.slice(-20)); }
            },
            });
          })().then(() => settleJob(job, Task.Repair, true))
            .catch(error => settleJob(job, Task.Repair, false, error))
            .finally(() => finishSetupJobLog(job));
          return json({ success: true, accepted: true, job, repairState: state }, 202);
        } catch (error) { return json({ success: false, error: error instanceof Error ? error.message : String(error) }, 409); }
      }
      if (route === SetupRoute.Preflight) {
        try {
          const body = await request.json().catch(() => ({})) as Record<string, unknown>;
          const hold = recheck();
          if (hold) return hold;
          const status = await inspectManaged();
          const changed = recheck(Boundary.Prepare);
          if (changed) return changed;
          const plan = createManagedWorkflowRepairPlan(status, String(body.featureId || ''));
          const issues = await preflightManagedWorkflowRepair(plan, status, umbraOrigin());
          const prepared = recheck(Boundary.Prepare);
          if (prepared) return prepared;
          const phase = preflightPhase(plan, managedRepairState, issues.length);
          if (phase && managedRepairState) await persistManagedRepair({ ...managedRepairState, phase, error: issues.join(' '), updatedAt: new Date().toISOString() });
          return json({ success: true, ready: issues.length === 0, issues, qualification: 'Installed files and owned runtime classes only. Refresh/import the native workflow; frontend hooks, GPU execution and quality remain unqualified. Queue Resume is explicit.' });
        } catch (error) { return json({ success: false, error: error instanceof Error ? error.message : String(error) }, 409); }
      }
      if (route === SetupRoute.Cancel) {
        const job = activeJob;
        const child = job && jobChildren.get(job.id);
        const channel = job ? cancelChannel(job, child?.stdin?.writable) : 0;
        if (!job || !channel) return json({ success: false, error: 'No cancellable download is running.' }, 409);
        if (channel === 1) { job.cancelRequested = true; return json({ success: true }); }
        if (channel !== 2 || !child?.stdin?.writable) return json({ success: false, error: 'Installer is finishing. Try again shortly.' }, 409);
        try {
          await new Promise<void>((resolveWrite, rejectWrite) => {
            child.stdin!.write('q', (error) => error ? rejectWrite(error) : resolveWrite());
          });
        } catch {
          return json({ success: false, error: 'The installer could not receive the cancellation request. Check its status and try again.' }, 409);
        }
        if (job.phase !== 'running') return json({ success: false, error: 'The installer has already finished.' }, 409);
        job.cancelRequested = true;
        return json({ success: true });
      }
      if (route === SetupRoute.Status) {
        const settingsPath = join(runtimeRoot, 'User', 'Config', 'settings.json');
        let language = 'en';
        try {
          const settings = readSettings(settingsPath);
          const app = settings.app as Record<string, unknown> | undefined;
          const configured = String(app?.['ui.language'] || '');
          if (validLanguage(configured)) language = configured;
        } catch {
          // The save endpoint reports malformed settings without blocking this page.
        }
        return json({ success: true, language, job: activeJob, savedLogs: jobLogs.history(), busy: hasRunningInstaller(), needsReopen: statusReopen });
      }
      if (route === SetupRoute.Language) {
        try {
          const body = await request.json().catch(() => ({})) as Record<string, unknown>;
          const hold = recheck();
          if (hold) return hold;
          return json({ success: true, language: saveSetupLanguage(runtimeRoot, body.language) });
        } catch (error) {
          return json({ success: false, error: error instanceof Error ? error.message : String(error) }, 400);
        }
      }
      if (route === SetupRoute.Install) {
        const body = await request.json().catch(() => ({})) as Record<string, unknown>;
        const hold = recheck();
        if (hold) return hold;
        const kind = String(body?.kind || '') as SetupJobKind;
        const check = modelCheck(body?.check);
        let profiles: string[] = ['core'];
        let cancellable: boolean;
        try {
          const pack = modelSelection(body, kind);
          let automatic = false;
          if (pack) {
            profiles = modelSetupSelection(sourceRoot, pack, body.profiles);
            const manifest = readModelSetupManifest(sourceRoot, pack);
            automatic = manifest.models.some(model => classifyModel(ModelView.Install, model, profiles));
          }
          cancellable = admitSetup(kind, automatic, body.hfToken, body.check);
        } catch (error) { return json({ success: false, error: error instanceof Error ? error.message : String(error) }, 400); }
        const job: SetupJobState = {
          id: randomUUID(),
          kind,
          phase: 'running',
          step: 'Preparing installer',
          lines: [],
          startedAt: new Date().toISOString(),
          completedAt: null,
          error: '',
          cancellable,
        };
        startJob(job);
        jobLogs.addSecrets(job, [String(body.hfToken || '')]);
        void (check ? Promise.resolve() : prepareForInstallation(job))
          .then(() => runModelInstall(runtimeRoot, sourceRoot, kind, job, profiles, check, String(body.hfToken || '').trim()))
          .then(() => settleJob(job, Task.Install, true))
          .catch(error => settleJob(job, Task.Install, false, error))
          .finally(() => finishSetupJobLog(job));
        return json({ success: true, accepted: true, job }, 202);
      }
      if (route === SetupRoute.Launch) {
        try {
          const body = await request.json().catch(() => ({})) as Record<string, unknown>;
          const action = launchStep(body.destination, lifecycleBusy, !!appLaunch, false, activeJob === observed);
          if (action === Launch.Invalid) return json({ success: false, error: 'Choose a supported launch destination.' }, 400);
          if (action === Launch.Wait) return json({ success: false, error: 'Wait for the current operation to finish.' }, 409);
          const origin = umbraOrigin();
          const target = new URL(origin);
          closer.invalidate();
          if (action === Launch.Begin) {
            appLaunch = ensureUmbraRuntimeReady({
              runtimeRoot, port: Number(target.port), host: target.hostname === '[::1]' ? '::1' : '127.0.0.1',
              launch: () => {
                if (lifecycleBusy()) throw new Error('Wait for the current operation to finish.');
                return launchUmbra(runtimeRoot, Number(target.port));
              },
            });
          }
          const pending = appLaunch!;
          try { await pending; } finally { if (appLaunch === pending) appLaunch = null; }
          const result = launchStep(body.destination, lifecycleBusy, !!appLaunch, true, activeJob === observed);
          if (result === Launch.Wait) return json({ success: false, error: 'Wait for the current operation to finish.' }, 409);
          if (result === Launch.Models) {
            const destinationUrl = `${origin}/?umbraSetup=models`;
            openBrowser(destinationUrl);
            return json({ success: true, origin, destinationUrl });
          }
          closer.defer(750);
          return json({ success: true });
        } catch (error) {
          return json({ success: false, error: error instanceof Error ? error.message : String(error) }, 500);
        }
      }
      if (route === SetupRoute.Close) {
        closer.defer(200);
        return json({ success: true });
      }
      if (setupDocument(url.pathname)) {
        return new Response(html, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
            'X-Frame-Options': 'DENY',
          },
        });
      }
      return new Response('Not found', { status: 404 });
    },
  });

  const setupUrl = `http://127.0.0.1:${server.port}/?token=${encodeURIComponent(token)}&tab=${initialTab(readArg('--tab'))}&pack=${encodeURIComponent(readArg('--pack', 'requirements'))}`;
  const retiredUpdater = cleanupLegacyUmbraUpdater(runtimeRoot);
  if (retiredUpdater.removed.length) console.log('[UmbraSetup] Removed retired Umbra Updater application files.');
  for (const warning of retiredUpdater.warnings) console.warn(`[UmbraSetup] ${warning}`);
  console.log(`[UmbraSetup] Ready: ${setupUrl}`);
  if (!hasArg('--no-open')) openBrowser(setupUrl);
}

if (import.meta.main) {
  void main().catch((error) => {
    console.error('[UmbraSetup] Fatal:', error);
    process.exit(1);
  });
}
