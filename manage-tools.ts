#!/usr/bin/env bun
/**
 * Umbra Studio - Interactive Tool Manager
 * 
 * Features:
 * - Install/uninstall tools
 * - Check for updates
 * - Update PyTorch/CUDA
 * - Launch Umbra Studio
 */

import { join } from 'path';
import { planCudaWheel, planManagerInventory, planManagerUpdates } from './backend/native/ToolMaintenance';
import { cudaManager, Inventory, managerChoice, managerMenu, managerNodeResult, managerPull, managerSelection,
    managerTarget, MenuAction, NodeChoice, Pull } from './updater/ManagedRepairPolicy';
import { confirmedToolPath } from './backend/native/ToolPathGuard';
import { planSetupNodes } from './backend/native/SetupPolicy';
import { existsSync, rmSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { execSync, spawnSync } from 'child_process';
import { installOrdinaryNodeRequirements } from './setup/OrdinaryNodeRequirements';
import { installDaSiWaRequirements } from './setup/DaSiWaRequirements';
import { ensureDaSiWaForgeComputePatch, removeDaSiWaForgeComputePatchForUpdate } from './setup/DaSiWaForgeCompute';
import { ensureUmbraHiresVaeScalePatch, removeUmbraHiresVaeScalePatchForUpdate } from './setup/UmbraHiresVaeScale';
import { CONFIG, c, confirmed, log, prompt } from './setup/ToolConsole';
import { selectedTool } from './setup/SetupFlow';

const COMFY_NODES_FILE = join(import.meta.dir, 'User', 'Config', 'comfy-nodes.json');

// ComfyUI Custom Nodes available for installation
const COMFY_NODES = [
    { name: 'ComfyUI-Manager', repo: 'https://github.com/ltdrdata/ComfyUI-Manager.git', desc: 'Essential node manager for ComfyUI', required: true },
    { name: 'ComfyUI-GGUF', repo: 'https://github.com/city96/ComfyUI-GGUF.git', desc: 'GGUF diffusion-model and text-encoder loading', required: true },
    { name: 'comfyui-tooling-nodes', repo: 'https://github.com/Acly/comfyui-tooling-nodes.git', desc: 'Bridge nodes for external editor workflows', required: true },
    { name: 'comfyui-inpaint-nodes', repo: 'https://github.com/Acly/comfyui-inpaint-nodes.git', desc: 'Inpainting and generative fill nodes', required: true },
    { name: 'comfyui_controlnet_aux', repo: 'https://github.com/Fannovel16/comfyui_controlnet_aux.git', desc: 'ControlNet preprocessing and live control workflows', required: true },
    { name: 'ComfyUI_IPAdapter_plus', repo: 'https://github.com/cubiq/ComfyUI_IPAdapter_plus.git', desc: 'IP-Adapter reference-image conditioning', required: true },
    { name: 'ComfyUI-Anima-LLLite', repo: 'https://github.com/kohya-ss/ComfyUI-Anima-LLLite.git', desc: 'Anima LLLite control and inpainting adapters', required: true },
    { name: 'ComfyUI-Anima-2.9B', repo: 'https://github.com/gazingstars123/ComfyUI-Anima-2.9B.git', desc: 'Required 40-layer loader patch for Anima 2.9B models', required: true },
    { name: 'ComfyUI-DaSiWa-Nodes', repo: 'https://github.com/darksidewalker/ComfyUI-DaSiWa-Nodes.git', desc: 'MiniMax H3 Director, Guide, and Prompt Forge' },
    { name: 'comfyui-anima-3-8B', repo: 'https://github.com/GumGum10/comfyui-anima-3-8B.git', desc: 'Anima 3.8B bundled v1.1 loader and Qwen3.5 prompt nodes' },
    { name: 'ComfyUI-Anima-3.8B-LoRA-Bridge', repo: 'https://github.com/Lakeside529/ComfyUI-Anima-3.8B-LoRA-Bridge.git', desc: 'Maps Anima Base and 2.9B LoRAs onto Anima 3.8B' },
    { name: 'ComfyUI-Inpaint-CropAndStitch', repo: 'https://github.com/lquesada/ComfyUI-Inpaint-CropAndStitch.git', desc: 'Crop and stitch nodes for inpainting workflows' },
    { name: 'ComfyUI_ComfyRoll_CustomNodes', repo: 'https://github.com/Suzie1/ComfyUI_Comfyroll_CustomNodes.git', desc: 'Animation and batch processing nodes' },
    { name: 'ComfyUI-Inspire-Pack', repo: 'https://github.com/ltdrdata/ComfyUI-Inspire-Pack.git', desc: 'Advanced prompt and regional control' },
    { name: 'ComfyUI-Impact-Pack', repo: 'https://github.com/ltdrdata/ComfyUI-Impact-Pack.git', desc: 'Detailer, face detection, and more' },
    { name: 'ComfyUI-Impact-Subpack', repo: 'https://github.com/ltdrdata/ComfyUI-Impact-Subpack.git', desc: 'Additional Impact Pack features' },
    { name: 'ComfyUI_UltimateSDUpscale', repo: 'https://github.com/ssitu/ComfyUI_UltimateSDUpscale.git', desc: 'Ultimate SD Upscale nodes for tiled upscaling workflows', required: true },
    { name: 'Nvidia_RTX_Nodes_ComfyUI', repo: 'https://github.com/Comfy-Org/Nvidia_RTX_Nodes_ComfyUI.git', desc: 'Official NVIDIA RTX video super resolution nodes', nvidiaOnly: true },
    { name: 'was-node-suite-comfyui', repo: 'https://github.com/WASasquatch/was-node-suite-comfyui.git', desc: 'Extensive utility node collection' },
    { name: 'ComfyUI-Custom-Scripts', repo: 'https://github.com/pythongosssss/ComfyUI-Custom-Scripts.git', desc: 'UI enhancements and workflow tools' }
];

interface ComfyNodesConfig {
    enabledNodes: string[];
}

function loadComfyNodesConfig(): ComfyNodesConfig {
    try {
        if (existsSync(COMFY_NODES_FILE)) {
            const stored = JSON.parse(readFileSync(COMFY_NODES_FILE, 'utf-8')) as Partial<ComfyNodesConfig>;
            return { enabledNodes: managerSelection(COMFY_NODES, NodeChoice.Back,
                Array.isArray(stored.enabledNodes) ? stored.enabledNodes : []) };
        }
    } catch { }
    // Default: all nodes enabled
    return { enabledNodes: managerSelection(COMFY_NODES, NodeChoice.All) };
}

function saveComfyNodesConfig(config: ComfyNodesConfig) {
    writeFileSync(COMFY_NODES_FILE, JSON.stringify(config, null, 2));
}

const ROOT_DIR = process.env.UMBRA_ROOT || import.meta.dir;
const TOOLS_DIR = join(ROOT_DIR, 'Tools');
const IS_WINDOWS = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';

function configureGitRepoForPortableUpdates(dir: string): void {
    if (!existsSync(join(dir, '.git'))) return;
    try {
        execSync('git config --local core.fsmonitor false', { cwd: dir, stdio: 'ignore' });
        execSync('git config --local core.untrackedCache false', { cwd: dir, stdio: 'ignore' });
    } catch { }
}

// GPU Info cache
let cachedGPUInfo: { name: string; vramMB: number } | null = null;

function getGPUInfo(): { name: string; vramMB: number } | null {
    if (cachedGPUInfo) return cachedGPUInfo;

    try {
        const result = spawnSync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { encoding: 'utf-8' });
        if (result.status === 0 && result.stdout.trim()) {
            const parts = result.stdout.trim().split(',').map(s => s.trim());
            cachedGPUInfo = {
                name: parts[0] || 'NVIDIA GPU',
                vramMB: parseInt(parts[1]) || 0
            };
            return cachedGPUInfo;
        }
    } catch { }
    return null;
}

