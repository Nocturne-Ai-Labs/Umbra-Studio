import { assertFizgigStopped, installFizgig } from './setup/Fizgig';
/**
 * Tool Setup Script - Auto-installs and configures tools
 * 
 * Features:
 * - Git clones missing repositories
 * - Interactive Updates: Checks for git updates & asks user
 * - Creates Python venvs
 * - Installs PyTorch (CUDA) + requirements
 * - Respects existing installations (skipped if detected)
 */

import { planComfyPins, planCoreRepair, planToolCommand, planToolInstall, toolRevisionIsCommit } from './backend/native/ToolMaintenance';
import { retainComfyEnvironment, stageComfyVersion, versionRef } from './setup/VersionSwitch';
import { confirmedToolPath, inspectDirectory } from './backend/native/ToolPathGuard';
import { clearComfyPlaceholders } from './setup/ComfyPlaceholders';
import { CONFIG, c, confirmed, log } from './setup/ToolConsole';
import { prepareHelpers, missingCommand, maintenanceRuntime, installSage, verifiedSage, SetupStep, PythonStep, setupSequence, pythonStep, syncBundled, nodeConflict, nodesFailed } from './setup/SetupFlow';
import { bindComfyNodes, checkoutComfyNode, checkComfyNode, comfyRequirement, umbraNodeSource } from './setup/ComfyNodePolicy';
import { planSetupNodes } from './backend/native/SetupPolicy';
import { join, basename, dirname, resolve } from 'path';
import { preparePortableRuntime, receiptText, runtimeReceipt } from './setup/PortableRuntime';
import { mkdtempSync, existsSync, readdirSync, lstatSync, realpathSync, unlinkSync, rmSync, rmdirSync, mkdirSync, readFileSync, writeFileSync, symlinkSync } from 'fs';
import { spawnSync, execSync, execFileSync } from 'child_process';
import { backgroundRepair, cudaMismatch, installTorch, isPython311Version, migrationNodes, migrationPackages,
    newerCuda, pipRepair, portablePythonAsset, portableScore, pythonProbes, reuseHelpers,
    reuseRequirements, sageCpp20, setupSupported, toolkitEnvironment,
    selectToolDirectory, torchIndexes } from './setup/DependencyPolicy';
import { prepareToolkit, prepareToolkitDatasets, toolkitRevision } from './setup/ToolkitPolicy';
import { installOrdinaryNodeRequirements } from './setup/OrdinaryNodeRequirements';
import { checkoutFetchedRepositoryRef } from './setup/RepositoryRef';
import { installDaSiWaRequirements } from './setup/DaSiWaRequirements';
import { ensureDaSiWaForgeComputePatch, removeDaSiWaForgeComputePatchForUpdate } from './setup/DaSiWaForgeCompute';
import { ensureUmbraNodeCompatibility, removeUmbraNodeCompatibilityForUpdate } from './setup/UmbraNodeCompatibility';
import { syncUmbraAnimaCustomNode } from './backend/AnimaCustomNodeSync';
import { syncUmbraMossCustomNode } from './backend/MossCustomNodeSync';
import { readManagedToolRequirements, requirementsForManagedNode } from './setup/ManagedToolRequirements';
import { readOnboarding } from './setup/Onboarding';
import { repairManagedNodeCheckout } from './setup/ManagedNodeRepair';
import { repairManagedComfyCheckout } from './setup/ManagedComfyCore';
import { inspectManagedRequirements, inspectManagedNode } from './updater/ManagedDependencyStatus';
import { compareUmbraVersions } from './shared/appUpdate';
import { backgroundCompatibilityNeedsAutomaticRepair, inspectBackgroundRemovalCompatibility, prepareComfyRebuildBackgroundPackages, repairBackgroundRemovalCompatibility } from './setup/BackgroundRemovalCompatibility';
import { assertManagedDependencyRepairIdle } from './updater/ManagedDependencyRepair';
import { prepareManagedDependencyInstallPolicy } from './updater/ManagedDependencyInstallPolicy';
import { pathToFileURL } from 'node:url';
import { toNamespacedPath } from 'node:path';
import { comfyPackageRoots, downloadPinnedRuntime, ensureComfyPython, ensureAIToolkitPython, ensureSetupGit, inspectAIToolkitPython, inspectComfyPython, ownedPath } from './setup/ComfyPythonRuntime';
import { reviewedSageWindowsArtifact } from './setup/SageAttentionWindows';
import { ensureAIToolkitSqlite } from './setup/AIToolkitSqlite';
import { upgradeComfyPython } from './setup/ComfyPythonUpgrade';
import { joinToolMaintenance } from './shared/toolMaintenanceLock';
import { assertAIToolkitStopped } from './setup/ToolMaintenance';
import { gitMaintenanceFailure, sameGitCheckout } from './setup/GitMaintenance';
import { REVIEWED_SAGE_SOURCE, reviewedSageTriton } from './updater/ManagedDependencyInstallPolicy';
import { installAIToolkitPythonDependencies, updateAIToolkitTorchStack, verifyAIToolkitPython } from './setup/AIToolkitPython';
import { restoreComfyAttention } from './setup/ComfyAttentionUpgrade';
import { isComfyInstallScaffold } from './setup/ComfyInstallScaffold';
import { resolveHostNodeRuntime } from './shared/hostNodeRuntime';
import { verifyPythonHelperInstallPath } from './setup/PythonHelperPath';

const ROOT_DIR = process.env.UMBRA_ROOT || import.meta.dir;
const MANAGED_SOURCE_ROOT = process.env.UMBRA_SOURCE_ROOT || import.meta.dir;
const TOOLS_DIR = join(ROOT_DIR, 'Tools');
const IS_WINDOWS = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
const RUNTIME_DIR = join(ROOT_DIR, 'Runtime');
const PORTABLE_PY311_HOME = join(RUNTIME_DIR, 'Python311');
const PYTHON_HELPERS_DIR = join(RUNTIME_DIR, 'PythonHelpers');
const PYTHON_HELPER_PACKAGES = [
    'onnxruntime',
    'pandas',
    'huggingface_hub',
    'pillow',
    'numpy',
    'torch',
    'transformers>=4.57,<6'
];

interface VerifyFailureState {
    code: string;
    title: string;
    details: string[];
    nextSteps: string[];
}

const VERIFY_FAIL_MARKER = 'UMBRA_VERIFY_FAIL|';
let VERIFY_FAILURE: VerifyFailureState | null = null;
let VERIFY_FAILURE_PRINTED = false;

function ensureDir(dirPath: string) {
    mkdirSync(dirPath, { recursive: true });
}

function setVerifyFailure(
    code: string,
    title: string,
    details: string[] = [],
    nextSteps: string[] = [],
    overwrite = true
) {
    if (!overwrite && VERIFY_FAILURE) return;
    VERIFY_FAILURE = { code, title, details, nextSteps };
}

function failWithVerify(
    code: string,
    title: string,
    details: string[] = [],
    nextSteps: string[] = [],
    overwrite = true
): false {
    setVerifyFailure(code, title, details, nextSteps, overwrite);
    return false;
}

function printVerifyFailureSummary() {
    if (VERIFY_FAILURE_PRINTED) return;
    VERIFY_FAILURE_PRINTED = true;
    const failure = VERIFY_FAILURE || {
        code: 'unknown',
        title: 'Tool setup failed verification.',
        details: [],
        nextSteps: []
    };

    console.log(`\n${c.red}${c.bold}Verification failed${c.reset}`);
    log(`${c.red}X${c.reset}`, `${failure.title} (${failure.code})`);
    for (const detail of failure.details) {
        log('-', detail);
    }
    if (failure.nextSteps.length > 0) {
        log('->', 'Suggested next steps:');
        for (const step of failure.nextSteps) {
            log('  -', step);
        }
    }
    console.log(`${VERIFY_FAIL_MARKER}${JSON.stringify(failure)}`);
    console.log('');
}

function exitWithVerifyFailure(
    code: string,
    title: string,
    details: string[] = [],
    nextSteps: string[] = [],
    overwrite = true
): never {
    setVerifyFailure(code, title, details, nextSteps, overwrite);
    printVerifyFailureSummary();
    process.exit(1);
}

function exitWithExistingVerifyFailure(): never {
    printVerifyFailureSummary();
    process.exit(1);
}

function hasCommand(cmd: string): boolean {
    try {
        const checker = IS_WINDOWS ? 'where' : 'which';
        const res = spawnSync(checker, [cmd], { encoding: 'utf-8', shell: true });
        return res.status === 0;
    } catch {
        return false;
    }
}

function runPlatformPreflight(): boolean {
    const platform = process.platform;
    const arch = process.arch;

    // Explicitly support Windows + Linux for tool bootstrap/update flow.
    if (!setupSupported(platform)) {
        log(`${c.red}X${c.reset}`, `Unsupported platform: ${platform} (${arch})`);
        log('->', 'Tool installer currently supports Windows and Linux only.');
        return failWithVerify(
            'unsupported-platform',
            'Unsupported operating system for Umbra tool installer.',
            [`Detected platform: ${platform} (${arch})`],
            ['Run Umbra Studio on Linux or Windows.']
        );
    }

    log(`${c.green}OK${c.reset}`, `Platform detected: ${platform} (${arch})`);

    const missing = missingCommand(hasCommand);
    if (missing) {
        const details = {
            git: 'The installer cannot clone or update tool repositories.',
            curl: 'Portable Python 3.11 bootstrap requires curl.',
            tar: 'Portable Python 3.11 archive extraction requires tar.',
        };
        log(c.red + 'X' + c.reset, 'Missing required command: ' + missing);
        return failWithVerify('missing-' + missing, 'Required command is missing: ' + missing + '.',
            [details[missing]], ['Install ' + missing + ' and rerun the install action.']);
    }
    return true;
}

// ============================================
// HELPERS
// ============================================

let PYTHON_CMD = '';
let COMFY_PYTHON = '';
let AITOOLKIT_PYTHON = '';
let PYTHON_VERSION = '';
let PYTHON_DETECTED_VERSIONS = '';
let GPU_NAME = '';

function detectGPU(): void {
    try {
        const result = spawnSync('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader'], {
            encoding: 'utf-8'
        });
        if (result.status === 0 && result.stdout.trim()) {
            GPU_NAME = result.stdout.trim().split('\n')[0];
        }
    } catch { }
}

function isBlackwellGPU(): boolean {
    // RTX 50xx series (Blackwell architecture) targets CUDA 13.x (sm_120).
    const blackwellPatterns = [
        /RTX\s*50[0-9]{2}/i,
        /Blackwell/i,
        /GB[0-9]{3}/i
    ];
    return blackwellPatterns.some(pattern => pattern.test(GPU_NAME));
}

function upgradePyTorchPackages(python: string, workingDirectory: string): boolean {
    for (const index of torchIndexes('comfyui')) {
        const indexUrl = 'https://download.pytorch.org/whl/' + index;
        log('->', `Trying PyTorch wheel index: ${indexUrl}`);
        // Invoke directly: cmd.exe cannot launch Windows extended paths, while
        // Python needs them for PyTorch's deeply nested license files.
        const result = spawnSync(IS_WINDOWS ? toNamespacedPath(python) : python, ['-m', 'pip', 'install', '--upgrade', 'torch', 'torchvision', 'torchaudio', '--index-url', indexUrl], { cwd: workingDirectory, stdio: 'inherit', windowsHide: true });
        if (result.status === 0) {
            return true;
        }
    }
    return false;
}

function parsePythonVersion(output: string): { major: number; minor: number; patch: number } | null {
    const match = output.match(/Python\s+(\d+)\.(\d+)(?:\.(\d+))?/i);
    if (!match) return null;
    return {
        major: Number(match[1]),
        minor: Number(match[2]),
        patch: Number(match[3] || 0)
    };
}

function findPortablePython311Binary(searchRoot: string): string | null {
    if (!existsSync(searchRoot)) return null;

    const stack: string[] = [searchRoot];
    let best: string | null = null;
    let bestScore = -Infinity;
    while (stack.length > 0) {
        const current = stack.pop()!;
        let entries: any;
        try {
            entries = readdirSync(current, { withFileTypes: true });
        } catch {
            continue;
        }
        for (const entry of entries) {
            const fullPath = join(current, entry.name);
            if (entry.isDirectory()) {
                stack.push(fullPath);
                continue;
            }
            if (!entry.isFile()) continue;
            if (IS_WINDOWS ? entry.name.toLowerCase() !== 'python.exe'
                : entry.name !== 'python3.11' || !current.endsWith('/bin')) continue;
            const score = portableScore(fullPath);
            if (score > bestScore) {
                bestScore = score;
                best = fullPath;
            }
        }
    }
    return best;
}

function getPortableInstallRootFromBinary(pythonBinaryPath: string): string {
    const parent = dirname(pythonBinaryPath);
    const parentName = basename(parent).toLowerCase();
    // Linux standalone: .../install/bin/python3.11
    if (parentName === 'bin') return dirname(parent);
    // Windows standalone: .../install/python.exe
    return parent;
}

function ensurePortablePythonPip(pythonPath: string): boolean {
    if (hasVenvPip(pythonPath)) return true;

    log('->', 'Portable Python is missing pip. Bootstrapping it...');
    if (spawnSync(pythonPath, ['-m', 'ensurepip', '--upgrade', '--default-pip'], {
        cwd: dirname(pythonPath), stdio: 'inherit', shell: false, windowsHide: true,
    }).status === 0 && hasVenvPip(pythonPath)) {
        log('OK', 'Portable Python pip is ready.');
        return true;
    }

    return failWithVerify(
        'portable-python-pip-unavailable',
        'Umbra portable Python could not bootstrap pip.',
        [`Python runtime: ${pythonPath}`],
        ['Review the Python installation and retry setup.']
    );
}

