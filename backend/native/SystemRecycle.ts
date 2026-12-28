import { spawn } from 'node:child_process';
import { runBlood } from './BloodSession';

export type RecycleTarget = { fullPath: string; stamp: string };

type Invocation = { args: string[]; target?: string };

const windowsScript = [
  '$ErrorActionPreference = "Stop";',
  'Add-Type -AssemblyName Microsoft.VisualBasic;',
  '$target = $env:UMBRA_RECYCLE_TARGET;',
  '$ui = [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs;',
  '$recycle = [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin;',
  'if (Test-Path -LiteralPath $target -PathType Container) {',
  '  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($target, $ui, $recycle);',
  '} else {',
  '  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($target, $ui, $recycle);',
  '}',
].join(' ');

// Paths are always data. Do not insert a filename in a script literal.
function invocation(code: number, path: string): Invocation {
  switch (code) {
    case 1: return { args: ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', windowsScript], target: path };
    case 2: return { args: ['osascript', '-e', 'on run argv\nset p to item 1 of argv\ntell application "Finder" to delete POSIX file p\nend run', path] };
    case 3: return { args: ['gio', 'trash', path] };
    case 4: return { args: ['trash-put', path] };
    case 5: return { args: ['gvfs-trash', path] };
    case 6: return { args: ['kioclient5', 'move', path, 'trash:/'] };
    case 7: return { args: ['kioclient', 'move', path, 'trash:/'] };
    default: throw new Error('Unknown system trash operation');
  }
}

function run({ args, target }: Invocation): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    const proc = spawn(args[0], args.slice(1), {
      stdio: 'ignore', windowsHide: true,
      env: target ? { ...process.env, UMBRA_RECYCLE_TARGET: target } : undefined,
    });
    const timeout = setTimeout(() => {
      // The result is ambiguous. A second tool must not be started.
      reject(new Error('System trash command timed out. Check the original before retrying.'));
      try { proc.kill('SIGKILL'); } catch { /* already exited */ }
    }, 30_000);
    timeout.unref();
    const complete = (success: boolean) => {
      clearTimeout(timeout);
      resolve(success);
    };
    proc.once('error', () => complete(false));
    proc.once('exit', (code, signal) => {
      if (signal) {
        clearTimeout(timeout);
        reject(new Error('System trash command interrupted. Check the original before retrying.'));
      } else complete(code === 0);
    });
  });
}

export async function recycleTarget(
  { fullPath, stamp }: RecycleTarget, execute = run, platform: NodeJS.Platform = process.platform,
): Promise<void> {
  if (!stamp) throw new Error('Missing recycle identity');
  for (let attempt = 0; ; ++attempt) {
    // The worker may have waited behind other mutations. Repeat the native
    // identity check before every system tool, including Linux fallbacks.
    const code = await runBlood<number>('file-tasks', {
      action: 'system-trash', paths: [fullPath], stamp, platform, attempt,
    });
    if (await execute(invocation(code, fullPath))) return;
  }
}