function installComfyNodeRequirements(comfyPath: string, nodePath: string, nodeName: string, forceRequirements = false): boolean {
    const requirementsPath = join(nodePath, 'requirements.txt');
    if (!existsSync(requirementsPath)) return true;

    const venvPython = IS_WINDOWS
        ? join(comfyPath, 'venv', 'Scripts', 'python.exe')
        : join(comfyPath, 'venv', 'bin', 'python');
    if (!existsSync(venvPython)) {
        log(`${c.red}X${c.reset}`, `ComfyUI virtual environment is unavailable for ${nodeName}`);
        return false;
    }

    const markerPath = join(nodePath, '.umbra-requirements-installed');
    if (nodeName === 'ComfyUI-DaSiWa-Nodes') {
        return installDaSiWaRequirements(venvPython, requirementsPath, markerPath);
    }
    return installOrdinaryNodeRequirements(venvPython, comfyPath, requirementsPath, markerPath, nodeName,
        (message) => log('->', message), process.platform, forceRequirements);
}

async function managerInventory() {
    const tools = Object.entries(CONFIG);
    const names = existsSync(TOOLS_DIR)
        ? readdirSync(TOOLS_DIR, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)
        : [];
    const paths = await planManagerInventory(ROOT_DIR, names, tools.map(([, tool]) => tool.search));
    return tools.map(([id, tool], i) => ({ id, tool, path: paths[i] ? join(TOOLS_DIR, paths[i]!) : '' }));
}

