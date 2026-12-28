import { execFile, type ChildProcess } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { runBlood } from './native/BloodSession';
import { probeOutput } from './ProcessProbe';
import { toolAdmission } from './native/ToolProcess';
import {
  identityBatch, readIdentityRecords, shutdownChild, shutdownMembers, shutdownRoster, type ShutdownIO, type ToolIdentity,
} from './native/ToolShutdown';

export async function trackedToolFamily(
  tracked: number | null, alive: boolean, candidates: number[], parents: ReadonlyMap<number, number>,
): Promise<number[]> {
  if (!alive || !tracked) return [];
  if (!candidates.length) return [tracked];
  return runBlood<number[]>('tool-family', {
    tracked, host: process.pid, candidates, children: Array.from(parents.keys()), parents: Array.from(parents.values()),
  });
}

type Result = { success: boolean; error?: string; message?: string };
type Run<T> = (current: () => boolean) => Promise<T>;

// One coordinator per tool. Stop invalidates a pending start synchronously,
// including discovery still awaiting a probe. A second stop shares its result.
export function toolLifecycle(busy: () => Result) {
  let generation = 0;
  let starting: Promise<Result> | undefined;
  let stopping: Promise<Result> | undefined;
  return {
    start(run: Run<Result>) {
      const action = toolAdmission('start', { starting: !!starting, stopping: !!stopping });
      if (action === 'busy') return Promise.resolve(busy());
      if (action === 'join-start') return starting!;
      const token = ++generation;
      const current = () => token === generation;
      starting = Promise.resolve().then(() => current() ? run(current) : busy())
        .finally(() => { starting = undefined; });
      return starting;
    },
    stop(run: Run<Result>) {
      if (toolAdmission('stop', { stopping: !!stopping }) === 'join-stop') return stopping!;
      const token = ++generation;
      const finish = () => run(() => token === generation);
      stopping = Promise.resolve(starting).then(finish, finish).finally(() => { stopping = undefined; });
      return stopping;
    },
  };
}

export async function toolIdentities(pids: number[]): Promise<Map<number, ToolIdentity>> {
  const result = new Map<number, ToolIdentity>();
  const ids = shutdownRoster([...new Set(pids)], { phase: 'probe' });
  for (let start = 0; start < ids.length; start += identityBatch) {
    const batch = ids.slice(start, start + identityBatch);
    if (process.platform === 'win32') {
      const filter = batch.map(pid => 'ProcessId=' + pid).join(' OR ');
      const output = await probeOutput('powershell', ['-NoProfile', '-NonInteractive', '-Command',
        "Get-CimInstance Win32_Process -Filter '" + filter + "' | ForEach-Object { " +
        "if ($_.CreationDate) { [Console]::WriteLine(('{0} {1} {2}' -f $_.ProcessId,$_.ParentProcessId,$_.CreationDate.ToUniversalTime().Ticks)) } }"]);
      readIdentityRecords(batch, output || '', result);
    } else {
      const records = await Promise.all(batch.map(pid => readFile('/proc/' + pid + '/stat', 'utf8').catch(() => '')));
      readIdentityRecords(batch, records, result);
    }
  }
  return result;
}

const shutdownIO: ShutdownIO = {
  windows: process.platform === 'win32',
  host: process.pid,
  identity: async pid => (await toolIdentities([pid])).get(pid),
  command(file, args, timeout) {
    return new Promise(resolve => {
      execFile(file, args, { windowsHide: true, shell: false, timeout, killSignal: 'SIGKILL' }, error => resolve(!error));
    });
  },
  signalMember: pid => { process.kill(pid, 'SIGTERM'); },
  wait: waitForChild,
  error: (label, error) => console.error('[' + label + '] Could not stop the tracked tool.', error),
};

export function stopToolRemnants(before: Map<number, ToolIdentity>, candidates: number[], current: () => boolean) {
  return shutdownMembers(shutdownIO, before, candidates, current);
}

const exited = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;
async function waitForChild(child: ChildProcess, ms: number) {
  const deadline = performance.now() + ms;
  while (!exited(child) && performance.now() < deadline) await delay(100);
  return exited(child);
}

export function stopProcessTree(
  child: ChildProcess | null, label: string, current: () => boolean = () => true,
) {
  return shutdownChild(shutdownIO, child, label, current);
}