function installPortablePython311(): boolean {
    if (!setupSupported(process.platform)) return false;
    const label = IS_WINDOWS ? 'Windows' : 'Linux';
    const platform = IS_WINDOWS ? 'windows' : 'linux';
    const executable = IS_WINDOWS ? 'python.exe' : 'python3.11';
    let clean: (() => void) | undefined;
    try {
        ensureDir(ownedPath(ROOT_DIR, 'Runtime'));
        const prepare = preparePortableRuntime(RUNTIME_DIR);
        const bootstrapDir = mkdtempSync(join(RUNTIME_DIR, '.python-bootstrap-'));
        const transaction = prepare(bootstrapDir);
        clean = () => {
            if (transaction.canClean()) rmSync(bootstrapDir, { recursive: true, force: true });
        };

        const releaseRaw = execFileSync('curl',
            ['-fsSL', 'https://api.github.com/repos/indygreg/python-build-standalone/releases/latest'],
            { encoding: 'utf-8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
        const release = JSON.parse(releaseRaw) as { assets?: Array<{ name?: string; browser_download_url?: string }> };
        const selected = portablePythonAsset(release.assets || [], process.platform, process.arch);
        if (!selected) {
            log(`${c.red}X${c.reset}`, `Unable to find a portable Python 3.11 ${label} build asset.`);
            return failWithVerify(
                `python311-asset-missing-${platform}`,
                'Portable Python 3.11 asset lookup failed.',
                [`No compatible ${label} python-build-standalone asset was found.`],
                ['Check internet access and retry install.']
            );
        }

        // Release metadata and installation paths are arguments, never shell text.
        const archivePath = join(bootstrapDir, selected.name);
        log('->', `Downloading portable Python 3.11 (${selected.name})...`);
        execFileSync('curl', ['-fL', selected.browser_download_url, '-o', archivePath],
            { stdio: 'inherit', windowsHide: true });
        const extractDir = join(bootstrapDir, 'extract');
        ensureDir(extractDir);
        transaction.checkExtracted(extractDir);
        execFileSync('tar', ['-xzf', archivePath, '-C', extractDir], { stdio: 'inherit', windowsHide: true });

        const extractedPython = findPortablePython311Binary(extractDir);
        if (!extractedPython) {
            log(`${c.red}X${c.reset}`, `Portable Python archive did not contain ${executable}.`);
            return failWithVerify(
                `python311-archive-invalid-${platform}`,
                'Portable Python 3.11 archive verification failed.',
                [`Downloaded archive did not include ${executable} binary.`],
                ['Retry install; if issue persists, check upstream release asset.']
            );
        }

        transaction.checkExtracted(dirname(extractedPython));
        const installRoot = getPortableInstallRootFromBinary(extractedPython);
        if (IS_LINUX) {
            try { execFileSync('chmod', ['+x', extractedPython]); } catch { }
        }
        // Validate before touching a current installation. Provision pip at
        // its final location so generated entry points use the correct path.
        if (!probePython311(extractedPython)) throw new Error('Staged interpreter is not a working Python 3.11.');
        writeFileSync(join(installRoot, runtimeReceipt), receiptText, { flag: 'wx' });
        const backup = transaction.publish(installRoot, home => {
            const python = findPortablePython311Binary(home);
            return !!python && !!probePython311(python) && ensurePortablePythonPip(python);
        });
        if (backup) log('->', `Previous portable runtime preserved at ${backup}`);
        log(`${c.green}OK${c.reset}`, `Portable Python installed: ${PORTABLE_PY311_HOME}`);
        return true;
    } catch (error) {
        log(`${c.red}X${c.reset}`, 'Failed to download/install portable Python 3.11 runtime.');
        if (error instanceof Error && VERIFY_FAILURE) log('X', error.message);
        return failWithVerify(
            `python311-bootstrap-failed-${platform}`,
            'Portable Python 3.11 bootstrap failed.',
            [error instanceof Error ? error.message : `Download or extraction failed for ${label} runtime bootstrap.`],
            ['Check the runtime path, network access and disk permissions, then retry.'],
            false
        );
    } finally {
        try { clean?.(); } catch { log('WARN', 'Portable Python temporary files were retained.'); }
    }
}

function probePython311(command: string | null, versions?: Set<string>): string | null {
    if (!command) return null;
    try {
        const result = spawnSync(command, ['--version'], { encoding: 'utf-8', shell: !!versions, timeout: 30000 });
        if (result.status !== 0) return null;
        const parsed = parsePythonVersion(`${result.stdout || ''}${result.stderr || ''}`.trim());
        if (!parsed) return null;
        const label = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
        versions?.add(`${command} -> ${label}`);
        return isPython311Version(parsed) ? label : null;
    } catch { return null; }
}

function findPython311Runtime(): boolean {
    const candidates = pythonProbes(process.platform);
    const detected = new Set<string>();
    const supported = setupSupported(process.platform);
    let index = 0;
    let step: PythonStep = PythonStep.Portable;
    let command = findPortablePython311Binary(PORTABLE_PY311_HOME);
    let version = probePython311(command);
    while (step !== PythonStep.Unavailable) {
        step = pythonStep(step, !!version, index < candidates.length, supported);
        switch (step) {
            case PythonStep.System:
                command = candidates[index++];
                version = probePython311(command, detected);
                break;
            case PythonStep.Bootstrap:
                if (detected.size) PYTHON_DETECTED_VERSIONS = [...detected].join(', ');
                log('->', 'System Python 3.11 not found. Bootstrapping portable Python 3.11 runtime...');
                command = installPortablePython311() ? findPortablePython311Binary(PORTABLE_PY311_HOME) : null;
                version = probePython311(command);
                break;
            case PythonStep.UsePortable:
            case PythonStep.UseSystem:
                if (!version || !command) return false;
                if (step === PythonStep.UsePortable && !ensurePortablePythonPip(command)) return false;
                PYTHON_CMD = step === PythonStep.UsePortable ? `"${command}"` : command;
                PYTHON_VERSION = version;
                return true;
        }
    }
    if (detected.size) PYTHON_DETECTED_VERSIONS = [...detected].join(', ');
    return failWithVerify(
        'python311-runtime-unavailable',
        'Python 3.11 runtime was not detected or provisioned.',
        PYTHON_DETECTED_VERSIONS ? [`Detected Python versions: ${PYTHON_DETECTED_VERSIONS}`] : ['No usable Python runtime detected.'],
        [
            'Keep internet connected so Umbra can bootstrap Runtime/Python311.',
            'Or provide a valid Python 3.11 runtime under Runtime/Python311.'
        ],
        false
    );
}

function findToolPath(searchPatterns: string[]): string | null {
    let entries: string[];
    try {
        entries = readdirSync(TOOLS_DIR, { withFileTypes: true })
            .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
            .map(entry => entry.name);
    } catch { return null; }
    const name = selectToolDirectory(entries, searchPatterns);
    return name ? join(TOOLS_DIR, name) : null;
}

function isDirectoryEmpty(dir: string): boolean {
    try {
        return readdirSync(dir).length === 0;
    } catch {
        return true;
    }
}

function hasValidGitCheckout(dir: string): boolean {
    if (!existsSync(join(dir, '.git'))) return false;
    const head = runCmdCapture('git rev-parse --verify HEAD', dir);
    if (!head.ok) throw new Error(gitMaintenanceFailure('Existing repository', head.stderr));
    return true;
}

function removeComfyModelPlaceholderCheckoutCollisions(dir: string): void {
    const removed = clearComfyPlaceholders(dir, {
        directory: inspectDirectory,
        entries: path => readdirSync(path, { withFileTypes: true }),
        file: path => {
            const stat = lstatSync(path, { bigint: true });
            return {
                file: stat.isFile(), link: stat.isSymbolicLink(), empty: stat.size === 0n,
                stamp: stat.ino ? [stat.dev, stat.ino, stat.birthtimeNs, stat.ctimeNs, stat.mtimeNs].join(':') : '',
            };
        },
        git: cwd => {
            // Only clean an ordinary repository with a stable local index.
            // Do not follow gitfiles or an environment override to another worktree.
            if (process.env.GIT_INDEX_FILE || process.env.GIT_DIR || process.env.GIT_WORK_TREE) return;
            const gitDir = join(cwd, '.git');
            const snapshot = () => {
                const meta = inspectDirectory(gitDir);
                if (meta.link || meta.reparse || !meta.directory || !meta.ino || existsSync(join(gitDir, 'index.lock'))) return;
                const index = lstatSync(join(gitDir, 'index'), { bigint: true, throwIfNoEntry: false });
                if (index && (!index.isFile() || index.isSymbolicLink() || !index.ino)) return;
                const id = [meta.dev, meta.ino, meta.birth].join(':');
                return id + ':' + (index ? [index.dev, index.ino, index.size, index.mtimeNs, index.ctimeNs].join(':') : 'missing');
            };
            const before = snapshot();
            if (!before) return;
            const result = spawnSync('git', ['ls-files', '--cached', '-z'], {
                cwd, encoding: 'utf8', shell: false, windowsHide: true,
                timeout: 15_000, maxBuffer: 4 * 1024 * 1024,
            });
            if (!result.error && result.status === 0 && !result.signal) {
                return { names: result.stdout, current: () => before === snapshot() };
            }
        },
        remove: path => unlinkSync(path),
    }, IS_WINDOWS);
    if (removed > 0) {
        log('->', `Removed ${removed} zero-byte ComfyUI model placeholder file(s) before git checkout.`);
    }
}

function getVenvPython(toolPath: string): string | null {
    const candidates = IS_WINDOWS
        ? ['venv\\Scripts\\python.exe', 'env\\Scripts\\python.exe', '.venv\\Scripts\\python.exe']
        : ['venv/bin/python', 'env/bin/python', '.venv/bin/python'];

    for (const candidate of candidates) {
        const fullPath = join(toolPath, candidate);
        if (existsSync(fullPath)) return fullPath;
    }
    return null;
}

function hasVenvPip(venvPython: string): boolean {
    try {
        const result = spawnSync(venvPython, ['-m', 'pip', '--version'], {
            encoding: 'utf-8',
            shell: false,
            timeout: 30000
        });
        return result.status === 0;
    } catch {
        return false;
    }
}

function ensureVenvPip(venvPython: string, workingDirectory: string, label: string): boolean {
    if (hasVenvPip(venvPython)) return true;

    log('->', `Pip is missing from the ${label} virtual environment. Repairing it...`);
    if (runCmd(`"${venvPython}" -m ensurepip --upgrade --default-pip`, workingDirectory) && hasVenvPip(venvPython)) {
        log('OK', `${label} virtual environment pip restored.`);
        return true;
    }

    // A partially-created venv can have python.exe but not pip. Re-run venv's
    // upgrade step using Umbra's selected runtime without deleting user files.
    const venvRoot = dirname(dirname(venvPython));
    const target = resolve(workingDirectory);
    const repair = pipRepair(target === resolve(join(TOOLS_DIR, 'ComfyUI')), target === resolve(join(TOOLS_DIR, 'AI-Toolkit')));
    if (repair === 'comfy-upgrade') {
        return failWithVerify('comfy-python-rebuild-required', 'ComfyUI Python is broken. Use Update Python 3.13 in Umbra Setup.',
            [`Virtual environment: ${venvRoot}`], ['The managed upgrade retains the old environment and rebuilds its dependencies.']);
    }
    if (repair === 'toolkit-upgrade') return failWithVerify('aitoolkit-python-rebuild-required', 'AI Toolkit Python is broken. Use Update Python 3.12 in Umbra Setup.', [], ['The managed upgrade rebuilds its dependencies and retains the previous environment.']);
    log('->', `Refreshing the ${label} virtual environment...`);
    if (runCmd(`${PYTHON_CMD} -m venv --upgrade "${venvRoot}"`, workingDirectory) && hasVenvPip(venvPython)) {
        log('OK', `${label} virtual environment repaired.`);
        return true;
    }

    return failWithVerify(
        'venv-pip-bootstrap-failed',
        `The ${label} virtual environment is missing pip and could not be repaired.`,
        [`Virtual environment: ${venvRoot}`],
        ['Retry setup once. If it still fails, remove this tool virtual environment and retry setup.']
    );
}

function verifyUmbraPythonHelpers(venvPython: string): boolean {
    try {
        const result = spawnSync(venvPython, ['-c', 'import onnxruntime, pandas, huggingface_hub, PIL, numpy, torch, transformers'], {
            encoding: 'utf-8', shell: false, timeout: 60000
        });
        return result.status === 0;
    } catch { return false; }
}

function setupUmbraPythonHelpersVenv(): boolean {
    ensureDir(PYTHON_HELPERS_DIR);
    const markerPath = join(PYTHON_HELPERS_DIR, '.helper_requirements_installed');
    const requirementsKey = PYTHON_HELPER_PACKAGES.join('\n');
    let py = '';
    const result = prepareHelpers({
        discover: () => !!getVenvPython(PYTHON_HELPERS_DIR),
        create: () => {
            log('->', 'Creating Umbra Python helper venv...');
            return runCmd(`${PYTHON_CMD} -m venv venv`, PYTHON_HELPERS_DIR) || failWithVerify(
                'python-helper-venv-create-failed',
                'Failed to create Umbra Python helper virtual environment.',
                [`Helper path: ${PYTHON_HELPERS_DIR}`, `Python command: ${PYTHON_CMD}`],
                ['Ensure Runtime/Python311 is healthy, then retry install.']
            );
        },
        locate: () => {
            py = getVenvPython(PYTHON_HELPERS_DIR) || '';
            return !!py || failWithVerify(
                'python-helper-venv-missing-python',
                'Umbra Python helper venv was created but no Python binary was found.',
                [`Helper path: ${PYTHON_HELPERS_DIR}`],
                ['Delete Runtime/PythonHelpers and retry install.']
            );
        },
        pip: () => ensureVenvPip(py, PYTHON_HELPERS_DIR, 'Umbra Python helper'),
        reuse: () => {
            let matches = false;
            try { matches = readFileSync(markerPath, 'utf-8') === requirementsKey; }
            catch { return false; }
            return reuseHelpers(matches, () => verifyUmbraPythonHelpers(py));
        },
        path: () => {
            const pathCheck = verifyPythonHelperInstallPath(py, PYTHON_HELPERS_DIR);
            return pathCheck.ok || failWithVerify('python-helper-install-path-failed',
                'Python cannot create helper files in this folder.',
                [`Helper path: ${PYTHON_HELPERS_DIR}`, pathCheck.detail],
                ['Close Setup and extract Umbra into a short, writable folder such as C:\\Umbra. Open Setup from that folder and retry Python Helpers. Keep your existing installation until the new location works.']);
        },
        install: () => {
            log('->', 'Installing Umbra Python helper packages...');
            const packages = PYTHON_HELPER_PACKAGES.map((pkg) => `"${pkg}"`).join(' ');
            return runCmd(`"${py}" -m pip install --upgrade pip ${packages}`, PYTHON_HELPERS_DIR) || failWithVerify(
                'python-helper-packages-install-failed',
                'Failed to install Umbra Python helper packages.',
                [`Helper path: ${PYTHON_HELPERS_DIR}`, `Packages: ${PYTHON_HELPER_PACKAGES.join(', ')}`],
                ['Retry with internet access, or remove Runtime/PythonHelpers and try again.']
            );
        },
        verify: () => verifyUmbraPythonHelpers(py) || failWithVerify(
            'python-helper-import-check-failed',
            'Python helper dependencies could not be imported after installation.',
            [`Helper Python: ${py}`],
            ['Review the installation log and retry Python Helpers repair.']
        ),
    });
    if (!result) return false;
    if (result === 'reused') {
        log('OK', 'Umbra Python helper venv already prepared. Skipping.');
        return true;
    }
    writeFileSync(markerPath, requirementsKey, 'utf-8');
    log(`${c.green}OK${c.reset}`, `Umbra Python helper venv ready: ${PYTHON_HELPERS_DIR}`);
    return true;
}

function checkPyTorchCuda(venvPython: string): boolean {
    try {
        const result = spawnSync(venvPython, ['-c', "import torch; print(torch.cuda.is_available())"], {
            encoding: 'utf-8',
            shell: false,
            timeout: 30000
        });
        if (result.status !== 0) return false;
        return String(result.stdout || '').includes('True');
    } catch { return false; }
}

function runCmd(cmd: string, cwd: string, ignoreError = false): boolean {
    try {
        execSync(cmd, { cwd, stdio: 'inherit', shell: IS_WINDOWS ? 'cmd.exe' : '/bin/bash' });
        return true;
    } catch {
        return ignoreError;
    }
}

function runCmdAllowFailure(cmd: string, cwd: string): boolean {
    try {
        execSync(cmd, { cwd, stdio: 'inherit', shell: IS_WINDOWS ? 'cmd.exe' : '/bin/bash' });
        return true;
    } catch {
        return false;
    }
}

let VS_DEV_CMD_PATH_CACHE: string | null | undefined;
let CUDA_TOOLKIT_PATH_CACHE: string | null | undefined;

function findVsDevCmdPath(): string | null {
    if (VS_DEV_CMD_PATH_CACHE !== undefined) return VS_DEV_CMD_PATH_CACHE;
    if (!IS_WINDOWS) {
        VS_DEV_CMD_PATH_CACHE = null;
        return VS_DEV_CMD_PATH_CACHE;
    }

    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const pf = process.env['ProgramFiles'] || 'C:\\Program Files';
    const candidates = [
        join(pf86, 'Microsoft Visual Studio', '2022', 'BuildTools', 'Common7', 'Tools', 'VsDevCmd.bat'),
        join(pf86, 'Microsoft Visual Studio', '2022', 'Community', 'Common7', 'Tools', 'VsDevCmd.bat'),
        join(pf86, 'Microsoft Visual Studio', '2022', 'Professional', 'Common7', 'Tools', 'VsDevCmd.bat'),
        join(pf86, 'Microsoft Visual Studio', '2022', 'Enterprise', 'Common7', 'Tools', 'VsDevCmd.bat'),
        join(pf86, 'Microsoft Visual Studio', '2019', 'BuildTools', 'Common7', 'Tools', 'VsDevCmd.bat'),
        join(pf, 'Microsoft Visual Studio', '2022', 'BuildTools', 'Common7', 'Tools', 'VsDevCmd.bat'),
        join(pf, 'Microsoft Visual Studio', '2022', 'Community', 'Common7', 'Tools', 'VsDevCmd.bat'),
        join(pf, 'Microsoft Visual Studio', '2022', 'Professional', 'Common7', 'Tools', 'VsDevCmd.bat'),
        join(pf, 'Microsoft Visual Studio', '2022', 'Enterprise', 'Common7', 'Tools', 'VsDevCmd.bat'),
    ];

    for (const candidate of candidates) {
        if (existsSync(candidate)) {
            VS_DEV_CMD_PATH_CACHE = candidate;
            return VS_DEV_CMD_PATH_CACHE;
        }
    }

    VS_DEV_CMD_PATH_CACHE = null;
    return VS_DEV_CMD_PATH_CACHE;
}

function parseCudaDirVersion(name: string): { major: number; minor: number } | null {
    const match = /^v(\d+)\.(\d+)$/i.exec(name.trim());
    if (!match) return null;
    return {
        major: Number(match[1]),
        minor: Number(match[2])
    };
}

function findPreferredCudaToolkitPath(): string | null {
    if (CUDA_TOOLKIT_PATH_CACHE !== undefined) return CUDA_TOOLKIT_PATH_CACHE;
    if (!IS_WINDOWS) {
        CUDA_TOOLKIT_PATH_CACHE = null;
        return CUDA_TOOLKIT_PATH_CACHE;
    }

    const base = join('C:\\', 'Program Files', 'NVIDIA GPU Computing Toolkit', 'CUDA');
    if (!existsSync(base)) {
        CUDA_TOOLKIT_PATH_CACHE = null;
        return CUDA_TOOLKIT_PATH_CACHE;
    }

    let entries: string[] = [];
    try {
        entries = readdirSync(base, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name);
    } catch {
        CUDA_TOOLKIT_PATH_CACHE = null;
        return CUDA_TOOLKIT_PATH_CACHE;
    }

    let best: { major: number; minor: number } | null = null;
    CUDA_TOOLKIT_PATH_CACHE = null;
    for (const name of entries) {
        const version = parseCudaDirVersion(name);
        if (version && (!best || newerCuda(version, best))) {
            best = version;
            CUDA_TOOLKIT_PATH_CACHE = join(base, name);
        }
    }
    return CUDA_TOOLKIT_PATH_CACHE;
}

function wrapWithVsDevCmd(cmd: string): string {
    if (!IS_WINDOWS) return cmd;
    const vsDevCmd = findVsDevCmdPath();
    const cudaToolkit = findPreferredCudaToolkitPath();
    const cudaEnvPrefix = cudaToolkit
        ? `set "CUDA_PATH=${cudaToolkit}" && set "CUDA_HOME=${cudaToolkit}" && set "CUDACXX=${join(cudaToolkit, 'bin', 'nvcc.exe')}" && set "NVCC_PREPEND_FLAGS=-I"${join(cudaToolkit, 'include', 'cccl')}"" && `
        : '';
    if (!vsDevCmd) {
        return `${cudaEnvPrefix}${cmd}`;
    }
    // PyTorch supplies its required C++ dialect. _CL_ is appended after command
    // arguments, so forcing C++17 here overrides newer Torch's C++20 flag.
    return `call "${vsDevCmd}" -no_logo -arch=x64 -host_arch=x64 >nul && ${cudaEnvPrefix}set DISTUTILS_USE_SDK=1 && set MSSdk=1 && set "CL=/Zc:preprocessor" && set "_CL_=/Zc:preprocessor" && ${cmd}`;
}

function runCmdCapture(cmd: string, cwd: string, useVsDevCmd = false): {
    ok: boolean;
    code: number | null;
    stdout: string;
    stderr: string;
} {
    const resolvedCommand = useVsDevCmd ? wrapWithVsDevCmd(cmd) : cmd;
    const python = getVenvPython(cwd);
    const environment = { ...process.env };
    if (python) {
        // Build backends discover ninja and similar entrypoints through PATH.
        // Installing them into the tool's venv must make that venv authoritative.
        for (const key of Object.keys(environment)) if (key.toLowerCase() === 'path') delete environment[key];
        environment.PATH = `${dirname(python)}${IS_WINDOWS ? ';' : ':'}${process.env.PATH || ''}`;
    }
    const result = spawnSync(resolvedCommand, {
        cwd,
        env: environment,
        shell: IS_WINDOWS ? 'cmd.exe' : '/bin/bash',
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 8 * 1024 * 1024
    });
    return {
        ok: result.status === 0,
        code: result.status,
        stdout: String(result.stdout || ''),
        stderr: String(result.stderr || '')
    };
}

function configureGitRepoForPortableUpdates(dir: string): void {
    if (!existsSync(join(dir, '.git'))) return;
    runCmdAllowFailure('git config --local core.fsmonitor false', dir);
    runCmdAllowFailure('git config --local core.untrackedCache false', dir);
}

function pullRepoWithRecovery(dir: string, branch?: string): boolean {
    configureGitRepoForPortableUpdates(dir);
    removeComfyModelPlaceholderCheckoutCollisions(dir);
    const pullCmd = branch
        ? `git pull --ff-only origin "${branch}"`
        : 'git pull --ff-only';
    const pull = runCmdCapture(pullCmd, dir);
    if (pull.stdout.trim()) log('->', pull.stdout.trim());
    if (pull.ok) return true;
    // A failed network/merge operation is never permission to replace local source.
    log('X', gitMaintenanceFailure('Tool update', pull.stderr));
    return false;
}

function parseCudaToolkitVersion(raw: string): string {
    const text = String(raw || '');
    const match = text.match(/release\s+(\d+\.\d+)/i);
    return match?.[1] || 'unknown';
}

function getSageInstallDiagnostics(py: string, toolDir: string): {
    torchCuda: string;
    cudaToolkit: string;
    clAvailable: boolean;
    clAvailableViaVsDevCmd: boolean;
    vsDevCmdPath: string;
} {
    const torchResult = runCmdCapture(`"${py}" -c "import torch; print(torch.version.cuda or 'cpu')"`, toolDir);
    const torchCuda = String(torchResult.stdout || '').trim() || 'unknown';

    const nvccResult = IS_WINDOWS
        ? runCmdCapture('"%CUDA_HOME%\\bin\\nvcc" --version', toolDir, true)
        : runCmdCapture('nvcc --version', toolDir, false);
    const cudaToolkit = nvccResult.ok
        ? parseCudaToolkitVersion(`${nvccResult.stdout}\n${nvccResult.stderr}`)
        : 'not-found';

    const clCheck = IS_WINDOWS
        ? spawnSync('where', ['cl'], { encoding: 'utf-8', shell: true })
        : spawnSync('which', ['cc'], { encoding: 'utf-8', shell: true });
    const clAvailable = clCheck.status === 0;
    const clViaVs = IS_WINDOWS ? runCmdCapture('where cl', toolDir, true).ok : clAvailable;
    const vsDevCmdPath = findVsDevCmdPath() || 'not-found';

    return { torchCuda, cudaToolkit, clAvailable, clAvailableViaVsDevCmd: clViaVs, vsDevCmdPath };
}

function normalizeGitUrl(url: string): string {
    return String(url || '').trim().replace(/\.git$/i, '').toLowerCase();
}

function ensureRepoSourceAndBranch(dir: string, repoUrl: string, branch?: string): boolean {
    if (!hasValidGitCheckout(dir)) return true;
    try {
        configureGitRepoForPortableUpdates(dir);
        let originUrl = '';
        try {
            originUrl = String(execSync('git remote get-url origin', { cwd: dir, encoding: 'utf-8' })).trim();
        } catch {
            originUrl = '';
        }

        if (!originUrl) {
            execSync(`git remote add origin "${repoUrl}"`, { cwd: dir, stdio: 'inherit' });
        } else if (normalizeGitUrl(originUrl) !== normalizeGitUrl(repoUrl)) {
            log('->', `Switching repository origin to ${repoUrl}`);
            execSync(`git remote set-url origin "${repoUrl}"`, { cwd: dir, stdio: 'inherit' });
        }

        if (branch) {
            execSync(`git fetch --prune origin "${branch}"`, { cwd: dir, stdio: 'inherit' });
            removeComfyModelPlaceholderCheckoutCollisions(dir);
            checkoutFetchedRepositoryRef(dir, branch);
        }
        return true;
    } catch (error) {
        return failWithVerify(
            'repo-branch-sync-failed',
            'Failed to synchronize repository origin/branch.',
            [`Repository: ${repoUrl}`, `Branch: ${branch || '(default)'}`, `Target: ${dir}`,
                error instanceof Error ? error.message : String(error)],
            ['Review the Git error above for ownership, local changes or branch divergence before retrying. Existing files were preserved.']
        );
    }
}

function getInstalledTorchInfo(venvPython: string): { version: string; cuda: string } | null {
    try {
        const result = spawnSync(venvPython, ['-c', "import torch; print(torch.__version__); print(torch.version.cuda or 'cpu')"], {
            encoding: 'utf-8',
            shell: false,
            timeout: 30000
        });
        if (result.status !== 0) return null;
        const lines = String(result.stdout || '').split('\n').map(l => l.trim()).filter(Boolean);
        if (lines.length < 2) return null;
        return { version: lines[0], cuda: lines[1] };
    } catch {
        return null;
    }
}

function hasUmbraNodesPayload(dirPath: string): boolean {
    try {
        return (
            existsSync(join(dirPath, 'nodes.py')) &&
            existsSync(join(dirPath, '__init__.py'))
        );
    } catch {
        return false;
    }
}

const UMBRA_NODES_REPO = 'https://github.com/Nocturne-Ai-Labs/Umbra-Nodes.git';

function syncUmbraNodesToComfy(nodesDir: string): boolean {
    const targetUmbraNodes = join(nodesDir, 'Umbra-Nodes');

    try {
        ensureDir(nodesDir);
        const declared = requirementsForManagedNode(readManagedToolRequirements(MANAGED_SOURCE_ROOT), 'Umbra-Nodes');
        const source = umbraNodeSource(!!declared.length, () => hasUmbraNodesPayload(targetUmbraNodes),
            () => existsSync(join(targetUmbraNodes, '.git')), () => existsSync(targetUmbraNodes));
        if (source === 'managed') {
            repairManagedNodeCheckout(nodesDir, { name: 'Umbra-Nodes', repo: UMBRA_NODES_REPO }, declared,
                { beforeUpdate: removeUmbraNodeCompatibilityForUpdate, afterUpdate: ensureUmbraNodeCompatibility, log: (message) => log('->', message) });
            return hasUmbraNodesPayload(targetUmbraNodes);
        }
        if (source === 'update') {
            configureGitRepoForPortableUpdates(targetUmbraNodes);
            execSync(`git remote set-url origin ${UMBRA_NODES_REPO}`, { cwd: targetUmbraNodes, stdio: 'ignore' });
            execSync('git pull --ff-only origin main', { cwd: targetUmbraNodes, stdio: 'ignore' });
            pruneDuplicateUmbraVhsCore(nodesDir, targetUmbraNodes);
            log(`${c.green}OK${c.reset}`, 'Umbra-Nodes updated from public repository');
            return true;
        }

        if (source === 'preserve') {
            log('X', 'Existing Umbra-Nodes files are not a managed checkout. They were preserved; review them before retrying Setup.');
            return false;
        }

        log('->', 'Installing Umbra-Nodes from public repository...');
        execSync(`git clone ${UMBRA_NODES_REPO} Umbra-Nodes`, { cwd: nodesDir, stdio: 'ignore' });
        configureGitRepoForPortableUpdates(targetUmbraNodes);
        pruneDuplicateUmbraVhsCore(nodesDir, targetUmbraNodes);
        if (hasUmbraNodesPayload(targetUmbraNodes)) {
            log(`${c.green}OK${c.reset}`, 'Umbra-Nodes installed to ComfyUI custom_nodes');
            return true;
        }
        log(`${c.yellow}WARN${c.reset}`, 'Umbra-Nodes cloned, but required .py files were not found.');
    } catch (error) {
        log(`${c.red}ERROR${c.reset}`, `Failed to install Umbra-Nodes from the public repository. ${error instanceof Error ? error.message : String(error)}`);
    }
    return false;
}

function syncUmbraAnimaCpuNode(nodesDir: string): boolean {
    try {
        syncUmbraAnimaCustomNode(ROOT_DIR, nodesDir);
        syncUmbraMossCustomNode(ROOT_DIR, nodesDir);
        log(`${c.green}OK${c.reset}`, 'Umbra Anima and MOSS prompt-enhancement nodes installed');
        return true;
    } catch (error) {
        log(`${c.red}X${c.reset}`, `Failed to install bundled Umbra model nodes: ${error instanceof Error ? error.message : String(error)}`);
        return false;
    }
}

function findVideoHelperSuiteDir(nodesDir: string): string | null {
    try {
        const entries = readdirSync(nodesDir, { withFileTypes: true });
        const match = entries.find((entry) => entry.isDirectory() && entry.name.toLowerCase() === 'comfyui-videohelpersuite');
        return match ? join(nodesDir, match.name) : null;
    } catch {
        return null;
    }
}

function pruneDuplicateUmbraVhsCore(nodesDir: string, umbraNodesDir: string): void {
    if (!findVideoHelperSuiteDir(nodesDir)) return;
    const duplicateShimPath = join(umbraNodesDir, 'web', 'js', 'Umbra.VHS.core.js');
    try {
        rmSync(duplicateShimPath, { force: true });
    } catch {
        // Ignore cleanup failure; syncing the main node payload matters more.
    }
}

function ensureAIToolkitDatasetsLink(toolDir: string) {
    const userDatasetsDir = join(ROOT_DIR, 'User', 'Datasets');
    const toolkitDatasetsDir = join(toolDir, 'datasets');
    ensureDir(userDatasetsDir);
    try {
        const action = prepareToolkitDatasets(IS_WINDOWS, {
            inspect: () => existsSync(toolkitDatasetsDir) ? lstatSync(toolkitDatasetsDir) : undefined,
            targets: () => [realpathSync(toolkitDatasetsDir), realpathSync(userDatasetsDir)],
            empty: () => readdirSync(toolkitDatasetsDir).length === 0,
            // A concurrent writer must never lose files between readdir and removal.
            removeEmpty: () => rmdirSync(toolkitDatasetsDir),
        });
        switch (action) {
            case 'shared':
                log('OK', 'AI-Toolkit datasets already share User/Datasets');
                return;
            case 'foreign':
                log(`${c.yellow}!${c.reset}`, 'AI-Toolkit datasets link points elsewhere; leaving it unchanged');
                return;
            case 'occupied':
                log(`${c.yellow}!${c.reset}`, 'AI-Toolkit datasets folder is not empty; leaving it unchanged');
                return;
            case 'file':
                log(`${c.yellow}!${c.reset}`, 'AI-Toolkit datasets path is not a directory; leaving it unchanged');
                return;
        }
    } catch (error: any) {
        log(`${c.yellow}!${c.reset}`, `Could not prepare AI-Toolkit datasets link: ${error?.message || error}`);
        return;
    }

    try {
        symlinkSync(userDatasetsDir, toolkitDatasetsDir, IS_WINDOWS ? 'junction' : 'dir');
        log(`${c.green}OK${c.reset}`, `AI-Toolkit datasets -> ${userDatasetsDir}`);
    } catch (error: any) {
        log(`${c.yellow}!${c.reset}`, `Could not link AI-Toolkit datasets: ${error?.message || error}`);
    }
}

async function checkUpdates(dir: string, repoUrl: string) {
    if (!existsSync(join(dir, '.git'))) return;

    try {
        configureGitRepoForPortableUpdates(dir);
        execSync('git fetch', { cwd: dir, stdio: 'ignore' });
        const status = execSync('git status -uno', { cwd: dir, encoding: 'utf-8' });

        if (status.includes('behind')) {
            console.log(`\n${c.yellow}! Update available for ${basename(dir)}!${c.reset}`);
            console.log(`  Changelog: ${repoUrl}`);

            if (await confirmed('  Do you want to update? [y/N]: ')) {
                log('->', 'Updating...');
                if (!pullRepoWithRecovery(dir)) { throw new Error('git pull failed'); }
                log(`${c.green}OK${c.reset}`, 'Updated successfully');
            } else {
                log('->', 'Skipping update.');
            }
        }
    } catch {
        // Silent fail on update check issues
    }
}

// ============================================
// SETUP LOGIC
// ============================================

function cloneRepo(url: string, targetDir: string, branch?: string) {
    log('->', `Cloning ${url}${branch ? `#${branch}` : ''}...`);
    try {
        if (!existsSync(targetDir)) mkdirSync(targetDir, { recursive: true });
        const hasGitDir = existsSync(join(targetDir, '.git'));

        if (hasValidGitCheckout(targetDir)) {
            log('OK', 'Git repository already present. Skipping clone.');
            if (!ensureRepoSourceAndBranch(targetDir, url, branch)) return false;
        } else if (isDirectoryEmpty(targetDir) && !hasGitDir) {
            const branchArgs = branch ? ` --branch "${branch}" --single-branch` : '';
            execSync(`git clone${branchArgs} "${url}" .`, { cwd: targetDir, stdio: 'inherit' });
        } else {
            log('->', 'Existing folder detected; initializing repository in place...');
            if (!hasGitDir) execSync('git init', { cwd: targetDir, stdio: 'inherit' });
            try {
                execSync('git remote remove origin', { cwd: targetDir, stdio: 'ignore' });
            } catch { }
            execSync(`git remote add origin "${url}"`, { cwd: targetDir, stdio: 'inherit' });
            if (branch) {
                execSync(`git fetch --depth 1 origin "${branch}"`, { cwd: targetDir, stdio: 'inherit' });
                removeComfyModelPlaceholderCheckoutCollisions(targetDir);
                checkoutFetchedRepositoryRef(targetDir, branch);
            } else {
                execSync('git fetch --depth 1 origin', { cwd: targetDir, stdio: 'inherit' });

                let headRef = '';
                try {
                    headRef = execSync('git symbolic-ref --short refs/remotes/origin/HEAD', {
                        cwd: targetDir,
                        encoding: 'utf-8'
                    }).trim();
                } catch { }

                if (headRef.startsWith('origin/')) {
                    const defaultBranch = headRef.slice('origin/'.length);
                    removeComfyModelPlaceholderCheckoutCollisions(targetDir);
                    execSync(`git checkout -b "${defaultBranch}" "origin/${defaultBranch}"`, { cwd: targetDir, stdio: 'inherit' });
                } else {
                    removeComfyModelPlaceholderCheckoutCollisions(targetDir);
                    execSync('git checkout --detach FETCH_HEAD', { cwd: targetDir, stdio: 'inherit' });
                }
            }
        }

        if (!ensureRepoSourceAndBranch(targetDir, url, branch)) return false;
        configureGitRepoForPortableUpdates(targetDir);

        log(`${c.green}OK${c.reset}`, 'Cloned successfully');
        return true;
    } catch {
        log(`${c.red}X${c.reset}`, 'Git clone failed');
        return failWithVerify(
            'repo-clone-failed',
            'Repository clone/bootstrap failed.',
            [`Repository: ${url}`, `Branch: ${branch || '(default)'}`, `Target: ${targetDir}`],
            ['Check repository/network access and rerun install.']
        );
    }
}

function setupPythonEnv(dir: string, toolId: keyof typeof CONFIG) {
    // 1. Create Venv
    if (!getVenvPython(dir)) {
        log('->', 'Creating venv...');
        const pythonCommand = toolId === 'comfyui' ? `"${COMFY_PYTHON}"` : toolId === 'aitoolkit' ? `"${AITOOLKIT_PYTHON}"` : PYTHON_CMD;
        if (!runCmd(`${pythonCommand} -m venv venv`, dir)) {
            log(`${c.red}X${c.reset}`, 'Failed to create venv');
            return failWithVerify(
                'venv-create-failed',
                'Failed to create tool virtual environment.',
                [`Tool path: ${dir}`, `Python command: ${PYTHON_CMD}`],
                [`Ensure Runtime/${toolId === 'comfyui' ? 'Python313' : toolId === 'aitoolkit' ? 'Python312' : 'Python311'} is healthy, then retry install.`]
            );
        }
    }

    const py = getVenvPython(dir);
    if (!py) {
        return failWithVerify(
            'venv-python-missing',
            'The tool virtual environment was created but its Python executable could not be found.',
            [`Tool path: ${dir}`],
            ['Remove the tool virtual environment and retry setup.']
        );
    }

    if (!ensureVenvPip(py, dir, CONFIG[toolId].name)) {
        return false;
    }

    if (toolId === 'aitoolkit') {
        const inspected = inspectAIToolkitPython(dir);
        if (!toolkitEnvironment(inspected.healthy, inspected.upgradeAvailable)) return failWithVerify('aitoolkit-python-upgrade-required', 'Use Update Python 3.12 in Umbra Setup before updating AI Toolkit dependencies.', [], ['The upgrade keeps the previous environment for rollback.']);
        return installAIToolkitPythonDependencies(dir, py, GPU_NAME, (line) => log('->', line));
    }

    // Do not activate a hard-coded venv path. Managed tools can use venv, env,
    // or .venv, and invoking the discovered interpreter works without shell state.
    const runInVenv = (pythonArguments: string) => runCmd(`"${py}" ${pythonArguments}`, dir);
    // 2. Check if PyTorch exists
    // Use a marker file to avoid slow CUDA checks on every launch
    const torchMarker = join(dir, '.torch_installed');
    if (installTorch(existsSync(torchMarker), () => checkPyTorchCuda(py))) {
        log('->', 'PyTorch not found. Installing...');
        runInVenv('-m pip install --upgrade pip');

        // Install newest available torch/vision/audio with CUDA-first fallback.
        if (!upgradePyTorchPackages(py, dir)) {
            log(`${c.red}X${c.reset}`, 'PyTorch install failed');
            return failWithVerify(
                'pytorch-install-failed',
                'Failed to install PyTorch stack for tool.',
                [`Tool path: ${dir}`],
                ['Retry install with active internet connection.']
            );
        }
        const torchInfo = getInstalledTorchInfo(py);
        if (torchInfo) {
            log(`${c.green}OK${c.reset}`, `Installed torch ${torchInfo.version} (CUDA ${torchInfo.cuda})`);
        }
        // Create marker file to skip check next time
        try {
            writeFileSync(torchMarker, 'installed');
        } catch { }
    } else {
        log('OK', 'PyTorch already installed. Skipping.');
    }

    // 3. Install Requirements (if requirements.txt exists)
    if (existsSync(join(dir, 'requirements.txt'))) {
        // Check if requirements have changed since last install
        const reqFile = join(dir, 'requirements.txt');
        const markerFile = join(dir, '.requirements_installed');

        const hasMarker = existsSync(markerFile);
        let matches = false;
        if (hasMarker) {
            try {
                const reqContent = readFileSync(reqFile, 'utf-8');
                matches = readFileSync(markerFile, 'utf-8') === Bun.hash(reqContent).toString();
            } catch { }
        }
        if (reuseRequirements(hasMarker, matches)) {
            log('OK', 'Requirements already installed. Skipping.');
        } else {
            log('->', 'Installing requirements...');
            if (!runInVenv('-m pip install -r requirements.txt')) {
                return failWithVerify(
                    'requirements-install-failed',
                    'Failed to install tool requirements.',
                    [`Requirements file: ${reqFile}`],
                    ['Check pip output above and retry install.']
                );
            }
            // Save marker file
            try {
                const reqContent = readFileSync(reqFile, 'utf-8');
                const reqHash = Bun.hash(reqContent).toString();
                writeFileSync(markerFile, reqHash);
            } catch { }
        }
    }

    return true;
}

function setupAIToolkitUI(toolDir: string): boolean {
    const uiDir = join(toolDir, 'ui');
    const packageJsonPath = join(uiDir, 'package.json');
    let nodeRuntime: ReturnType<typeof resolveHostNodeRuntime>;
    let nodeVersion = '', manifestFingerprint = '', buildFingerprint = '';
    let failure = '';
    const runNpm = (args: string[]) => spawnSync(nodeRuntime.executable, [nodeRuntime.npmCli, ...args],
        { cwd: uiDir, env: nodeRuntime.env, stdio: 'inherit', windowsHide: true }).status === 0;
    const databasePath = join(toolDir, 'aitk_db.db');
    const nodeModulesPath = join(uiDir, 'node_modules');
    const lockPath = join(uiDir, 'package-lock.json');
    const dependencyMarkerPath = join(uiDir, '.umbra_npm_installed');
    const buildMarkerPath = join(uiDir, '.umbra_ui_built');
    const getManifestFingerprint = () => Bun.hash([
        readFileSync(packageJsonPath, 'utf-8'),
        existsSync(lockPath) ? readFileSync(lockPath, 'utf-8') : ''
    ].join('\n')).toString();
    const receiptMatches = (path: string, fingerprint: string) => {
        if (!existsSync(path) || !fingerprint) return false;
        try { return readFileSync(path, 'utf-8').trim() === fingerprint; }
        catch { return false; }
    };
    const result = prepareToolkit(IS_WINDOWS, {
        manifest: () => existsSync(packageJsonPath),
        node: () => {
            nodeRuntime = resolveHostNodeRuntime();
            nodeVersion = nodeRuntime.version;
            return nodeRuntime.available;
        },
        packages: () => {
            manifestFingerprint = getManifestFingerprint();
            const modules = existsSync(nodeModulesPath);
            const types = modules && existsSync(join(nodeModulesPath, '@types', 'node'));
            const compiler = types && existsSync(join(nodeModulesPath, 'typescript'));
            return [modules, types, compiler, compiler && receiptMatches(dependencyMarkerPath, manifestFingerprint)];
        },
        install: () => {
            log('->', `Installing AI-Toolkit UI dependencies with Node ${nodeVersion}...`);
            if (!runNpm(['install', '--include=dev', '--no-audit', '--no-fund'])) return false;
            // npm may have rewritten the lockfile.
            manifestFingerprint = getManifestFingerprint();
            try { writeFileSync(dependencyMarkerPath, manifestFingerprint, 'utf-8'); } catch { /* optional receipt */ }
            log(`${c.green}OK${c.reset}`, 'AI-Toolkit UI dependencies installed');
            return true;
        },
        reusePackages: () => log('OK', `AI-Toolkit UI dependencies already installed (Node ${nodeVersion})`),
        sqlite: () => {
            try { ensureAIToolkitSqlite(ROOT_DIR, uiDir, nodeRuntime, line => log('->', line)); }
            catch (error) { failure = error instanceof Error ? error.message : String(error); return false; }
            return true;
        },
        output: () => {
            const head = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], {
                cwd: toolDir, encoding: 'utf-8', shell: false
            });
            const revision = String(head.stdout || '').trim();
            if (toolkitRevision(head.status, revision)) buildFingerprint = Bun.hash(`${manifestFingerprint}\n${revision}`).toString();
            const output = existsSync(join(uiDir, '.next', 'BUILD_ID'));
            const worker = output && existsSync(join(uiDir, 'dist', 'cron', 'worker.js'));
            return [output, worker, !!buildFingerprint, worker && receiptMatches(buildMarkerPath, buildFingerprint)];
        },
        database: () => {
            log('->', 'Preparing the AI-Toolkit database and production UI...');
            return existsSync(databasePath);
        },
        create: options => {
            try { writeFileSync(databasePath, '', options); }
            catch (error: any) { failure = error?.message || error; return false; }
            return true;
        },
        update: () => runNpm(['run', 'update_db']),
        build: () => runNpm(['run', 'build']),
        publish: () => {
            try { writeFileSync(buildMarkerPath, buildFingerprint, 'utf-8'); } catch { /* optional receipt */ }
        },
    });

    switch (result) {
        case 'manifest': return failWithVerify(
            'aitoolkit-ui-missing',
            'AI-Toolkit UI source is missing.',
            [`Expected package manifest: ${packageJsonPath}`],
            ['Repair or reinstall AI-Toolkit, then retry.']
        );
        case 'node': return failWithVerify(
            'aitoolkit-node-missing',
            'AI-Toolkit requires Node.js 20 or newer.',
            [`Node.js 20+ with npm could not be verified. Detected: ${nodeVersion || 'unavailable'}.`],
            ['Install Node.js 20+ with npm, then retry this action. Umbra checks the current system PATH without requiring an app restart.']
        );
        case 'install': return failWithVerify(
            'aitoolkit-ui-install-failed',
            'AI-Toolkit UI dependency installation failed.',
            [`UI path: ${uiDir}`],
            ['Review the npm output above, then retry AI-Toolkit installation.']
        );
        case 'sqlite': return failWithVerify('aitoolkit-sqlite-runtime-failed',
            'AI-Toolkit SQLite could not load on this Linux system.', [failure],
            ['Install a C++ compiler, make, and Python 3, then retry AI-Toolkit installation in Setup.']);
        case 'database': return failWithVerify(
            'aitoolkit-database-create-failed',
            'Umbra could not create the AI-Toolkit database.',
            [`Database path: ${databasePath}`, `Error: ${failure}`],
            ['Check that the Tools/AI-Toolkit folder is writable, then retry installation.']
        );
        case 'build': return failWithVerify(
            'aitoolkit-ui-build-failed',
            'AI-Toolkit production UI build failed.',
            [`UI path: ${uiDir}`],
            ['Review the npm/build output above, then retry AI-Toolkit installation.']
        );
        case 'ready': log(`${c.green}OK${c.reset}`, 'AI-Toolkit production UI is ready');
    }
    return true;
}

async function refreshComfyPinnedPackages(toolDir: string): Promise<boolean> {
    const py = getVenvPython(toolDir);
    if (!py) {
        return failWithVerify(
            'venv-not-found',
            'ComfyUI virtual environment is missing.',
            [`Tool path: ${toolDir}`],
            ['Run install or repair ComfyUI before updating.']
        );
    }
    if (!ensureVenvPip(py, toolDir, 'ComfyUI')) return false;
    let requirements = '';
    try { requirements = readFileSync(join(toolDir, 'requirements.txt'), 'utf-8'); }
    catch { /* Missing pins have historically been optional. */ }
    const pins = await planComfyPins(ROOT_DIR, requirements);
    for (const kind of ['runtime', 'frontend'] as const) {
        const specs = pins[kind];
        if (!specs.length) {
            log(c.yellow + (kind === 'frontend' ? '!' : 'WARN') + c.reset, `No ComfyUI ${kind} package pins found in requirements.txt`);
            continue;
        }
        log('->', `Refreshing ComfyUI ${kind} packages: ${specs.join(', ')}`);
        const args = ['-m', 'pip', 'install', '--upgrade'];
        if (kind === 'frontend') args.push('--force-reinstall');
        const result = spawnSync(py, [...args, ...specs], {
            cwd: toolDir, stdio: 'inherit', windowsHide: true, shell: false,
        });
        if (result.status !== 0) {
            return failWithVerify(
                `comfyui-${kind}-refresh-failed`,
                `Failed to refresh ComfyUI ${kind} packages.`,
                [`Tool path: ${toolDir}`, `Packages: ${specs.join(', ')}`],
                ['Check pip output above and retry Update ComfyUI.']
            );
        }
        log(c.green + 'OK' + c.reset, `ComfyUI ${kind} packages refreshed`);
    }
    return true;
}

function refreshComfySubmodules(toolDir: string, phase: string): boolean {
    log('->', 'Refreshing ComfyUI submodules...');
    const ok = runCmd('git submodule update --init --recursive', toolDir);
    if (!ok) {
        return failWithVerify(
            'comfyui-submodule-refresh-failed',
            `ComfyUI submodule refresh failed during ${phase}.`,
            [`Tool path: ${toolDir}`],
            ['Check git/network access and retry Update ComfyUI.']
        );
    }
    log(`${c.green}OK${c.reset}`, 'ComfyUI submodules refreshed');
    return true;
}

// ============================================
// COMFYUI CUSTOM NODES
// ============================================

const COMFY_NODES = [
    { name: 'Umbra-Nodes', repo: 'https://github.com/Nocturne-Ai-Labs/Umbra-Nodes.git', required: true },
    { name: 'ComfyUI-Manager', repo: 'https://github.com/ltdrdata/ComfyUI-Manager.git', required: true },
    { name: 'ComfyUI-GGUF', repo: 'https://github.com/city96/ComfyUI-GGUF.git', required: true },
    { name: 'ComfyUI-Iris', repo: 'https://github.com/envy-ai/ComfyUI-Iris.git', defaultEnabled: false },
    { name: 'ComfyUI-Ref2VA-VSA', repo: 'https://github.com/Kablex/ComfyUI-Ref2VA-VSA.git', defaultEnabled: false },
    { name: 'ComfyUI-Spectrum-MOSS', repo: 'https://github.com/Rkkss/ComfyUI-Spectrum-MOSS.git', defaultEnabled: false },
    { name: 'ComfyUI-MOSSImageTextEncoder', repo: 'https://github.com/ThetaCursed/ComfyUI-MOSSImageTextEncoder.git', defaultEnabled: false },
    { name: 'Longshot_Studio', repo: 'https://github.com/r34vtraining/Longshot_Studio.git', defaultEnabled: false },
    { name: 'ComfyUI-H3-Motion-Context', repo: 'https://github.com/NikoDemon80/ComfyUI-H3-Motion-Context.git', defaultEnabled: false },
    { name: 'ComfyUI_HYWorld2', repo: 'https://github.com/AHEKOT/ComfyUI_HYWorld2.git', defaultEnabled: false },
    { name: 'H3_Longshot', repo: 'https://github.com/r34vtraining/H3_Longshot.git', defaultEnabled: false },
    { name: 'H3_Prompt_Compiler', repo: 'https://github.com/r34vtraining/H3_Prompt_Compiler.git', defaultEnabled: false },
    { name: 'comfyui-tooling-nodes', repo: 'https://github.com/Acly/comfyui-tooling-nodes.git', required: true },
    { name: 'comfyui-inpaint-nodes', repo: 'https://github.com/Acly/comfyui-inpaint-nodes.git', required: true },
    { name: 'comfyui_controlnet_aux', repo: 'https://github.com/Fannovel16/comfyui_controlnet_aux.git', required: true },
    { name: 'ComfyUI_IPAdapter_plus', repo: 'https://github.com/cubiq/ComfyUI_IPAdapter_plus.git', required: true },
    { name: 'ComfyUI-Anima-LLLite', repo: 'https://github.com/kohya-ss/ComfyUI-Anima-LLLite.git', required: true },
    { name: 'ComfyUI-Anima-2.9B', repo: 'https://github.com/gazingstars123/ComfyUI-Anima-2.9B.git', required: true },
    { name: 'ComfyUI-DaSiWa-Nodes', repo: 'https://github.com/darksidewalker/ComfyUI-DaSiWa-Nodes.git' },
    { name: 'Comfyui-MMH3-UltimateUpscale', repo: 'https://github.com/bbaudio-2025/Comfyui-MMH3-UltimateUpscale.git' },
    { name: 'rgthree-comfy', repo: 'https://github.com/rgthree/rgthree-comfy.git' },
    { name: 'whatdreamscost-comfyui', repo: 'https://github.com/PodJamz/whatdreamscost-comfyui.git' },
    { name: 'ComfyUI-LTXVideo', repo: 'https://github.com/Lightricks/ComfyUI-LTXVideo.git', defaultEnabled: false },
    { name: 'comfyui-WhiteRabbit', repo: 'https://github.com/Artificial-Sweetener/comfyui-WhiteRabbit.git', defaultEnabled: false },
    { name: 'comfyui-anima-3-8B', repo: 'https://github.com/GumGum10/comfyui-anima-3-8B.git' },
    { name: 'ComfyUI-Anima-3.8B-LoRA-Bridge', repo: 'https://github.com/Lakeside529/ComfyUI-Anima-3.8B-LoRA-Bridge.git' },
    { name: 'ComfyUI-KJNodes', repo: 'https://github.com/kijai/ComfyUI-KJNodes.git', required: true },
    { name: 'ComfyUI-Inpaint-CropAndStitch', repo: 'https://github.com/lquesada/ComfyUI-Inpaint-CropAndStitch.git' },
    { name: 'ComfyUI_ComfyRoll_CustomNodes', repo: 'https://github.com/Suzie1/ComfyUI_Comfyroll_CustomNodes.git' },
    { name: 'ComfyUI-Inspire-Pack', repo: 'https://github.com/ltdrdata/ComfyUI-Inspire-Pack.git' },
    { name: 'ComfyUI-Impact-Pack', repo: 'https://github.com/ltdrdata/ComfyUI-Impact-Pack.git' },
    { name: 'ComfyUI-Impact-Subpack', repo: 'https://github.com/ltdrdata/ComfyUI-Impact-Subpack.git' },
    { name: 'ComfyUI_UltimateSDUpscale', repo: 'https://github.com/ssitu/ComfyUI_UltimateSDUpscale.git', required: true },
    // RTX Video Super Resolution backs Umbra UI's RTX post-processing option.
    // It is required when an NVIDIA GPU is detected, but intentionally skipped
    // on non-NVIDIA installs where the runtime cannot support it.
    { name: 'Nvidia_RTX_Nodes_ComfyUI', repo: 'https://github.com/Comfy-Org/Nvidia_RTX_Nodes_ComfyUI.git', required: true, nvidiaOnly: true },
    { name: 'was-node-suite-comfyui', repo: 'https://github.com/WASasquatch/was-node-suite-comfyui.git' },
    { name: 'ComfyUI-Custom-Scripts', repo: 'https://github.com/pythongosssss/ComfyUI-Custom-Scripts.git' }
];

// Config file for enabled nodes (shared with manage-tools.ts)
const COMFY_NODES_CONFIG = join(ROOT_DIR, 'User', 'Config', 'comfy-nodes.json');
const DEFAULT_COMFY_NODES = COMFY_NODES.filter(node => !('defaultEnabled' in node && node.defaultEnabled === false)).map(node => node.name);

function getEnabledNodes(): Set<string> {
    try {
        if (existsSync(COMFY_NODES_CONFIG)) {
            const config = JSON.parse(readFileSync(COMFY_NODES_CONFIG, 'utf-8'));
            const enabledNodes = new Set<string>(config.enabledNodes || DEFAULT_COMFY_NODES);
            for (const node of COMFY_NODES) {
                if ('required' in node && node.required) enabledNodes.add(node.name);
            }
            return enabledNodes;
        }
    } catch { }
    // Keep advanced, platform-sensitive extensions opt-in during general setup.
    return new Set(DEFAULT_COMFY_NODES);
}

function installComfyNodeRequirements(comfyDir: string, nodePath: string, nodeName: string, forceRequirements = false): boolean {
    const requirementsPath = join(nodePath, 'requirements.txt');
    const present = existsSync(requirementsPath);
    const py = present ? getVenvPython(comfyDir) : null;
    const recipe = comfyRequirement(nodeName, present, !!py, !!py && ensureVenvPip(py, comfyDir, 'ComfyUI'));
    if (recipe === 'skip') return true;
    if (recipe === 'python' || !py) {
        log('X', `Python venv is unavailable for ${nodeName} requirements`);
        return false;
    }
    if (recipe === 'pip') return false;
    const markerPath = join(nodePath, '.umbra-requirements-installed');
    if (recipe === 'dasiwa') {
        return installDaSiWaRequirements(py, requirementsPath, markerPath, forceRequirements);
    }
    return installOrdinaryNodeRequirements(py, comfyDir, requirementsPath, markerPath, nodeName,
        (message) => log('->', message), process.platform, forceRequirements);
}

function isOwnGitCheckout(nodePath: string): boolean {
    const top = runCmdCapture('git rev-parse --show-toplevel', nodePath);
    if (!top.ok) throw new Error(gitMaintenanceFailure('Checkout', top.stderr));
    return sameGitCheckout(top.stdout.trim(), nodePath);
}

async function installComfyNodes(comfyDir: string, onlyNames?: readonly string[]): Promise<boolean> {
    const nodesDir = join(comfyDir, 'custom_nodes');
    if (!existsSync(nodesDir)) mkdirSync(nodesDir, { recursive: true });

    console.log(`\n${c.cyan}--- Installing ComfyUI Custom Nodes ---${c.reset}`);
    const targeted = Boolean(onlyNames);
    const umbraAnimaCpuReady = !syncBundled(targeted) || syncUmbraAnimaCpuNode(nodesDir);

    // Get enabled nodes from config
    const managedRequirements = readManagedToolRequirements(MANAGED_SOURCE_ROOT);
    const { nodes, undeclared: undeclaredInstallers, iris } = await planSetupNodes(ROOT_DIR, {
        targeted, gpu: Boolean(GPU_NAME),
        enabled: onlyNames ? [...onlyNames] : [...getEnabledNodes()].filter(name => typeof name === 'string'),
        profiles: onlyNames ? [] : readOnboarding(ROOT_DIR).profiles,
        installers: COMFY_NODES.map(node => ({
            name: node.name, required: !!('required' in node && node.required),
            nvidiaOnly: !!('nvidiaOnly' in node && node.nvidiaOnly),
        })),
        families: managedRequirements.map(feature => ({
            id: feature.id, profiles: feature.modelProfiles, nodes: feature.customNodes.map(node => node.name),
            workflows: !!feature.workflowIds?.length, optional: !!feature.optional, optIn: !!feature.optIn,
            activated: !onlyNames && feature.id.startsWith('iris-3b') && !!feature.activationFile
                && existsSync(join(comfyDir, 'models', feature.activationFile)),
            installed: !onlyNames && !!feature.optIn && feature.customNodes.some(node => existsSync(join(nodesDir, node.name))),
        })),
    });
    const conflicting = iris ? ['Iris-3B-Comfy-Nodes', 'Iris-3B-Comfy-Nodes-4steps']
        .filter(name => existsSync(join(nodesDir, name))) : [];
    const conflict = nodeConflict(iris, !!conflicting.length, !!undeclaredInstallers.length);
    if (conflict === 'iris') {
        log('X', `Iris node classes conflict with ${conflicting.join(', ')}. Move the conflicting packs out of custom_nodes and restart ComfyUI before installing ComfyUI-Iris. Existing folders were preserved.`);
        return false;
    }
    if (conflict === 'undeclared') {
        log('X', `Managed dependency installer is unavailable for: ${undeclaredInstallers.join(', ')}`);
        return false;
    }
    const batch = bindComfyNodes(COMFY_NODES, nodes, managedRequirements);
    let requiredFailure = false;
    const patches = {
        dasiwa: { beforeUpdate: removeDaSiWaForgeComputePatchForUpdate, afterUpdate: ensureDaSiWaForgeComputePatch },
        umbra: { beforeUpdate: removeUmbraNodeCompatibilityForUpdate, afterUpdate: ensureUmbraNodeCompatibility },
        none: undefined,
    };
    for (const row of batch) {
        const { node, requirements } = row;
        const nodePath = join(nodesDir, node.name);
        const outcome = checkoutComfyNode(row, targeted, {
            exists: () => existsSync(nodePath),
            independent: () => isOwnGitCheckout(nodePath),
            skipped(gpu) {
                const reason = gpu ? 'NVIDIA GPU not detected' : 'not selected';
                log('-', `${node.name} ${c.dim}(skipped - ${reason})${c.reset}`);
            },
            managed(patch) {
                repairManagedNodeCheckout(nodesDir, node, requirements,
                    { ...patches[patch], log: message => log('->', message) });
            },
            clone() {
                log('->', `Installing ${node.name}...`);
                execFileSync('git', ['clone', '--', node.repo, node.name], { cwd: nodesDir, stdio: 'ignore' });
            },
            installed: () => log(`${c.green}OK${c.reset}`, `${node.name} installed`),
            foreign: () => log(`${c.yellow}WARN${c.reset}`, `${node.name} is not an independent Git checkout; its files were left unchanged. Review its checkout layout before retrying.`),
            configure: () => configureGitRepoForPortableUpdates(nodePath),
            fetch() {
                const fetch = runCmdCapture('git fetch', nodePath);
                if (!fetch.ok) throw new Error(gitMaintenanceFailure(node.name, fetch.stderr));
            },
            update(patch) {
                const hooks = patches[patch];
                log('->', `Updating ${node.name}...`);
                hooks?.beforeUpdate(nodePath);
                try {
                    if (!pullRepoWithRecovery(nodePath)) throw new Error(`Git update failed for ${node.name}; review the preserved diagnostic above.`);
                } finally {
                    hooks?.afterUpdate(nodePath);
                }
            },
            updated: () => log(`${c.green}OK${c.reset}`, `${node.name} updated`),
            error(ordinary, error) {
                if (ordinary) log(`${c.red}X${c.reset}`, `Failed to install ${node.name}`);
                else log('X', error instanceof Error ? error.message : String(error));
            },
        });
        row.failedCheckout = outcome.skip;
        requiredFailure ||= outcome.failed;
    }

    // Keep every checkout ahead of the dependency pass. Invoke probes only
    // when the controller admits this row, including after an earlier hold.
    for (const row of batch) {
        const { node } = row;
        const nodePath = join(nodesDir, node.name);
        const failed = await checkComfyNode(row, targeted, {
            exists: () => existsSync(nodePath),
            complete: () => existsSync(join(nodePath, '__init__.py')),
            missing(required) {
                if (required) log('X', `Required node ${node.name} is missing`);
                else log(`${c.yellow}WARN${c.reset}`, `Optional node ${node.name} is unavailable`);
            },
            incomplete: () => log('X', `${node.name} is incomplete`),
            patch: variant => patches[variant].afterUpdate(nodePath),
            patchError: error => log(`${c.yellow}WARN${c.reset}`, error instanceof Error ? error.message : 'DaSiWa H3 Forge patch failed'),
            install: force => installComfyNodeRequirements(comfyDir, nodePath, node.name, force),
            warn: () => log(`${c.yellow}WARN${c.reset}`, `${node.name} was installed without all optional dependencies`),
            build() {
                const py = getVenvPython(comfyDir);
                const builder = join(nodePath, 'scripts', 'build_gsplat.py');
                log('->', 'Building optional WorldMirror native dependencies; a compatible CUDA compiler is required.');
                return !!py && existsSync(builder) && spawnSync(py, [builder], {
                    cwd: nodePath, stdio: 'inherit', windowsHide: true,
                }).status === 0;
            },
            buildError: () => log('X', 'WorldMirror native dependencies failed. Review its CUDA/compiler requirements and retry this optional bundle.'),
            async inspect(requirement) {
                const status = await inspectManagedNode(MANAGED_SOURCE_ROOT, comfyDir, requirement);
                if (status.status !== 'ready') log('X', `${node.name}: ${status.reason || status.status}`);
                return status.status === 'ready';
            },
        });
        requiredFailure ||= failed;
    }

    // Confirm Umbra-Nodes exists in ComfyUI custom_nodes.
    const umbraNodesPath = join(nodesDir, 'Umbra-Nodes');
    const bundleReady = hasUmbraNodesPayload(umbraNodesPath);
    if (bundleReady) {
        log(`${c.green}OK${c.reset}`, 'Umbra-Nodes detected');
    } else {
        log(`${c.red}X${c.reset}`, 'Umbra-Nodes installation failed');
    }

    if (nodesFailed(targeted, bundleReady, umbraAnimaCpuReady, requiredFailure)) {
        return failWithVerify(
            'comfy-required-nodes-failed',
            'One or more required ComfyUI custom nodes failed to install.',
            [`ComfyUI path: ${comfyDir}`],
            ['Review the node requirement error above, then retry the ComfyUI custom nodes action.']
        );
    }
    return true;
}

function installUmbraUiSupportModels(comfyDir: string): boolean {
    if (process.env.UMBRA_SKIP_UMBRA_UI_MODELS === '1') {
        log('->', 'Umbra UI support model installation skipped by environment setting');
        return true;
    }

    const scriptCandidates = [
        join(ROOT_DIR, 'scripts', 'download-umbra-ui-models.mjs'),
        join(ROOT_DIR, 'resources', 'app', 'scripts', 'download-umbra-ui-models.mjs')
    ];
    const scriptPath = scriptCandidates.find((candidate) => existsSync(candidate)) ?? scriptCandidates[0];
    if (!existsSync(scriptPath)) {
        return failWithVerify(
            'umbra-ui-model-installer-missing',
            'Umbra UI support model installer is missing.',
            scriptCandidates.map((candidate) => `Expected script: ${candidate}`),
            ['Repair or update Umbra Studio, then retry ComfyUI setup.']
        );
    }

    console.log(`\n${c.cyan}--- Installing Umbra UI Core Support Models ---${c.reset}`);
    const result = spawnSync(process.execPath, [
        scriptPath,
        '--profile', 'core',
        '--comfy-root', comfyDir,
    ], {
        cwd: ROOT_DIR,
        stdio: 'inherit',
    });
    if (result.status !== 0) {
        return failWithVerify(
            'umbra-ui-model-install-failed',
            'Umbra UI core support models failed to install or verify.',
            [`ComfyUI path: ${comfyDir}`, `Manifest: ${join(ROOT_DIR, 'defaults', 'UmbraUI', 'model-manifest.json')}`],
            [
                'Check the download error above and retry ComfyUI setup.',
                'Portable builds can also run Install-Umbra-UI-Models.bat or install-umbra-ui-models.sh.'
            ]
        );
    }
    return true;
}

function removeLegacyToolRootShortcuts() {
    for (const name of ['ComfyUI-Models', 'ComfyUI-Output', 'ComfyUI-Nodes']) {
        const shortcutPath = join(ROOT_DIR, name);
        try {
            if (lstatSync(shortcutPath).isSymbolicLink()) {
                unlinkSync(shortcutPath);
                log(`${c.green}OK${c.reset}`, `Removed legacy root shortcut: ${name}`);
            }
        } catch {
            // Missing entries and real directories are intentionally left alone.
        }
    }
}

// ============================================
// MAIN PROCESS
// ============================================


async function processTool(key: keyof typeof CONFIG, autoInstall = false, nonInteractive = false, coreOnly = false, update = false): Promise<boolean> {
    const cfg = CONFIG[key];
    let toolDir = findToolPath(cfg.search);
    const plan = await planToolInstall(ROOT_DIR, {
        name: cfg.id, update, present: !!toolDir, repository: !!cfg.repo,
        checkout: !!(toolDir && cfg.repo && hasValidGitCheckout(toolDir)),
        automatic: autoInstall, nonInteractive, coreOnly,
    });
    if (update && !toolDir) log(c.yellow + '!' + c.reset, cfg.name + ' is not installed; installing now...');
    if (!plan.updating) console.log('\n' + c.cyan + '--- Processing ' + cfg.name + ' ---' + c.reset);
    if (!toolDir) {
        if (plan.prompt) {
            if (!await confirmed('  ' + cfg.name + ' is not installed. Install? [y/N]: ')) {
                log('->', 'Skipping installation.');
                return true;
            }
        }
        log('->', 'Installing...');
        toolDir = join(TOOLS_DIR, cfg.dir);
        mkdirSync(toolDir, { recursive: true });
    } else if (plan.clone) {
        log('->', cfg.name + ' source missing in existing folder. Downloading repository...');
    } else if (!plan.updating) {
        log('OK', 'Found at: ' + toolDir);
    }
    if (plan.clone && cfg.repo && !cloneRepo(cfg.repo, toolDir, cfg.branch)) {
        if (plan.updating) log(c.red + 'X' + c.reset, cfg.name + ' clone failed');
        return false;
    }
    if (plan.sync !== 'none' && cfg.repo && hasValidGitCheckout(toolDir)) {
        if (!ensureRepoSourceAndBranch(toolDir, cfg.repo, cfg.branch)) return false;
        if (plan.sync === 'check') await checkUpdates(toolDir, cfg.repo);
        if (plan.sync === 'pull') {
            log('->', 'Updating ' + cfg.name + '...');
            const pullCmd = cfg.branch ? `git pull --ff-only origin "${cfg.branch}"` : 'git pull --ff-only';
            const pullOk = pullRepoWithRecovery(toolDir, cfg.branch);
            if (!pullOk) {
                exitWithVerifyFailure(
                    `${key}-update-pull-failed`,
                    `${cfg.name} update failed during git pull.`,
                    [`Tool path: ${toolDir}`, `Command: ${pullCmd}`],
                    [
                        'Confirm no process is locking repository files, then retry.',
                        'Review Git ownership/access, branch divergence and local changes. Setup preserved the checkout; do not reinstall over local work.'
                    ]
                );
            }
            if (key === 'comfyui') {
                if (!refreshComfySubmodules(toolDir, 'update')) {
                    exitWithExistingVerifyFailure();
                }
            } else {
                runCmd('git submodule update --init --recursive', toolDir, true);
            }
        }
    }
    const setupOk = setupPythonEnv(toolDir, cfg.id);

    if (!setupOk) {
        log(c.red + 'X' + c.reset, cfg.name + ' setup failed');
        if (plan.updating) exitWithExistingVerifyFailure();
        return failWithVerify(
            'tool-setup-failed',
            cfg.name + ' setup failed verification.',
            ['Tool path: ' + toolDir],
            ['Review the install logs above and retry.'],
            false
        );
    }

    if (plan.finish !== 'toolkit') {
        if (!await refreshComfyPinnedPackages(toolDir)) return false;
        if (plan.finish === 'comfy') {
            if (!await installComfyNodes(toolDir)) return false;
            if (!installUmbraUiSupportModels(toolDir)) return false;
        }
    } else {
        ensureAIToolkitDatasetsLink(toolDir);
        if (!setupAIToolkitUI(toolDir)) return false;
    }

    log(c.green + 'OK' + c.reset, cfg.name + (plan.updating ? ' updated' : ' is ready'));
    return true;
}

async function repairManagedComfyCore(): Promise<void> {
    const cfg = CONFIG.comfyui;
    const toolDir = ownedPath(ROOT_DIR, 'Tools', cfg.dir);
    let status = await inspectManagedRequirements(MANAGED_SOURCE_ROOT, ROOT_DIR);
    const minimum = status.comfyui.minimumRequired;
    const present = existsSync(toolDir);
    const step = await planCoreRepair(ROOT_DIR, !!minimum, present, !!minimum && present && isComfyInstallScaffold(toolDir),
        !!minimum && !present && !!findToolPath(cfg.search));
    if (step === 'unreviewed') throw new Error('This build does not declare a reviewed ComfyUI core version.');
    if (step === 'alternate') throw new Error('A differently named ComfyUI installation exists. It was preserved; review its managed path before repairing.');
    if (step === 'install') {
        const originalBranch = cfg.branch;
        try {
            cfg.branch = `v${minimum}`;
            if (!await processTool('comfyui', true, true, true)) exitWithExistingVerifyFailure();
        } finally { cfg.branch = originalBranch; }
        status = await inspectManagedRequirements(MANAGED_SOURCE_ROOT, ROOT_DIR);
    }
    if (!isOwnGitCheckout(toolDir)) throw new Error('Existing ComfyUI is not an independent managed Git checkout. Its files were preserved.');
    repairManagedComfyCheckout(toolDir, cfg.repo, status.comfyui.version, minimum, {
        minimumCommits: status.comfyui.minimumCommits, log: (message) => log('->', message),
    });
    // Keep already-newer source and use its own pinned requirements. No reset, forced checkout or branch rewrite.
    if (!setupPythonEnv(toolDir, cfg.id) || !await refreshComfyPinnedPackages(toolDir)) exitWithExistingVerifyFailure();
}

async function setComfyUIVersion(ref: string) {
    const targetRef = String(ref || '').trim();
    const refStatus = versionRef(targetRef);
    if (refStatus === 'missing') {
        exitWithVerifyFailure(
            'missing-version-ref',
            'No ComfyUI version reference was provided.',
            ['Expected a git tag/branch/commit reference.'],
            ['Select a version in settings and retry.']
        );
    }

    if (refStatus === 'invalid') {
        exitWithVerifyFailure(
            'invalid-version-ref',
            'Invalid ComfyUI version reference.',
            [`Reference: ${targetRef}`],
            ['Use a valid git ref (letters, numbers, dot, slash, dash, underscore).']
        );
    }

    const cfg = CONFIG.comfyui;
    let toolDir = findToolPath(cfg.search);
    if (!toolDir) {
        toolDir = join(TOOLS_DIR, cfg.dir);
        ensureDir(toolDir);
        log('->', 'ComfyUI is not installed. Installing selected version from scratch...');
    }
    if (!cfg.repo) {
        exitWithVerifyFailure(
            'comfyui-repo-missing',
            'ComfyUI repository configuration is missing.',
            [`Tool path: ${toolDir}`],
            ['Reinstall or repair Umbra Studio tool configuration and retry.']
        );
    }

    const confirmed = confirmedToolPath(ROOT_DIR, toolDir);
    const resolvesToCommit = (cwd: string) => toolRevisionIsCommit(targetRef, args =>
        spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, shell: false }));
    if (hasValidGitCheckout(toolDir)) {
        configureGitRepoForPortableUpdates(toolDir);
        log('->', 'Fetching ComfyUI references...');
        runCmd('git fetch --tags --force --prune origin', toolDir, true);
        if (!resolvesToCommit(confirmed())) {
            exitWithVerifyFailure(
                'comfyui-version-not-found',
                'Requested ComfyUI version reference was not found.',
                [`Reference: ${targetRef}`],
                ['Refresh version list and choose a valid version.']
            );
        }
    } else {
        log('->', 'ComfyUI git metadata missing. Will validate target ref after clean clone.');
    }

    const releaseVersion = /^v(\d+\.\d+\.\d+)$/.exec(targetRef)?.[1];
    const owned = !!releaseVersion && isOwnGitCheckout(confirmed());
    if (releaseVersion && owned) {
        const installedVersion = (await inspectManagedRequirements(MANAGED_SOURCE_ROOT, ROOT_DIR)).comfyui.version;
        if (retainComfyEnvironment(!!releaseVersion, owned, !!installedVersion && compareUmbraVersions(releaseVersion, installedVersion) > 0)) {
            // Official stable releases may be on separate backport branches.
            // Verify the installed release and refuse edits/collisions rather than rebuilding its tools.
            repairManagedComfyCheckout(confirmed(), cfg.repo, installedVersion, releaseVersion, { log: (message) => log('->', message) });
            if (!refreshComfySubmodules(toolDir, 'release upgrade') || !setupPythonEnv(toolDir, cfg.id)
                || !await refreshComfyPinnedPackages(toolDir)) exitWithExistingVerifyFailure();
            log(`${c.green}OK${c.reset}`, `ComfyUI upgraded to ${targetRef}; existing custom nodes and Python environment retained.`);
            return;
        }
    }

    const repo = cfg.repo;
    try {
        const result = stageComfyVersion(ROOT_DIR, confirmed(), targetRef, {
            clone: path => {
                log('->', 'Cloning clean ComfyUI repository into staging...');
                return cloneRepo(repo, path, cfg.branch);
            },
            fetch: path => {
                log('->', 'Refreshing ComfyUI git references...');
                configureGitRepoForPortableUpdates(path);
                runCmd('git fetch --tags --force --prune origin', path, true);
            },
            resolve: resolvesToCommit,
            checkout: path => {
                log('->', 'Checking out ' + targetRef + '...');
                return spawnSync('git', ['checkout', '-f', targetRef, '--'], {
                    cwd: path, stdio: 'inherit', windowsHide: true, shell: false
                }).status === 0;
            },
            submodules: path => refreshComfySubmodules(path, 'version switch')
        });
        if (result.moved.length) log('OK', 'Restored preserved user data: ' + result.moved.join(', '));
        log('!', 'Previous checkout retained for recovery, including any custom files: ' + result.previous +
            '. It occupies disk space until you review and remove it.');
    } catch (error) {
        exitWithVerifyFailure(
            'comfyui-version-switch-failed',
            'ComfyUI version switch failed during clean source rebuild.',
            ['Reference: ' + targetRef, error instanceof Error ? error.message : String(error)],
            ['Review the retained files before retrying.', 'Retry with another version or run update-comfyui.']
        );
    }

    const setupOk = setupPythonEnv(toolDir, cfg.id);
    if (!setupOk) {
        log(c.red + 'X' + c.reset, 'ComfyUI setup failed after version switch');
        exitWithExistingVerifyFailure();
    }

    if (!await refreshComfyPinnedPackages(toolDir)) {
        log(c.red + 'X' + c.reset, 'ComfyUI pinned package refresh failed after version switch');
        exitWithExistingVerifyFailure();
    }

    if (!await installComfyNodes(toolDir)) {
        exitWithExistingVerifyFailure();
    }
    if (!installUmbraUiSupportModels(toolDir)) {
        exitWithExistingVerifyFailure();
    }
    const currentCommit = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {
        cwd: toolDir,
        encoding: 'utf-8'
    });
    const resolvedCommit = currentCommit.status === 0 ? currentCommit.stdout.trim() : '';
    log(`${c.green}OK${c.reset}`, `ComfyUI switched to ${targetRef}${resolvedCommit ? ` (${resolvedCommit})` : ''}`);
}