async function confirmAction(question: string) {
    if (await confirmed(question)) return true;
    log('→', 'Cancelled');
    await prompt('\nPress Enter to continue...');
    return false;
}

function displayVersion(toolPath: string) {
    if (!toolPath) return '';
    if (existsSync(join(toolPath, '.git'))) {
        try { return execSync('git rev-parse --short HEAD', { cwd: toolPath, encoding: 'utf-8' }).trim(); }
        catch { /* A version is optional in the menu. */ }
    }
    return 'installed';
}

async function managerUpdates() {
    const rows = (await managerInventory()).filter(row =>
        managerTarget(Inventory.Checkout, row.path, !!row.path && existsSync(join(row.path, '.git'))));
    const checks = rows.map(row => confirmedToolPath(ROOT_DIR, row.path));
    const evidence = checks.map(check => {
        const cwd = check();
        try {
            configureGitRepoForPortableUpdates(cwd);
            execSync('git fetch', { cwd, stdio: 'ignore' });
            return execSync('git status -uno', { cwd, encoding: 'utf-8' });
        } catch { return null; }
    });
    const statuses = await planManagerUpdates(ROOT_DIR, evidence);
    return rows.map((row, i) => ({ ...row, check: checks[i], status: statuses[i] }));
}

// Main menu
async function showMenu() {
    console.clear();
    console.log(`\n${c.cyan}╔════════════════════════════════════════════════╗${c.reset}`);
    console.log(`${c.cyan}║${c.reset}  ${c.bold}Umbra Studio - Tool Manager${c.reset}                  ${c.cyan}║${c.reset}`);
    console.log(`${c.cyan}╚════════════════════════════════════════════════╝${c.reset}\n`);

    console.log(`${c.bold}Installed Tools:${c.reset}`);
    for (const { tool, path } of await managerInventory()) {
        const icon = path ? `${c.green}✓${c.reset}` : `${c.red}✗${c.reset}`;
        const hash = displayVersion(path);
        const version = hash ? `${c.dim}(${hash})${c.reset}` : '';
        console.log(`  ${icon} ${tool.name} ${version}`);
    }

    // Show VRAM warning for 8GB or less GPUs
    const gpu = getGPUInfo();
    if (gpu && gpu.vramMB <= 8192) {
        const vramGB = (gpu.vramMB / 1024).toFixed(1);
        console.log(`
${c.yellow}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${c.reset}
  ${c.yellow}⚠ Low VRAM Detected: ${gpu.name} (${vramGB}GB)${c.reset}

  For SDXL or models over 7GB, you may need to adjust
  settings in ComfyUI for best performance.

  ${c.bold}Config Files:${c.reset}
  ${c.cyan}ComfyUI:${c.reset} Keep native defaults for launch behavior
${c.yellow}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${c.reset}`);
    }

    console.log(`\n${c.bold}Options:${c.reset}`);
    console.log(`  ${c.cyan}[1]${c.reset} Install a tool`);
    console.log(`  ${c.cyan}[2]${c.reset} Uninstall a tool`);
    console.log(`  ${c.cyan}[3]${c.reset} Check for updates`);
    console.log(`  ${c.cyan}[4]${c.reset} Update tools (git pull)`);
    console.log(`  ${c.cyan}[5]${c.reset} Update PyTorch (latest CUDA)`);
    console.log(`  ${c.cyan}[6]${c.reset} Manage Custom Nodes ${c.dim}(ComfyUI)${c.reset}`);
    if (IS_LINUX) {
        console.log(`  ${c.cyan}[7]${c.reset} Launch Umbra Studio ${c.dim}(Webapp)${c.reset}`);
        console.log(`  ${c.cyan}[8]${c.reset} Update CUDA toolkit ${c.dim}(requires sudo)${c.reset}`);
        console.log(`  ${c.cyan}[0]${c.reset} Exit\n`);
    } else {
        console.log(`  ${c.cyan}[7]${c.reset} Launch Umbra Studio ${c.dim}(Webapp)${c.reset}`);
        console.log(`  ${c.cyan}[0]${c.reset} Exit\n`);
    }
}

