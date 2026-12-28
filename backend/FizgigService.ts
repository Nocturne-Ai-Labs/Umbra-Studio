import { positivePids, probeOutput } from './ProcessProbe';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, openSync, closeSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { inspectFizgigLive, assertFizgigStopped } from '../setup/Fizgig';
import { prepareFizgigNativeUpdates } from '../setup/FizgigManagedUpdates';
import { ownedPath } from '../setup/ComfyPythonRuntime';
import { fizgigPort } from '../shared/fizgig';
import { inspectLoopbackListeners } from '../shared/loopbackListener';
import { claimToolMaintenance, readToolMaintenance } from '../shared/toolMaintenanceLock';
import { checkFizgigStart, launchRequired, observeFizgig, Session, stopFizgig } from '../setup/FizgigPolicy';

async function probeFizgig(url: string) {
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(1500) });
    if (!response.ok || !(response.headers.get('content-type') || '').includes('text/html')) return false;
    return (await response.text()).slice(0, 8192).includes('name="fizgig-token"');
  } catch { return false; }
}

export class FizgigService {
  private child: ChildProcess | null = null;
  private starting = false;
  private appKey = '';
  private cached: { at: number; value: ReturnType<typeof inspectFizgigLive> } | null = null;
  private pending: Promise<Awaited<ReturnType<FizgigService['sampleSession']>>['status']> | null = null;
  constructor(private root: string) {}
  private async listenerOwned(port: number, python: string, path: string): Promise<number | null> {
    // Recover a managed UI after Studio restarts, only by matching the listener's
    // actual interpreter and absolute entry point. A stored PID is not ownership.
    if (!python) return 0;
    const script = join(path, 'fizgig.py');
    if (process.platform === 'win32') {
      const encodedPython = Buffer.from(python.replaceAll('\\', '/').toLowerCase()).toString('base64');
      const encodedScript = Buffer.from(script.replaceAll('\\', '/').toLowerCase()).toString('base64');
      const result = await probeOutput('powershell', ['-NoProfile', '-NonInteractive', '-Command', `
$ErrorActionPreference='Stop'
$py=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedPython}'))
$script=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedScript}'))
$owners=@(Get-NetTCPConnection -State Listen -LocalPort ${port} | Select-Object -ExpandProperty OwningProcess -Unique)
if ($owners.Count -ne 1) { exit 0 }
function Test-FizgigCommand($proc) {
  $cmd=([string]$proc.CommandLine).Replace('\\','/').ToLowerInvariant()
  return $cmd -match ('^\\s*(?:"[^"]+"|\\S+)\\s+(?:"' + [regex]::Escape($script) + '"|' + [regex]::Escape($script) + ')(?:\\s|$)')
}
$p=Get-CimInstance Win32_Process -Filter ('ProcessId='+$owners[0])
if (!$p -or !$p.CommandLine) { exit 1 }
if (!(Test-FizgigCommand $p)) { exit 0 }
if (([string]$p.ExecutablePath).Replace('\\','/').ToLowerInvariant() -eq $py) { $p.ProcessId; exit 0 }
# Windows venv launchers run a base interpreter as their child.
$parent=Get-CimInstance Win32_Process -Filter ('ProcessId='+$p.ParentProcessId)
if ($p.Name -eq 'python.exe' -and $parent.CreationDate -le $p.CreationDate -and
    ([string]$parent.ExecutablePath).Replace('\\','/').ToLowerInvariant() -eq $py -and (Test-FizgigCommand $parent)) {
  $p.ProcessId
}`], 4000);
      const owners = positivePids(result);
      return result === null ? null : owners.length === 1 ? owners[0] : 0;
    }
    const result = await probeOutput('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']);
    if (result === null) return null;
    const pids = positivePids(result);
    if (pids.length !== 1) return 0;
    try {
      const proc = '/proc/' + pids[0];
      const [cmd, executable, expected] = await Promise.all([
        readFile(proc + '/cmdline', 'utf8'), realpath(proc + '/exe'), realpath(python),
      ]);
      const argv = cmd.split('\0');
      return executable === expected && argv[0] === python && argv[1] === script ? pids[0] : 0;
    } catch { return null; }
  }
  private keyPath() { return ownedPath(this.root, 'Tools', 'Fizgig', '.umbra-session-key'); }
  private restoreKey() {
    try {
      const key = readFileSync(this.keyPath(), 'utf8').trim();
      this.appKey = /^[a-f0-9]{64}$/.test(key) ? key : '';
    } catch { this.appKey = ''; /* Old installations remain visually accessible. */ }
  }
  private async trainingState(url: string): Promise<boolean | null> {
    if (!this.appKey) return null;
    try {
      const response = await fetch(`${url}api/app/busy`, { method: 'POST', redirect: 'error', headers: { 'X-Fizgig-App-Key': this.appKey }, signal: AbortSignal.timeout(2000) });
      if (!response.ok) return null;
      const value = await response.json() as { training?: unknown };
      return typeof value.training === 'boolean' ? value.training : null;
    } catch { return null; }
  }
  private installation() {
    if (!this.cached || Date.now() - this.cached.at > 15000) this.cached = { at: Date.now(), value: inspectFizgigLive(this.root) };
    return this.cached.value;
  }
  status() {
    if (this.pending) return this.pending;
    const task = this.sampleSession(this.installation()).then(sample => sample.status).finally(() => {
      if (this.pending === task) this.pending = null;
    });
    this.pending = task;
    return task;
  }
  private async sampleSession(installation: ReturnType<typeof inspectFizgigLive>) {
    const tool = await installation;
    const port = fizgigPort();
    const url = `http://127.0.0.1:${port}/`;
    const probes = await inspectLoopbackListeners(port);
    const alive = !!this.child && this.child.exitCode === null && !this.child.killed;
    const { state, pid } = await observeFizgig(probes, alive, tool.ready,
      () => this.listenerOwned(port, tool.python, tool.path),
      () => probeFizgig(url),
      () => { this.restoreKey(); return this.trainingState(url); });
    const status = {
      installed: tool.installed, ready: tool.ready, running: !!(state & Session.Running),
      healthy: !!(state & Session.Healthy), owned: !!(state & Session.Owned), canStop: !!(state & Session.CanStop), url, port,
      ownershipVerified: !!(state & Session.Verified),
      error: state & Session.Unverified ? (process.platform === 'win32'
        ? 'Unable to verify the Fizgig listener. Studio has left it running.'
        : 'Unable to verify the Fizgig listener. Check that lsof and /proc are available. Studio has left it running.')
        : state & Session.Missing ? tool.error : state & Session.Occupied ? 'This port is occupied by an independently started process. Use that trainer directly; Umbra will not stop or adopt it.' : '',
      maintenance: !!readToolMaintenance(this.root, 'fizgig'),
    };
    return { state, pid, status };
  }
  async launch() {
    checkFizgigStart(this.starting, !!this.child && this.child.exitCode === null && !this.child.killed);
    const release = claimToolMaintenance(this.root, 'fizgig');
    this.starting = true;
    try {
      this.cached = null;
      const installation = this.installation();
      const { status, state } = await this.sampleSession(installation);
      if (!await launchRequired(state, status, () => inspectLoopbackListeners(status.port))) return status;
      const tool = await installation;
      await assertFizgigStopped(this.root);
      prepareFizgigNativeUpdates(this.root);
      const logs = ownedPath(this.root, 'User', 'Logs'); mkdirSync(logs, { recursive: true });
      const descriptor = openSync(join(logs, 'fizgig.log'), 'a');
      try {
        // Detached lifetime protects training if Studio closes. Stop training/close via Fizgig itself.
        // Explicit host and port prevent upstream's automatic LAN binding and port walking.
        const env: NodeJS.ProcessEnv = { ...process.env, PYTHONUNBUFFERED: '1' };
        for (const key of ['FIZGIG_APP_PARENT', 'FIZGIG_APP_KEY', 'FIZGIG_RESTARTED', 'FIZGIG_PASSWORD', 'FIZGIG_POD', 'RUNPOD_POD_ID', 'VNC_PASSWORD', 'PYTHONHOME', 'PYTHONPATH', 'VIRTUAL_ENV']) delete env[key];
        this.appKey = randomBytes(32).toString('hex');
        const keyFile = this.keyPath();
        const pendingKey = ownedPath(this.root, 'Tools', 'Fizgig', '.umbra-session-key.tmp');
        writeFileSync(pendingKey, this.appKey, { mode: 0o600, flag: 'w' });
        renameSync(pendingKey, keyFile);
        env.FIZGIG_APP_KEY = this.appKey;
        this.child = spawn(tool.python, [join(tool.path, 'fizgig.py'), '--web', '--host', '127.0.0.1', '--port', String(status.port)], {
          cwd: tool.path, env, windowsHide: true, detached: true, stdio: ['ignore', descriptor, descriptor],
        });
        const child = this.child;
        child.on('error', () => { if (this.child === child) this.child = null; });
        child.on('exit', () => { if (this.child === child) this.child = null; });
        child.unref();
      } finally { closeSync(descriptor); }
      return { success: true, starting: true };
    } finally { this.pending = null; this.starting = false; release(); }
  }
  async stop() {
    const release = claimToolMaintenance(this.root, 'fizgig');
    try {
      const installation = this.installation();
      const { state, status, pid } = await this.sampleSession(installation);
      const tool = await installation;
      await stopFizgig(state, pid, () => this.listenerOwned(status.port, tool.python, tool.path),
        () => this.trainingState(status.url), owner => { process.kill(owner, 'SIGTERM'); });
      this.child = null;
      this.appKey = '';
      rmSync(this.keyPath(), { force: true });
      return { success: true };
    } finally { this.pending = null; release(); }
  }
}