function existingRuntime(key: keyof typeof CONFIG) {
    const cfg = CONFIG[key];
    const path = findToolPath(cfg.search);
    const runtime = maintenanceRuntime(path, getVenvPython, key === 'aitoolkit');
    if (runtime.failure) {
        const missing = runtime.failure === 'tool';
        log(c.red + 'X' + c.reset, cfg.name + (missing ? '' : ' venv') + ' not found. Install it first.');
        exitWithVerifyFailure(runtime.failure + '-not-found',
            cfg.name + (missing ? ' is not installed.' : ' virtual environment is missing.'),
            [missing ? 'Expected tool directory under: ' + TOOLS_DIR : 'Tool path: ' + path],
            ['Run install action for this tool first.']);
    }
    return runtime;
}

function updatePyTorchForTool(key: keyof typeof CONFIG) {
    const cfg = CONFIG[key];
    const { toolDir, py, toolkit } = existingRuntime(key);
    if (!ensureVenvPip(py, toolDir, cfg.name)) {
        exitWithExistingVerifyFailure();
    }

    const beforeTorch = getInstalledTorchInfo(py);
    if (beforeTorch) log('->', `Before maintenance: torch ${beforeTorch.version} (CUDA ${beforeTorch.cuda})`);
    if (toolkit) {
        updateAIToolkitTorchStack(toolDir, py, GPU_NAME, (line) => log('->', line));
        const afterTorch = getInstalledTorchInfo(py);
        log('OK', afterTorch?.version === beforeTorch?.version && afterTorch?.cuda === beforeTorch?.cuda
            ? 'AI Toolkit already uses its reviewed PyTorch stack; no version change.' : `AI Toolkit now uses torch ${afterTorch?.version || 'unverified'} (CUDA ${afterTorch?.cuda || 'unverified'})`);
        return;
    }
    log('->', `Updating ${cfg.name} to latest available PyTorch...`);
    if (!upgradePyTorchPackages(py, toolDir)) {
        log(`${c.red}X${c.reset}`, 'PyTorch update failed');
        exitWithVerifyFailure(
            'pytorch-update-failed',
            `Failed to update PyTorch for ${cfg.name}.`,
            [`Tool path: ${toolDir}`],
            ['Check network access and rerun update.']
        );
    }
    const torchInfo = getInstalledTorchInfo(py);
    if (torchInfo) {
        log(`${c.green}OK${c.reset}`, `Now using torch ${torchInfo.version} (CUDA ${torchInfo.cuda})`);
    }
    if (!torchInfo) exitWithVerifyFailure('pytorch-verify-failed', 'Updated PyTorch could not be imported.', [], ['Review the package log before launching ComfyUI.']);
    const verify = spawnSync(py, ['-c', "import torch,torchvision,torchaudio; " + (GPU_NAME ? "assert torch.cuda.is_available(); x=torch.ones(1,device='cuda'); assert float((x+x).cpu()[0])==2; " : '') + "print('TORCH_STACK_OK')"], { cwd: toolDir, encoding: 'utf8', windowsHide: true, timeout: 90000 });
    if (verify.status !== 0) exitWithVerifyFailure('pytorch-runtime-verify-failed', 'PyTorch package installation completed but its selected runtime failed verification.', [String(verify.stderr || verify.error || '').slice(-2000)], ['Review the runtime/CUDA error before launching ComfyUI.']);
    log(`${c.green}OK${c.reset}`, torchInfo?.version === beforeTorch?.version && torchInfo?.cuda === beforeTorch?.cuda
        ? `${cfg.name} already uses the available PyTorch stack; no version change.` : `${cfg.name} PyTorch stack updated`);
}