async function chooseTool(install: boolean) {
    const filter = install ? Inventory.Missing : Inventory.Present;
    const title = install ? 'Available tools to install' : 'Installed tools';
    console.log('\n' + c.bold + title + ':' + c.reset);
    const choices = (await managerInventory()).filter(row => managerTarget(filter, row.path));
    if (!choices.length) {
        if (install) log(c.green + '✓' + c.reset, 'All tools are already installed');
        else log(c.yellow + '⚠' + c.reset, 'No tools are installed');
        await prompt('\nPress Enter to continue...');
        return;
    }
    choices.forEach(({ tool }, i) => {
        console.log('  ' + c.cyan + '[' + (i + 1) + ']' + c.reset + ' ' + tool.name);
    });
    console.log('  ' + c.cyan + '[0]' + c.reset + ' Cancel\n');
    return selectedTool(choices, await prompt(install ? 'Install which tool? ' : 'Uninstall which tool? '));
}

async function installTool() {
    const row = await chooseTool(true);
    if (!row) return;
    const { id: toolId, tool } = row;
    log('→', 'Installing ' + tool.name + '...');
    log('→', 'Running setup script...');

    try {
        execSync(`bun setup-tools.ts ${toolId}`, {
            cwd: ROOT_DIR,
            stdio: 'inherit'
        });
        log(`${c.green}✓${c.reset}`, 'Installation complete');
    } catch {
        log(`${c.red}✗${c.reset}`, 'Installation failed');
    }

    await prompt('\nPress Enter to continue...');
}

async function uninstallTool() {
    const row = await chooseTool(false);
    if (!row) return;
    const { tool, path } = row;
    const checkedPath = confirmedToolPath(ROOT_DIR, path);
    if (!await confirmAction(`${c.yellow}Delete ${tool.name} at ${JSON.stringify(path)}? [y/N]:${c.reset} `)) return;

    log('→', `Removing ${tool.name}...`);
    try {
        rmSync(checkedPath(), { recursive: true });
        log(`${c.green}✓${c.reset}`, `${tool.name} uninstalled`);
    } catch {
        log(`${c.red}✗${c.reset}`, 'Uninstall failed');
    }

    await prompt('\nPress Enter to continue...');
}

async function checkUpdates() {
    console.log(`\n${c.bold}Checking for updates...${c.reset}\n`);

    const updates = await managerUpdates();
    for (const { tool, status } of updates) {
        const icon = status === 'update available' ? `${c.yellow}↑${c.reset}` : `${c.green}✓${c.reset}`;
        console.log(`  ${icon} ${tool.name}: ${status}`);
    }

    if (updates.length === 0) {
        log(`${c.green}✓${c.reset}`, 'All tools are up to date');
    }

    await prompt('\nPress Enter to continue...');
}

