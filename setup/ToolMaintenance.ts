import { inspectFizgig } from './Fizgig';
import { TRAINER_DESCRIPTIONS } from '../shared/fizgig';
import { existsSync } from 'node:fs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile, spawnSync } from 'node:child_process';
import { requireStoppedToolkit } from './MaintenancePolicy';
export { toolMaintenanceArgs } from './MaintenancePolicy';
import { createConnection } from 'node:net';
import { inspectComfyPython, inspectAIToolkitPython } from './ComfyPythonRuntime';

export type MaintenanceTool = 'comfyui' | 'aitoolkit' | 'fizgig';
const folders = { comfyui: 'ComfyUI', aitoolkit: 'AI-Toolkit', fizgig: 'Fizgig' };

export function inspectToolMaintenance(root: string) {
  return (Object.keys(folders) as MaintenanceTool[]).map(id => {
    if (id === 'fizgig') { const tool = inspectFizgig(root); return { id, name: 'Fizgig', ...tool, description: TRAINER_DESCRIPTIONS.fizgig + (process.platform === 'linux' ? ' Install lsof and procps for local process checks.' : ''), commit: '', python: null }; }
    const path = join(root, 'Tools', folders[id]);
    const installed = existsSync(join(path, id === 'comfyui' ? 'main.py' : 'run.py'));
    const managedGit = join(root, 'Runtime', 'Git', 'cmd', 'git.exe');
    const git = installed ? spawnSync(process.platform === 'win32' && existsSync(managedGit) ? managedGit : 'git', ['-C', path, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', windowsHide: true, timeout: 3000 }) : null;
    return { id, description: id === 'aitoolkit' ? TRAINER_DESCRIPTIONS.aitoolkit : '', name: id === 'comfyui' ? 'ComfyUI' : 'AI Toolkit', path, installed, commit: git?.status === 0 ? git.stdout.trim() : '',
      python: installed ? (id === 'comfyui' ? inspectComfyPython(path) : inspectAIToolkitPython(path)) : null };
  });
}

function processInventory(windows: boolean, target: string) {
  const inspect = (command: string, args: string[]) => new Promise<string | null>(done => {
    execFile(command, args, { encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 },
      (error, stdout) => done(error ? null : stdout));
  });
  if (windows) {
    // Return a bounded result, rather than serializing every host command line.
    // Large Windows process inventories can otherwise truncate the JSON pipe.
    const encodedTarget = Buffer.from(target, 'utf8').toString('base64');
    const command = `$ErrorActionPreference='Stop'; $target=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedTarget}')); $active=@(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and ([string]$_.CommandLine).Replace('\\','/').ToLowerInvariant().Contains($target) }).Count -gt 0; if($active){[Console]::WriteLine('active')}else{[Console]::WriteLine('stopped')}`;
    return inspect('powershell', ['-NoProfile', '-NonInteractive', '-Command', command]);
  }
  return inspect('ps', ['-eo', 'args=']);
}

export async function assertAIToolkitStopped(root: string): Promise<void> {
  const settingsFile = join(root, 'User', 'Config', 'settings.json');
  const path = join(root, 'Tools', 'AI-Toolkit');
  return requireStoppedToolkit({
    windows: process.platform === 'win32',
    async endpoint() {
      let settings;
      try { settings = JSON.parse((await readFile(settingsFile, 'utf8')).replace(/^\uFEFF/, '')); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        settings = {};
      }
      const configured = settings.app?.['aitoolkit.url'];
      return new URL(configured || 'http://127.0.0.1:' + (process.env.UMBRA_AITOOLKIT_PORT || settings.servers?.aitoolkit?.port || 8675));
    },
    async folder() {
      let resolved: string;
      try { resolved = await realpath(path); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        return { path, id: null };
      }
      const info = await lstat(resolved, { bigint: true });
      if (!info.isDirectory() || !info.ino) throw new Error('AI Toolkit installation could not be verified.');
      return { path: resolved, id: [info.dev, info.ino, info.birthtimeNs].join(':') };
    },
    refused: (host, port) => new Promise<boolean>(ok => {
      const socket = createConnection({ host, port });
      const finish = (value: boolean) => { socket.destroy(); ok(value); };
      socket.once('connect', () => finish(false));
      socket.once('error', (error: NodeJS.ErrnoException) => finish(error.code === 'ECONNREFUSED'));
      socket.setTimeout(1500, () => finish(false));
    }),
    inventory: processInventory,
  });
}