function sageTritonForEnvironment(py: string, toolDir: string, torchVersion: string): string {
    let pin = '';
    if (process.platform === 'linux') {
        const result = spawnSync(py, ['-I', '-c', "import importlib.metadata as m\ntry:\n from packaging.requirements import Requirement\nexcept ImportError:\n from pip._vendor.packaging.requirements import Requirement\npins=[r.name+str(r.specifier) for text in m.requires('torch') or [] for r in [Requirement(text)] if r.name=='triton' and (not r.marker or r.marker.evaluate())]\nassert len(pins)==1\nprint(pins[0])"], { cwd: toolDir, encoding: 'utf8', windowsHide: true, timeout: 5000 });
        if (result.status !== 0) throw new Error('Torch\'s Triton metadata could not be verified. Existing packages were preserved.');
        pin = result.stdout.trim();
    }
    return reviewedSageTriton(torchVersion, process.platform, pin);
}

async function installSageAttentionForComfyUIEnhanced() {
    if (!IS_WINDOWS && !process.env.CXX?.trim()) {
        for (const compiler of ['g++', 'clang++']) {
            if (spawnSync(compiler, ['--version'], { stdio: 'ignore' }).status === 0) {
                process.env.CXX = compiler;
                log('->', `Using available C++ compiler: ${compiler}`);
                break;
            }
        }
    }
    const { toolDir, py } = existingRuntime('comfyui');
    const installedTorch = getInstalledTorchInfo(py);
    if (!installedTorch || installedTorch.cuda === 'cpu') throw new Error('SageAttention requires an installed CUDA PyTorch stack. Existing packages were preserved.');
    const tritonSpec = sageTritonForEnvironment(py, toolDir, installedTorch.version);
    log('->', `Retaining torch ${installedTorch.version}; installing reviewed SageAttention 2.2.0 and ${tritonSpec}.`);

    if (!ensureVenvPip(py, toolDir, CONFIG.comfyui.name)) {
        exitWithExistingVerifyFailure();
    }

    log('->', 'Installing SageAttention prerequisites...');
    if (!runCmd(`"${py}" -m pip install --upgrade pip "setuptools<82" wheel packaging ninja`, toolDir)) {
        exitWithVerifyFailure(
            'sageattention-prereqs-failed',
            'Failed to install SageAttention prerequisites.',
            [`Tool path: ${toolDir}`],
            ['Check pip output above and retry install.']
        );
    }

    // Pip replaces Sage only after resolution succeeds; never uninstall a working copy first.

    const pythonVersion = spawnSync(py, ['-I', '-c', 'import sys; print(sys.version.split()[0])'], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
    if (pythonVersion.status !== 0) throw new Error('The managed Python version could not be verified before SageAttention installation.');
    // The pinned upstream recipe exposes append hooks but still defaults to C++17.
    // PyTorch 2.14 headers require C++20 for both host and CUDA compilation.
    if (sageCpp20(IS_WINDOWS, installedTorch.version)) {
        for (const key of ['CXX_APPEND_FLAGS', 'NVCC_APPEND_FLAGS']) {
            process.env[key] = `${process.env[key] || ''} -std=c++20`.trim();
        }
        log('->', 'Using C++20 required by the installed PyTorch headers.');
    }
    const artifact = IS_WINDOWS ? reviewedSageWindowsArtifact(installedTorch.version, installedTorch.cuda, pythonVersion.stdout.trim()) : null;
    let wheel = '';
    if (artifact) {
        wheel = ownedPath(ROOT_DIR, 'User', 'Cache', 'SageAttention', artifact.filename);
        mkdirSync(dirname(wheel), { recursive: true });
        log('->', 'Downloading reviewed Windows SageAttention stable-ABI wheel; retaining the installed PyTorch stack.');
        await downloadPinnedRuntime(artifact, wheel, line => log('->', line));
    }
    const recipes = {
        wheel: `"${py}" -m pip install --upgrade --no-deps "${wheel}"`,
        source: `"${py}" -m pip install --upgrade --no-cache-dir --no-build-isolation ${REVIEWED_SAGE_SOURCE}`,
        package: `"${py}" -m pip install --upgrade --pre --no-cache-dir "sageattention==2.2.0"`,
    };
    let lastInstallFailure = '';
    const installed = installSage(!!wheel, recipe => {
        const cmd = recipes[recipe];
        log('->', `Trying: ${cmd}`);
        const result = runCmdCapture(cmd, toolDir, IS_WINDOWS);
        if (result.stdout.trim()) process.stdout.write(result.stdout);
        if (result.stderr.trim()) process.stderr.write(result.stderr);
        if (!result.ok) lastInstallFailure = (result.stdout + '\n' + result.stderr).trim();
        return result.ok;
    });

    if (!installed) {
        const diag = getSageInstallDiagnostics(py, toolDir);
        const details = [
            `Tool path: ${toolDir}`,
            `Detected torch CUDA: ${diag.torchCuda}`,
            `Detected local CUDA toolkit: ${diag.cudaToolkit}`,
            ...(IS_WINDOWS ? [
                `MSVC compiler (cl.exe) available in current shell: ${diag.clAvailable ? 'yes' : 'no'}`,
                `MSVC compiler (cl.exe) available via VsDevCmd: ${diag.clAvailableViaVsDevCmd ? 'yes' : 'no'}`,
                `VsDevCmd path: ${diag.vsDevCmdPath}`
            ] : [`C++ compiler: ${process.env.CXX || 'not configured'}`])
        ];
        if (cudaMismatch(diag.torchCuda, diag.cudaToolkit)) details.push('Detected CUDA toolkit and torch CUDA do not match.');
        if (lastInstallFailure) details.push(`Last install error: ${lastInstallFailure.split('\n').slice(-8).join(' | ')}`);
        exitWithVerifyFailure(
            'sageattention-install-failed',
            'Failed to install SageAttention package.',
            details,
            [
                IS_WINDOWS ? 'Ensure Visual Studio Build Tools (Desktop C++) are installed so cl.exe is available.' : 'Install a supported C++ compiler and CUDA development toolkit, then retry.',
                'Align local CUDA toolkit with the CUDA version used by ComfyUI torch (for example cu130 torch expects CUDA 13.x toolkit).',
                'Then rerun Install SageAttention.'
            ]
        );
    }

    const tritonCommand = '"' + py + '" -m pip install --upgrade "' + tritonSpec + '"';
    log('->', 'Trying Triton runtime: ' + tritonCommand);
    if (!runCmdAllowFailure(tritonCommand, toolDir)) {
        exitWithVerifyFailure(
            'sageattention-triton-install-failed',
            'Failed to install Triton runtime required by SageAttention.',
            [`Tool path: ${toolDir}`, `Platform: ${process.platform}`],
            [
                'Retry the action with internet access.',
                'On Windows, ensure triton-windows wheel is available for your Python version.'
            ]
        );
    }

    const verifyResult = spawnSync(py, [
        '-c',
        "import importlib.metadata as md; from sageattention import core as c; required=('per_thread_int8_triton','per_warp_int8_cuda','per_block_int8_triton','per_channel_fp8','get_cuda_arch_versions','attn_false'); missing=[name for name in required if not hasattr(c, name)]; archs = c.get_cuda_arch_versions() if hasattr(c, 'get_cuda_arch_versions') else None; print('SAGE_VERSION=' + md.version('sageattention')); print('SAGE_MISSING=' + ','.join(missing)); print('SAGE_ARCHS=' + str(archs)); print('SAGEATTENTION_LTX2_OK' if (not missing and archs is not None) else 'SAGEATTENTION_LTX2_NOT_READY')"
    ], {
        cwd: toolDir,
        encoding: 'utf-8',
        shell: false,
        timeout: 45000,
    });
    const verifyOutput = `${verifyResult.stdout || ''}\n${verifyResult.stderr || ''}`.trim();
    if (verifyOutput) log('->', verifyOutput);
    if (!verifiedSage(verifyResult.status, verifyResult.stdout || '')) {
        exitWithVerifyFailure(
            'sageattention-verify-failed',
            'SageAttention installed but does not satisfy LTX2 requirements.',
            [`Tool path: ${toolDir}`, verifyOutput || 'No verification output captured.'],
            [
                'Re-run install SageAttention action to retry latest upstream source build.',
                'Confirm the managed ComfyUI Python, CUDA-compatible torch, and triton runtime are available in ComfyUI venv.'
            ]
        );
    }

    log(`${c.green}OK${c.reset}`, 'SageAttention dependencies installed for ComfyUI');
    log('->', 'Restart ComfyUI to apply SageAttention runtime changes.');
}

function requiredComfyPath(title: string, migrate = false) {
    return findToolPath(CONFIG.comfyui.search) ?? exitWithVerifyFailure(
        'comfyui-not-found', title, ['Expected directory under: ' + TOOLS_DIR],
        [migrate ? 'Install or migrate ComfyUI first.' : 'Install ComfyUI first.']
    );
}

async function main() {
    console.log(`\n${c.cyan}+------------------------------------------------+${c.reset}`);
    console.log(`${c.cyan}|${c.reset}  ${c.bold}Umbra Studio - Universal Setup${c.reset}                  ${c.cyan}|${c.reset}`);
    console.log(`${c.cyan}+------------------------------------------------+${c.reset}\n`);

    const plan = await planToolCommand(ROOT_DIR, process.argv[2]);
    let currentComfy: string | null = null;
    for (const step of setupSequence(plan)) switch (step) {
        case SetupStep.Fizgig: {
            const release = joinToolMaintenance(ROOT_DIR, 'fizgig');
            try { await assertFizgigStopped(ROOT_DIR); await installFizgig(ROOT_DIR, line => log('->', line)); console.log('UMBRA_VERIFY_OK|setup-tools'); } finally { release(); }
            return;
        }
        case SetupStep.ToolkitIdle:
            await assertAIToolkitStopped(ROOT_DIR);
            break;
        case SetupStep.ComfyIdle: {
            const settingsFile = join(ROOT_DIR, 'User', 'Config', 'settings.json');
            const settings = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, 'utf8').replace(/^\uFEFF/, '')) : {};
            const port = Number(process.env.UMBRA_PORT || settings.servers?.umbra?.port || 8212);
            await assertManagedDependencyRepairIdle({ runtimeRoot: ROOT_DIR, origin: `http://127.0.0.1:${port}` });
            break;
        }
        case SetupStep.Git:
            await ensureSetupGit(ROOT_DIR, (line) => log('->', line));
            break;
        case SetupStep.Preflight:
            if (!runPlatformPreflight()) exitWithExistingVerifyFailure();
            break;
        case SetupStep.ComfyPython:
            COMFY_PYTHON = await ensureComfyPython(ROOT_DIR, line => log('->', line));
            break;
        case SetupStep.ToolkitPython:
            AITOOLKIT_PYTHON = await ensureAIToolkitPython(ROOT_DIR, line => log('->', line));
            break;
        case SetupStep.HelperPython:
            if (!findPython311Runtime()) exitWithExistingVerifyFailure();
            log(`${c.green}OK${c.reset}`, `Using Python 3.11 (${PYTHON_VERSION}): ${PYTHON_CMD}`);
            break;
        case SetupStep.GPU:
            detectGPU();
            if (GPU_NAME) {
                log(`${c.green}OK${c.reset}`, `Detected GPU: ${GPU_NAME}`);
                if (isBlackwellGPU()) {
                    log('->', 'Blackwell GPU detected - will use CUDA 13.0');
                }
            }
            break;
        case SetupStep.Tools:
            if (!existsSync(TOOLS_DIR)) mkdirSync(TOOLS_DIR);
            removeLegacyToolRootShortcuts();
            break;
        case SetupStep.Helpers:
            if (!setupUmbraPythonHelpersVenv()) exitWithExistingVerifyFailure();
            break;
        case SetupStep.Comfy:
        case SetupStep.Toolkit:
        case SetupStep.Prompt: {
            const tool = step === SetupStep.Toolkit ? 'aitoolkit' : 'comfyui';
            const automatic = step !== SetupStep.Prompt;
            if (!await processTool(tool, automatic, automatic)) exitWithExistingVerifyFailure();
            break;
        }
        case SetupStep.Shortcuts:
            throw new Error('The shortcuts action was removed. Use Umbra to manage ComfyUI models, output, and nodes.');
        case SetupStep.Umbra: {
            const comfyDir = requiredComfyPath('ComfyUI install not found for Umbra-Nodes setup.', true);
            const nodesDir = join(comfyDir, 'custom_nodes');
            if (!syncUmbraNodesToComfy(nodesDir) || !syncUmbraAnimaCpuNode(nodesDir)) {
                exitWithVerifyFailure(
                    'umbra-nodes-sync-failed',
                    'Umbra custom nodes could not be installed from the public repository.',
                    [`Target directory: ${nodesDir}`],
                    ['Check the setup log and retry ComfyUI custom-node setup.']
                );
            }
            break;
        }
        case SetupStep.Nodes: {
            currentComfy = requiredComfyPath('ComfyUI install not found for custom node setup.');
            if (!await installComfyNodes(currentComfy)) exitWithExistingVerifyFailure();
            break;
        }
        case SetupStep.Node:
        case SetupStep.H3: {
            const nodeName = step === SetupStep.H3 ? 'ComfyUI-DaSiWa-Nodes' : String(process.argv[3] || '');
            if (!COMFY_NODES.some((node) => node.name === nodeName)) {
                exitWithVerifyFailure(
                    'unsupported-custom-node',
                    'The requested managed custom node is not in Umbra Studio setup.',
                    [`Node: ${nodeName}`],
                    ['Update Umbra Studio before retrying this dependency.']
                );
            }
            const comfyDir = requiredComfyPath('ComfyUI must be installed before custom nodes.');
            if (!await installComfyNodes(comfyDir, [nodeName])) exitWithExistingVerifyFailure();
            break;
        }
        case SetupStep.Models: {
            const comfyDir = currentComfy ?? requiredComfyPath('ComfyUI must be installed before Umbra UI support models.');
            if (!installUmbraUiSupportModels(comfyDir)) exitWithExistingVerifyFailure();
            break;
        }
        case SetupStep.MigrateComfy: await migrateComfyPython(); break;
        case SetupStep.UpdateComfy:
        case SetupStep.UpdateToolkit: {
            const tool = step === SetupStep.UpdateComfy ? 'comfyui' : 'aitoolkit';
            if (!await processTool(tool, true, true, false, true)) exitWithExistingVerifyFailure();
            break;
        }
        case SetupStep.BackgroundOnly: await repairBackgroundPackages(true); break;
        case SetupStep.ManagedComfy: await repairManagedComfyCore(); break;
        case SetupStep.MigrateToolkit: await migrateAIToolkitPython(); break;
        case SetupStep.Version: await setComfyUIVersion(String(process.argv[3] || '').trim()); break;
        case SetupStep.TorchComfy: updatePyTorchForTool('comfyui'); break;
        case SetupStep.TorchToolkit: updatePyTorchForTool('aitoolkit'); break;
        case SetupStep.Sage: await installSageAttentionForComfyUIEnhanced(); break;
        case SetupStep.Background: await repairBackgroundPackages(); break;
        case SetupStep.Finish:
            if (VERIFY_FAILURE) exitWithExistingVerifyFailure();
            console.log('UMBRA_VERIFY_OK|setup-tools');
            console.log(`\n${c.green}All operations complete!${c.reset}\n`);
            return;
    }
}