async function updateTools() {
    console.log(`\n${c.bold}Updating tools...${c.reset}\n`);

    const needsUpdate = (await managerUpdates()).filter(row => managerTarget(Inventory.Update, row.path, false, row.status === 'update available'));

    if (needsUpdate.length === 0) {
        log(`${c.green}✓${c.reset}`, 'All tools are up to date');
        await prompt('\nPress Enter to continue...');
        return;
    }

    console.log(`Found ${needsUpdate.length} tool(s) with updates available.\n`);
    for (const row of needsUpdate) log('→', `${row.tool.name} at ${JSON.stringify(row.path)}`);
    if (!await confirmAction('Update all? [y/N]: ')) return;

    for (const { tool, check } of needsUpdate) {
        log('→', `Updating ${tool.name}...`);
        try {
            const toolPath = check();
            spawnSync('git', ['config', '--global', '--add', 'safe.directory', toolPath], { cwd: toolPath, stdio: 'ignore', shell: false });
            configureGitRepoForPortableUpdates(check());
            try {
                execSync('git pull --rebase --autostash', { cwd: check(), stdio: 'inherit' });
            } catch {
                execSync('git fetch --all --prune', { cwd: check(), stdio: 'inherit' });
                execSync('git pull --ff-only', { cwd: check(), stdio: 'inherit' });
            }
            if (tool.id === 'aitoolkit') {
                execSync('git submodule update --init --recursive', {
                    cwd: check(),
                    stdio: 'inherit'
                });
            }
            log(`${c.green}✓${c.reset}`, `${tool.name} updated`);
        } catch {
            log(`${c.red}✗${c.reset}`, `Failed to update ${tool.name}`);
        }
    }
    log(`${c.green}✓${c.reset}`, 'Tool updates complete');
    await prompt('\nPress Enter to continue...');
}

async function getLatestCUDAVersion(): Promise<string> {
    let html = '';
    try {
        html = await (await fetch('https://pytorch.org/')).text();
    } catch {
        log(`${c.yellow}⚠${c.reset}`, 'Could not fetch latest CUDA version, using cu121');
    }
    return planCudaWheel(ROOT_DIR, html);
}

async function updatePyTorch() {
    console.log(`\n${c.cyan}⚡ PyTorch Update${c.reset}\n`);
    console.log('This will update PyTorch to the latest version with CUDA support.');
    const targets = (await managerInventory()).filter(row => managerTarget(Inventory.Present, row.path))
        .map(row => ({ ...row, check: confirmedToolPath(ROOT_DIR, row.path) }));
    for (const row of targets) log('→', `${row.tool.name} at ${JSON.stringify(row.path)}`);

    if (!await confirmAction('\nContinue? [y/N]: ')) return;

    log('→', 'Detecting latest CUDA version...');
    const cudaVersion = await getLatestCUDAVersion();
    log('✓', `Using CUDA version: ${cudaVersion}`);

    for (const { tool, check } of targets) {
        log('→', `Updating PyTorch for ${tool.name}...`);
        try {
            const toolPath = check();
            const venvPython = join(toolPath, 'venv', IS_WINDOWS ? 'Scripts/python.exe' : 'bin/python');
            if (!existsSync(venvPython)) continue;
            const indexUrl = `https://download.pytorch.org/whl/${cudaVersion}`;
            const result = spawnSync(venvPython, ['-m', 'pip', 'install', '--upgrade',
                'torch', 'torchvision', 'torchaudio', '--index-url', indexUrl], { stdio: 'inherit', shell: false });
            if (result.status !== 0) throw new Error('Package update failed');
            rmSync(join(check(), '.torch_installed'), { force: true });
            log(`${c.green}✓${c.reset}`, `${tool.name} PyTorch updated`);
        } catch {
            log(`${c.red}✗${c.reset}`, `Failed to update ${tool.name}`);
        }
    }

    log(`${c.green}✓${c.reset}`, 'PyTorch update complete');
    await prompt('\nPress Enter to continue...');
}

