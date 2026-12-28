import { randomUUID } from 'node:crypto';
import { realpathSync, existsSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { runBlood } from './native/BloodSession';

export interface OfficialComfySessionBinding {
  baseUrl: string;
  pid: number;
  processStartedAt: string;
  toolRoot: string;
  inputRoot: string;
  expiresAt: number;
}
export interface OfficialComfyProcessProbe {
  pid: number;
  processStartedAt: string;
  commandLine: string;
  listenerPids: number[];
}
export interface OfficialComfySessionTarget {
  baseUrl: string;
  pid: number;
  toolRoot: string;
  inputRoot: string;
  sessionId: string;
}

function physical(value: string): string {
  if (!isAbsolute(value) || !existsSync(value)) throw new Error('Session roots must be existing absolute paths.');
  return realpathSync(value);
}
function samePath(left: string, right: string): boolean {
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

// The managed child normally carries the absolute script verbatim. Only
// inspect aliases if that spelling is absent. Never treat an unresolved
// path as proof of ownership, or accept a child replaced during the read.
export async function ownedComfyEntryMatches(
  root: string, args: readonly string[], current: () => boolean,
  canonical: (path: string) => Promise<string> = realpath,
): Promise<boolean> {
  const entry = join(root, 'main.py');
  const script = await canonical(entry).catch(() => null);
  if (!script || !current()) return false;
  if (args.includes(entry)) return true;
  for (const arg of args) {
    if (!arg || arg.startsWith('-')) continue;
    const physicalArg = await canonical(arg).catch(() => null);
    if (!current()) return false;
    if (physicalArg && samePath(physicalArg, script)) return true;
  }
  return false;
}

export type OfficialProcessInspector = (
  binding: Pick<OfficialComfySessionBinding, 'pid' | 'baseUrl'>,
) => OfficialComfyProcessProbe | Promise<OfficialComfyProcessProbe>;

export function splitWindowsCommandLine(text: string): Promise<string[]> {
  return runBlood('official-session', { action: 'args', text });
}

// Only fixed, read-only scripts reach this runner. PID and port are validated
// integers. Never interpolate a path, command line, URL or host into the script.
function inspectWindows(script: string): Promise<string | null> {
  return new Promise(resolve => {
    execFile('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command',
      '[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false);' + script,
    ], {
      windowsHide: true, shell: false, encoding: 'utf8', timeout: 8000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024,
    }, (error, output) => resolve(error || typeof output !== 'string' ? null : output));
  });
}

export async function officialComfyListenerPid(baseUrl: string): Promise<number> {
  if (process.platform !== 'win32') throw new Error('Session preparation currently requires Windows.');
  const url = new URL(baseUrl), port = Number(url.port || 80);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid loopback Comfy endpoint.');
  const script = `$ErrorActionPreference='Stop'; $owners=@(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique); if($owners.Count -ne 1){throw 'Exactly one listener process is required'}; [int]$owners[0]`;
  const pid = Number((await inspectWindows(script))?.trim());
  if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('Could not inspect the Comfy listener. No runtime will be launched.');
  return pid;
}

const unverified = 'Existing Comfy session identity could not be verified. No replacement runtime will be used.';

export async function probeOfficialComfyProcess(binding: Pick<OfficialComfySessionBinding, 'pid' | 'baseUrl'>): Promise<OfficialComfyProcessProbe> {
  if (process.platform !== 'win32') throw new Error('Explicit existing-runtime sessions currently require Windows process identity inspection.');
  const port = Number(new URL(binding.baseUrl).port || 80);
  if (!Number.isSafeInteger(binding.pid) || binding.pid < 1 || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid session process or port.');
  const script = `$ErrorActionPreference='Stop'; $p=Get-CimInstance Win32_Process -Filter 'ProcessId=${binding.pid}'; if(!$p){throw 'Session process is no longer alive'}; $listeners=@(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique); $again=Get-CimInstance Win32_Process -Filter 'ProcessId=${binding.pid}'; if(!$again -or $again.CreationDate -ne $p.CreationDate){throw 'Session process changed'}; [pscustomobject]@{pid=[int]$p.ProcessId;processStartedAt=$p.CreationDate.ToUniversalTime().ToString('o');commandLine=[string]$p.CommandLine;listenerPids=$listeners}|ConvertTo-Json -Compress`;
  const output = await inspectWindows(script);
  if (output === null) throw new Error(unverified);
  let value: OfficialComfyProcessProbe;
  try { value = JSON.parse(output); } catch { throw new Error('Invalid Comfy process inspection response.'); }
  if (!value || typeof value !== 'object') throw new Error('Invalid Comfy process inspection response.');
  if (!Array.isArray(value.listenerPids)) value.listenerPids = [value.listenerPids as unknown as number];
  return value;
}

type CommandEvidence = { matches: boolean; entry: string; port: string };

async function verifyIdentity(binding: OfficialComfySessionBinding, state: OfficialComfyProcessProbe) {
  if (!state || !Number.isSafeInteger(state.pid) || state.pid < 1 || typeof state.processStartedAt !== 'string'
    || typeof state.commandLine !== 'string' || !Array.isArray(state.listenerPids)
    || !state.listenerPids.every(pid => Number.isSafeInteger(pid) && pid > 0)) {
    throw new Error('Invalid Comfy process inspection response.');
  }
  return runBlood<CommandEvidence>('official-session', {
    action: 'identity', text: state.commandLine, pid: binding.pid, start: binding.processStartedAt,
    observedPid: state.pid, observedStart: state.processStartedAt, listeners: state.listenerPids,
    host: new URL(binding.baseUrl).hostname,
  });
}

export class OfficialComfySession {
  readonly binding: Readonly<OfficialComfySessionBinding>;
  private readonly id = randomUUID();
  private submitted = false;
  private readonly mainScript: string;
  private inspecting = 0;
  private readonly waiting = new Set<() => void>();
  constructor(binding: OfficialComfySessionBinding,
    private readonly probe: OfficialProcessInspector = probeOfficialComfyProcess,
    private readonly canonical = physical,
    private readonly now = Date.now) {
    const url = new URL(binding.baseUrl);
    if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname)
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Official test sessions require an explicit loopback HTTP origin.');
    if (!Number.isSafeInteger(binding.pid) || binding.pid < 1 || !binding.processStartedAt
      || !Number.isFinite(Date.parse(binding.processStartedAt))) throw new Error('Session requires a live PID and exact process creation time.');
    if (!Number.isSafeInteger(binding.expiresAt) || binding.expiresAt <= now() || binding.expiresAt > now() + 60 * 60 * 1000) throw new Error('Session expiresAt must be within the next hour.');
    const toolRoot = canonical(binding.toolRoot), inputRoot = canonical(binding.inputRoot);
    if (!samePath(inputRoot, canonical(join(toolRoot, 'input')))) throw new Error('Session input root must be this Comfy installation input directory.');
    const rel = relative(toolRoot, inputRoot);
    if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..\\') || rel.startsWith('../')) throw new Error('Session input root escapes its tool root.');
    this.mainScript = canonical(join(toolRoot, 'main.py'));
    this.binding = Object.freeze({ ...binding, baseUrl: url.origin, toolRoot, inputRoot });
  }

  // A burst of previews and catalog requests cannot launch an unbounded
  // number of PowerShell processes. Each admitted caller gets its own fresh
  // inspection, including callers that queued during an earlier check.
  private async inspect(): Promise<OfficialComfyProcessProbe> {
    if (this.inspecting < 4) this.inspecting++;
    else {
      if (this.waiting.size >= 32) throw new Error(unverified);
      await new Promise<void>((resolve, reject) => {
        const admit = () => {
          clearTimeout(timer);
          this.waiting.delete(admit);
          resolve();
        };
        const timer = setTimeout(() => {
          this.waiting.delete(admit);
          reject(new Error(unverified));
        }, 8000);
        this.waiting.add(admit);
      });
    }
    try {
      if (this.now() >= this.binding.expiresAt) throw new Error('Explicit Comfy test session expired during process verification.');
      return await this.probe(this.binding);
    } finally {
      const next = this.waiting.values().next().value;
      if (next) next();
      else this.inspecting--;
    }
  }

  // Startup isolation is checked synchronously before storage is opened.
  // Repeated root checks in HTTP and queue handlers stay off the event loop.
  private async resolveLivePath(path: string): Promise<string> {
    if (this.canonical !== physical) return this.canonical(path);
    if (!isAbsolute(path)) throw new Error('Session roots must be existing absolute paths.');
    try { return await realpath(path); }
    catch { throw new Error('Session roots must be existing absolute paths.'); }
  }

  private async verifyRoots(): Promise<void> {
    const b = this.binding;
    const [root, input, linked] = await Promise.all([
      this.resolveLivePath(b.toolRoot), this.resolveLivePath(b.inputRoot), this.resolveLivePath(join(b.toolRoot, 'input')),
    ]);
    if (!samePath(root, b.toolRoot) || !samePath(input, b.inputRoot) || !samePath(linked, b.inputRoot)) {
      throw new Error('Session roots changed.');
    }
  }

  async target(configuredBaseUrl: string): Promise<OfficialComfySessionTarget> {
    const b = this.binding;
    if (this.now() >= b.expiresAt) throw new Error('Explicit Comfy test session expired. Existing queued work remains held.');
    if (new URL(configuredBaseUrl).origin !== b.baseUrl || new URL(configuredBaseUrl).pathname !== '/') throw new Error('Configured Comfy endpoint differs from the authorized session.');
    await this.verifyRoots();
    const evidence = await verifyIdentity(b, await this.inspect());
    // An input link or root can change while an asynchronous process probe is running.
    await this.verifyRoots();
    const main = await this.resolveLivePath(join(b.toolRoot, 'main.py'));
    if (!samePath(main, this.mainScript)) throw new Error('Session entry script path changed.');
    let scriptMatches = false;
    try {
      scriptMatches = evidence?.matches === true && typeof evidence.entry === 'string'
        && samePath(await this.resolveLivePath(evidence.entry), main);
    } catch { /* Only a resolvable Python entry script can authorize this session. */ }
    if (!scriptMatches || typeof evidence.port !== 'string' || Number(evidence.port) !== Number(new URL(b.baseUrl).port || 80)) {
      throw new Error('Session process command line does not match its pinned Comfy root and endpoint.');
    }
    if (this.now() >= b.expiresAt) throw new Error('Explicit Comfy test session expired during process verification.');
    return { baseUrl: b.baseUrl, pid: b.pid, toolRoot: b.toolRoot, inputRoot: b.inputRoot, sessionId: this.id };
  }

  // Stay synchronous through the one-shot claim and dispatch. Never reset on failure.
  claimSingleSubmission(sessionId: string): void {
    if (this.now() >= this.binding.expiresAt) throw new Error('Explicit Comfy test session expired before submission.');
    if (sessionId !== this.id || this.submitted) throw new Error('This one-job Comfy session has already submitted. No blind retry is permitted.');
    this.submitted = true;
  }
}

export async function officialComfySessionMutationIssue(path: string, method: string, comfyProxyRequest = false): Promise<string | null> {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return null;
  const blocked = await runBlood<boolean>('official-session', { action: 'mutation', text: path, method, proxy: comfyProxyRequest });
  if (blocked !== false) {
    return 'The temporary existing-runtime session permits one official Umbra queue submission and cancellation of its acknowledged job. Direct Comfy writes, broad queue controls and tool changes are held.';
  }
  return null;
}

export function officialComfySessionFromEnvironment(runtimeRoot: string, sourceRoot: string): OfficialComfySession | null {
  const text = process.env.UMBRA_OFFICIAL_COMFY_SESSION;
  if (!text) return null;
  const binding = JSON.parse(text) as OfficialComfySessionBinding;
  const session = new OfficialComfySession(binding);
  if (!process.env.UMBRA_ROOT) throw new Error('Existing-runtime sessions require an explicit task-owned UMBRA_ROOT.');
  assertOfficialComfySessionIsolation(runtimeRoot, sourceRoot, session.binding.toolRoot);
  return session;
}

export function assertOfficialComfySessionIsolation(runtimeRoot: string, sourceRoot: string, toolRoot: string, canonical = physical): void {
  const isolatedRoot = canonical(runtimeRoot);
  const overlap = (a: string, b: string) => {
    const inside = (base: string, child: string) => { const rel = relative(base, child); return !rel || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..\\') && !rel.startsWith('../')); };
    return inside(a, b) || inside(b, a);
  };
  if (overlap(isolatedRoot, canonical(sourceRoot))
    || overlap(isolatedRoot, canonical(resolve(toolRoot, '..', '..')))) throw new Error('Existing-runtime sessions require a separate task-owned UMBRA_ROOT with no overlap with source or personal installation data.');
}