async function migrateComfyPython(): Promise<void> {
    const release = joinToolMaintenance(ROOT_DIR, 'comfyui');
    try { await rebuildComfyPython(); } finally { release(); }
}

async function rebuildComfyPython(): Promise<void> {
    if (process.env.PIP_CONSTRAINT?.trim()) throw new Error('Python migration requires a fresh dependency resolution. Review custom PIP_CONSTRAINT before retrying.');
    const comfy = ownedPath(ROOT_DIR, 'Tools', 'ComfyUI');
    const current = inspectComfyPython(comfy);
    if (current.environment !== 'venv') throw new Error('Python upgrade requires the managed ComfyUI venv. Alternate environments were preserved.');
    const settingsFile = join(ROOT_DIR, 'User', 'Config', 'settings.json');
    const settings = existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, 'utf8')) : {};
    const port = Number(process.env.UMBRA_PORT || settings.servers?.umbra?.port || 8212);
    const assertIdle = () => assertManagedDependencyRepairIdle({ runtimeRoot: ROOT_DIR, origin: `http://127.0.0.1:${port}` });
    await assertIdle();
    const nodesRoot = ownedPath(ROOT_DIR, 'Tools', 'ComfyUI', 'custom_nodes');
    const nodeEntries = existsSync(nodesRoot) ? readdirSync(nodesRoot, { withFileTypes: true }) : [];
    const nodes = migrationNodes(nodeEntries)
        .map(entry => ({ name: entry.name, path: ownedPath(ROOT_DIR, 'Tools', 'ComfyUI', 'custom_nodes', entry.name) }));
    // Read only known optional accelerators; never replay arbitrary pip freeze/VCS URLs.
    const packages = comfyPackageRoots(ROOT_DIR);
    const optionalProbe = spawnSync(COMFY_PYTHON, ['-I', '-c', "import importlib.metadata as m,json,sys; names=('sageattention','triton','triton-windows','xformers','flash-attn'); print(json.dumps([[d.metadata['Name'],d.version] for d in m.distributions(path=sys.argv[1:]) if d.metadata['Name'].lower().replace('_','-') in names]))", ...packages],
        { encoding: 'utf8', windowsHide: true, timeout: 10_000 });
    if (optionalProbe.status !== 0) throw new Error('Existing attention packages could not be inspected; upgrade held.');
    const optional = migrationPackages(JSON.parse(optionalProbe.stdout));
    const markers = ['.torch_installed', '.requirements_installed', ...nodes.map(node => `custom_nodes/${node.name}/.umbra-requirements-installed`)];
    await upgradeComfyPython(ROOT_DIR, markers, {
        assertIdle, log: (line) => log('->', line),
        rebuild: async (environment) => {
            const create = spawnSync(COMFY_PYTHON, ['-m', 'venv', environment], { stdio: 'inherit', windowsHide: true });
            if (create.status !== 0) throw new Error('Python 3.13 virtual environment creation failed.');
            if (!setupPythonEnv(comfy, 'comfyui') || !await refreshComfyPinnedPackages(comfy)) throw new Error('ComfyUI Python dependencies failed to install.');
            const constraint = await prepareComfyRebuildBackgroundPackages(MANAGED_SOURCE_ROOT, ROOT_DIR,
                nodes.map(node => join(node.path, 'requirements.txt')).filter(existsSync), { assertIdle, log: (line) => log('->', line) });
            try {
                if (constraint) process.env.PIP_CONSTRAINT = pathToFileURL(constraint).href;
                for (const node of nodes) {
                    log('->', `Reinstalling Python requirements: ${node.name}`);
                    if (!installComfyNodeRequirements(comfy, node.path, node.name, true)) throw new Error(`Python 3.13 requirements failed for ${node.name}. Review that node's dependency error above; the old environment will be restored.`);
                }
                const python = getVenvPython(comfy)!;
                for (const [name, version] of optional.restore) {
                    await restoreComfyAttention(ROOT_DIR, python, name, version, (line) => log('->', line));
                }
                await repairBackgroundPackages();
            } finally { delete process.env.PIP_CONSTRAINT; }
        },
        verify: async () => {
            const python = getVenvPython(comfy)!;
            const script = "import sys,ssl,torch,torchvision,torchaudio,comfy.utils; assert sys.version_info[:2]==(3,13); print('PYTHON='+sys.version.split()[0]); print('TORCH='+torch.__version__); print('CUDA='+str(torch.version.cuda)); "
                + (GPU_NAME && /nvidia/i.test(GPU_NAME) ? "assert torch.cuda.is_available(), 'CUDA unavailable'; x=torch.ones(1,device='cuda'); assert float((x+x).cpu()[0])==2; " : '')
                + optional.imports.map(name => `__import__(${JSON.stringify(name)}); `).join('');
            const verify = spawnSync(python, ['-c', script], { cwd: comfy, stdio: 'inherit', windowsHide: true, timeout: 90_000 });
            if (verify.status !== 0) throw new Error('Python 3.13 / ComfyUI / CUDA / attention verification failed.');
            if (optional.sage) {
                const sage = spawnSync(python, ['-c', "import torch; from sageattention import sageattn; q=torch.randn(1,4,32,64,device='cuda',dtype=torch.float16); y=sageattn(q,q,q); torch.cuda.synchronize(); assert y.shape==q.shape and torch.isfinite(y).all(); print('SAGE_CUDA_OK')"],
                    { cwd: comfy, stdio: 'inherit', windowsHide: true, timeout: 120_000 });
                if (sage.status !== 0) throw new Error('SageAttention CUDA kernel verification failed.');
            }
            const check = spawnSync(python, ['-m', 'pip', 'check'], { cwd: comfy, stdio: 'inherit', windowsHide: true, timeout: 30_000 });
            if (check.status !== 0) throw new Error('Python 3.13 dependency consistency verification failed.');
        },
    });
}