// Blood selects the package manager. Keep privileged commands fixed here.
const cudaCommands = {
    pacman: ['sudo pacman -Sy', 'sudo pacman -S --needed cuda nvidia-utils'],
    dnf: ['sudo dnf check-update', 'sudo dnf install xorg-x11-drv-nvidia-cuda'],
    apt: ['sudo apt update', 'sudo apt upgrade -y cuda-toolkit cuda-drivers'],
} as const;

async function updateCUDA() {
    if (!IS_LINUX) {
        log(`${c.yellow}⚠${c.reset}`, 'CUDA toolkit update is only available on Linux');
        log('→', 'On Windows, use NVIDIA GeForce Experience or download from nvidia.com');
        await prompt('\nPress Enter to continue...');
        return;
    }

    console.log(`\n${c.yellow}⚡ CUDA Toolkit Update${c.reset}\n`);
    console.log('This will update the CUDA toolkit and NVIDIA drivers.');
    console.log(`${c.yellow}⚠ Requires sudo privileges${c.reset}\n`);

    if (!await confirmAction('Continue? [y/N]: ')) return;

    // Check for sudo
    try {
        // Try to refresh sudo credentials (prompts for password if needed)
        execSync('sudo -v', { stdio: 'inherit' });
    } catch {
        log(`${c.red}✗${c.reset}`, 'Sudo authentication failed');
        await prompt('\nPress Enter to continue...');
        return;
    }

    log('→', 'Updating package lists...');
    try {
        const manager = cudaManager(IS_LINUX, existsSync);
        if (!manager) throw new Error('Unsupported package manager');
        execSync(cudaCommands[manager][0], { stdio: 'inherit' });
    } catch {
        log(`${c.red}✗${c.reset}`, 'Failed to update package lists');
        await prompt('\nPress Enter to continue...');
        return;
    }

    log('→', 'Upgrading CUDA toolkit and NVIDIA drivers...');
    log('→', 'This may take several minutes...');
    try {
        const manager = cudaManager(IS_LINUX, existsSync);
        if (!manager) throw new Error('Unsupported package manager');
        execSync(cudaCommands[manager][1], { stdio: 'inherit' });
        log(`${c.green}✓${c.reset}`, 'CUDA toolkit updated successfully');
        log(`${c.yellow}⚠${c.reset}`, 'You may need to reboot for changes to take effect');
    } catch {
        log(`${c.yellow}⚠${c.reset}`, 'CUDA update failed or packages not found');
        log('→', 'Please check your distribution documentation for NVIDIA driver installation');
    }

    await prompt('\nPress Enter to continue...');
}

async function manageCustomNodes() {
    console.log(`\n${c.cyan}⚙ ComfyUI Custom Nodes${c.reset}\n`);
    console.log(`Select which custom nodes to install with ComfyUI.\n`);

    const config = loadComfyNodesConfig();
    const enabledNodes = new Set(config.enabledNodes);

    // Show node options
    COMFY_NODES.forEach((node, i) => {
        const enabled = enabledNodes.has(node.name);
        const icon = enabled ? `${c.green}✓${c.reset}` : ` `;
        const required = 'required' in node && node.required ? `${c.yellow}(required)${c.reset}` : '';
        console.log(`  ${c.cyan}[${i + 1}]${c.reset} ${icon} ${node.name} ${required}`);
        console.log(`      ${c.dim}${node.desc}${c.reset}`);
    });

    console.log(`\n  ${c.cyan}[A]${c.reset} Enable all nodes`);
    console.log(`  ${c.cyan}[N]${c.reset} Disable all (except required)`);
    console.log(`  ${c.cyan}[I]${c.reset} Install selected nodes now`);
    console.log(`  ${c.cyan}[0]${c.reset} Back to main menu\n`);

    const choice = await prompt(`Toggle node (1-${COMFY_NODES.length}) or action: `);

    const { action, node: chosen } = managerChoice(choice, COMFY_NODES, enabledNodes);
    if (action === NodeChoice.Back) return;

    if (action === NodeChoice.All || action === NodeChoice.Required) {
        config.enabledNodes = managerSelection(COMFY_NODES, action);
        saveComfyNodesConfig(config);
        log(`${c.green}✓${c.reset}`, action === NodeChoice.All ? 'All nodes enabled' : 'All optional nodes disabled');
        await new Promise(resolve => setTimeout(resolve, 500));
        return manageCustomNodes();
    }

    if (action === NodeChoice.Install) {
        // Install selected nodes now
        const comfyStatus = (await managerInventory()).find(row => row.id === 'comfyui');
        if (!comfyStatus?.path) {
            log(`${c.yellow}⚠${c.reset}`, 'ComfyUI is not installed. Install it first from the main menu.');
            await prompt('\nPress Enter to continue...');
            return manageCustomNodes();
        }

        const check = confirmedToolPath(ROOT_DIR, comfyStatus.path);
        const { nodes } = await planSetupNodes(ROOT_DIR, {
            targeted: false, gpu: !!getGPUInfo(), enabled: [...enabledNodes].filter(name => typeof name === 'string'),
            profiles: [], families: [], installers: COMFY_NODES.map(node => ({
                name: node.name, required: !!node.required, nvidiaOnly: !!node.nvidiaOnly,
            })),
        });
        const comfyPath = check();
        const nodesDir = join(comfyPath, 'custom_nodes');

        if (!existsSync(nodesDir)) {
            mkdirSync(nodesDir, { recursive: true });
        }

        console.log(`\n${c.cyan}Installing selected custom nodes...${c.reset}\n`);
        let requiredFailure = false;

        for (const { index, skipGpu, selected, required } of nodes) {
            const node = COMFY_NODES[index];
            if (skipGpu) {
                log('−', `${node.name} ${c.dim}(skipped - NVIDIA GPU not detected)${c.reset}`);
                continue;
            }
            if (!selected) {
                log('−', `${node.name} ${c.dim}(skipped - not selected)${c.reset}`);
                continue;
            }

            const nodePath = join(nodesDir, node.name);
            if (existsSync(nodePath)) {
                // Check for updates
                try {
                    configureGitRepoForPortableUpdates(nodePath);
                    execSync('git fetch', { cwd: nodePath, stdio: 'ignore' });
                    const status = execSync('git status -uno', { cwd: nodePath, encoding: 'utf-8' });
                    const pull = managerPull(node.name, status.includes('behind'));
                    if (pull !== Pull.Current) {
                        log('→', `Updating ${node.name}...`);
                        if (pull === Pull.DaSiWa) {
                            removeDaSiWaForgeComputePatchForUpdate(nodePath);
                            try {
                                execSync('git pull --ff-only', { cwd: nodePath, stdio: 'ignore' });
                            } finally {
                                ensureDaSiWaForgeComputePatch(nodePath);
                            }
                        } else if (pull === Pull.Umbra) {
                            removeUmbraHiresVaeScalePatchForUpdate(nodePath);
                            try {
                                execSync('git pull --ff-only', { cwd: nodePath, stdio: 'ignore' });
                            } finally {
                                ensureUmbraHiresVaeScalePatch(nodePath);
                            }
                        } else {
                            execSync('git pull', { cwd: nodePath, stdio: 'ignore' });
                        }
                        log(`${c.green}✓${c.reset}`, `${node.name} updated`);
                    } else {
                        log('✓', `${node.name} is up to date`);
                    }
                } catch (error) {
                    log(`${c.yellow}WARN${c.reset}`, `${node.name} update failed: ${error instanceof Error ? error.message : String(error)}`);
                }
            } else {
                log('→', `Installing ${node.name}...`);
                try {
                    execSync(`git clone ${node.repo} ${node.name}`, { cwd: nodesDir, stdio: 'ignore' });
                    configureGitRepoForPortableUpdates(nodePath);
                    log(`${c.green}✓${c.reset}`, `${node.name} installed`);
                } catch {
                    log(`${c.red}✗${c.reset}`, `Failed to install ${node.name}`);
                    // A failed clone may leave a partial directory. Do not
                    // patch or install requirements from that directory.
                    if (managerNodeResult(false, required, false).failure) requiredFailure = true;
                    continue;
                }
            }

            if (['ComfyUI-DaSiWa-Nodes', 'Umbra-Nodes'].includes(node.name) && existsSync(nodePath)) {
                try {
                    if (node.name === 'Umbra-Nodes') ensureUmbraHiresVaeScalePatch(nodePath);
                    else ensureDaSiWaForgeComputePatch(nodePath);
                } catch (error) {
                    log(`${c.yellow}WARN${c.reset}`, error instanceof Error ? error.message : 'DaSiWa H3 Forge patch failed');
                }
            }

            const present = existsSync(nodePath);
            const installed = present && installComfyNodeRequirements(comfyPath, nodePath, node.name, IS_WINDOWS);
            const result = managerNodeResult(present, required, installed, !required || existsSync(nodePath));
            if (result.incomplete) {
                const level = required ? `${c.red}X${c.reset}` : `${c.yellow}WARN${c.reset}`;
                log(level, `${node.name} is present but its Python dependencies are incomplete`);
            }
            if (result.failure) requiredFailure = true;
        }

        if (requiredFailure) {
            log(`${c.red}X${c.reset}`, 'Required custom node installation failed. Review the original error above and retry.');
        } else {
            log(`${c.green}✓${c.reset}`, 'Custom node installation complete');
        }
        await prompt('\nPress Enter to continue...');
        return manageCustomNodes();
    }

    if (action === NodeChoice.Locked) {
        log(`${c.yellow}⚠${c.reset}`, `${chosen.name} is required and cannot be disabled`);
        await new Promise(resolve => setTimeout(resolve, 1000));
        return manageCustomNodes();
    }

    if (action === NodeChoice.Disable || action === NodeChoice.Enable) {
        if (action === NodeChoice.Disable) {
            enabledNodes.delete(chosen.name);
            log(`${c.yellow}−${c.reset}`, `Disabled ${chosen.name}`);
        } else {
            enabledNodes.add(chosen.name);
            log(`${c.green}+${c.reset}`, `Enabled ${chosen.name}`);
        }
        config.enabledNodes = Array.from(enabledNodes);
        saveComfyNodesConfig(config);
        await new Promise(resolve => setTimeout(resolve, 500));
        return manageCustomNodes();
    }

    log(`${c.yellow}⚠${c.reset}`, 'Invalid choice');
    await new Promise(resolve => setTimeout(resolve, 1000));
    return manageCustomNodes();
}