async function repairBackgroundPackages(required = false): Promise<void> {
    const status = await inspectBackgroundRemovalCompatibility(ROOT_DIR);
    const plan = () => backgroundRepair(status.verified, required, backgroundCompatibilityNeedsAutomaticRepair(status),
        status.status, Boolean(process.env.PIP_CONSTRAINT));
    const action = plan();
    if (action === 'verified') return;
    if (action === 'optional') {
        log('->', `Optional background preprocessing: ${status.detail} Continuing the requested update without changing these packages.`);
        return;
    }
    if (action === 'held') throw new Error(status.detail);
    let servers: Record<string, any> = {};
    const settingsPath = join(ROOT_DIR, 'User', 'Config', 'settings.json');
    if (existsSync(settingsPath)) servers = JSON.parse(readFileSync(settingsPath, 'utf8')).servers || {};
    const port = Number(process.env.UMBRA_PORT || servers.umbra?.port || 8212);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('The managed Umbra port is unverified; background package repair is held.');
    const assertIdle = () => assertManagedDependencyRepairIdle({ runtimeRoot: ROOT_DIR, origin: `http://127.0.0.1:${port}` });
    await assertIdle();
    const policy = plan() !== 'prepare' ? null : await prepareManagedDependencyInstallPolicy(ROOT_DIR, readManagedToolRequirements(MANAGED_SOURCE_ROOT).flatMap((feature) => feature.runtimePackages || []));
    const prior = process.env.PIP_CONSTRAINT;
    if (policy) process.env.PIP_CONSTRAINT = pathToFileURL(policy.path).href;
    try {
        await repairBackgroundRemovalCompatibility(MANAGED_SOURCE_ROOT, ROOT_DIR, { assertIdle, log: (line) => log('->', line) });
    } finally {
        if (prior === undefined) delete process.env.PIP_CONSTRAINT;
        else process.env.PIP_CONSTRAINT = prior;
        policy?.cleanup();
    }
}