async function launchUmbraStudioWebapp() {
    console.log(`\n${c.cyan}→ Launching Umbra Studio webapp...${c.reset}\n`);
    try {
        if (IS_WINDOWS) {
            execSync('start "Umbra Studio" bun run webapp:dev', { cwd: ROOT_DIR, shell: 'cmd.exe' });
            process.exit(0);
        } else {
            execSync('bun run webapp:dev', { cwd: ROOT_DIR, stdio: 'inherit', shell: '/bin/bash' });
        }
    } catch (error) {
        log(`${c.red}✗${c.reset}`, 'Failed to launch Umbra Studio webapp');
        log('→', 'Install dependencies if needed: bun install');
        await prompt('\nPress Enter to continue...');
    }
}

// Main loop
async function main() {
    while (true) {
        await showMenu();

        const choice = await prompt(`${c.bold}Choice:${c.reset} `);

        switch (managerMenu(choice, IS_LINUX)) {
            case MenuAction.Install: await installTool(); break;
            case MenuAction.Remove: await uninstallTool(); break;
            case MenuAction.Check: await checkUpdates(); break;
            case MenuAction.Update: await updateTools(); break;
            case MenuAction.Torch: await updatePyTorch(); break;
            case MenuAction.Nodes: await manageCustomNodes(); break;
            case MenuAction.Launch: await launchUmbraStudioWebapp(); break;
            case MenuAction.Cuda: await updateCUDA(); break;
            case MenuAction.Ignore: break;
            case MenuAction.Exit:
                console.log(`\n${c.cyan}Goodbye!${c.reset}\n`);
                process.exit(0);
            default:
                log(`${c.yellow}⚠${c.reset}`, 'Invalid choice');
                await new Promise(resolve => setTimeout(resolve, 1000));
        }
    }
}

main().catch(console.error);