main().catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(err);
    setVerifyFailure(
        'unexpected-exception',
        'Installer crashed unexpectedly.',
        [message],
        ['Review the stack trace above and retry the operation.'],
        false
    );
    printVerifyFailureSummary();
    process.exit(1);
});

async function migrateAIToolkitPython(): Promise<void> {
    const release = joinToolMaintenance(ROOT_DIR, 'aitoolkit');
    try {
        if (process.env.PIP_CONSTRAINT?.trim()) throw new Error('Python migration requires a fresh dependency resolution; review PIP_CONSTRAINT.');
        const tool = ownedPath(ROOT_DIR, 'Tools', 'AI-Toolkit');
        const current = inspectAIToolkitPython(tool);
        if (current.environment !== 'venv') throw new Error('AI Toolkit migration requires the managed venv; alternate environments were preserved.');
        await upgradeComfyPython(ROOT_DIR, ['.torch_installed', '.requirements_installed'], {
            assertIdle: () => assertAIToolkitStopped(ROOT_DIR), log: (line) => log('->', line),
            rebuild: async environment => {
                const create = spawnSync(AITOOLKIT_PYTHON, ['-m', 'venv', environment], { stdio: 'inherit', windowsHide: true });
                if (create.status !== 0 || !setupPythonEnv(tool, 'aitoolkit')) throw new Error('AI Toolkit Python 3.12 dependency rebuild failed.');
            },
            verify: async () => { verifyAIToolkitPython(tool, getVenvPython(tool)!, GPU_NAME, (line) => log('->', line)); },
        }, 'AI-Toolkit');
    } finally { release(); }
}
