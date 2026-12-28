import { setupRules } from './DependencyPolicy';

type Rules = {
  memory: WebAssembly.Memory;
  blood_alloc(size: number, alignment: number): number;
  fizgigSession(facts: number): number;
  fizgigControl(op: number, state: number, fact: number): number;
  fizgigEnvironment(ptr: number, length: number, continuation: number): number;
  fizgigLegacy(kind: number, original: number, size: number, current: number, length: number): number;
  fizgigUpdate(op: number, flags: number): number;
};
// Share the setup instance and its source-only bootstrap layout check.
// Missing or invalid ABI in a package must fail before any process runs.
const runtime = setupRules as (NonNullable<typeof setupRules> & Rules) | undefined;
if (runtime) {
  for (const name of ['fizgigSession', 'fizgigControl', 'fizgigEnvironment', 'fizgigLegacy', 'fizgigUpdate'] as const) {
    if (typeof runtime[name] !== 'function') throw new Error('Missing Fizgig rules. Rebuild or repair the Studio runtime.');
  }
}
function rules() {
  if (!runtime) throw new Error('Fizgig rules are unavailable. Build the Studio runtime first.');
  return runtime;
}

export const enum Session {
  Running = 1, Verified = 2, Owned = 4, Healthy = 8, CanStop = 16,
  Unverified = 32, Missing = 64, Occupied = 128,
  CheckOwner = 256, CheckApp = 512, CheckIdle = 1024,
}
type Listener = { state: 'closed' | 'listening' | 'unknown' };
type Owner = () => Promise<number | null>;
type Busy = () => Promise<boolean | null>;

export async function observeFizgig(probes: Listener[], alive: boolean, ready: boolean, owner: Owner,
  health: () => Promise<boolean>, busy: Busy) {
  const api = rules();
  let facts = +alive << 2 | +ready << 3;
  for (const probe of probes) facts |= probe.state === 'listening' ? 1 : probe.state === 'unknown' ? 2 : 0;
  let pid: number | null = null;
  for (;;) {
    const state = api.fizgigSession(facts);
    switch (state) {
      case Session.CheckOwner:
        pid = await owner();
        facts |= 16 | +(pid !== null) << 5 | +(pid !== null && pid > 0) << 6;
        break;
      case Session.CheckApp:
        facts |= 128 | +(await health()) << 8;
        break;
      case Session.CheckIdle:
        facts |= 512 | +(await busy() === false) << 10;
        break;
      default: return { state, pid };
    }
  }
}

export function checkFizgigStart(starting: boolean, alive: boolean) {
  if (rules().fizgigControl(0, +starting, +alive)) throw new Error('Fizgig is already starting or running.');
}

export async function launchRequired(state: number, status: { ready: boolean; error: string }, probe: () => Promise<Listener[]>) {
  const api = rules();
  switch (api.fizgigControl(1, state, +status.ready)) {
    case 1: return false;
    case 2: throw new Error(status.error);
    case 3: if (!api.fizgigControl(3, 0, +(await probe()).some(p => p.state !== 'closed'))) return true;
  }
  throw new Error('Fizgig port is busy or unverified. No existing process was changed.');
}

// The final comparison and the signal must run in the same turn. Do not
// return an authorized PID across an await or accept a replacement owner.
export async function stopFizgig(state: number, pid: number | null, owner: Owner, busy: Busy, stop: (pid: number) => void) {
  const api = rules();
  let step = api.fizgigControl(2, 0, state);
  for (;;) {
    switch (step) {
      case 1: case 3:
        step = api.fizgigControl(2, step, +(pid !== null && pid > 0 && await owner() === pid));
        break;
      case 2: step = api.fizgigControl(2, step, +(await busy() === false)); break;
      case 4: stop(pid!); return;
      case 6: throw new Error('Fizgig process changed. Refresh its status.');
      case 7: throw new Error('Finish or pause training in Fizgig before closing it. No training was stopped.');
      default: throw new Error('Cannot verify control of this Fizgig session. It has been left running.');
    }
  }
}

// A clean source tree can inspect existing installations before its first
// build. Studio session control always requires the embedded policy.
export function checkFizgigIdle(portBusy: boolean, scan?: { ok: boolean; active: boolean }) {
  const result = !runtime ? (portBusy ? 1 : !scan ? 0 : !scan.ok ? 2 : scan.active ? 3 : 0)
    : scan ? rules().fizgigControl(3, 1, +scan.ok | +scan.active << 1) : rules().fizgigControl(3, 0, +portBusy);
  if (result === 1) throw new Error('Close Fizgig and its training workers before maintenance. Its port is occupied or could not be verified.');
  if (result === 3) throw new Error('Fizgig or a training worker is still running. Finish training and close it before maintenance.');
  if (result) throw new Error('Could not verify that Fizgig training has stopped. No files were changed.');
}

let marker: number | undefined;
export function fizgigEnvironment(value: unknown): string {
  if (typeof value === 'string' && value.length) {
    if (!runtime) {
      if (/^venv(?:-umbra-[a-f0-9-]+)?$/.test(value)) return value;
    } else {
      const api = rules();
      const capacity = 512;
      marker ??= api.blood_alloc(capacity * 2, 8);
      if (!marker) throw new Error('Unable to allocate the Fizgig verification buffer.');
      const page = new Uint16Array(api.memory.buffer, marker, capacity);
      for (let start = 0; start < value.length; start += capacity) {
        const size = Math.min(capacity, value.length - start);
        for (let i = 0; i < size; i++) page[i] = value.charCodeAt(start + i);
        if (!api.fizgigEnvironment(marker, size, +(start !== 0))) break;
        if (start + size === value.length) return value;
      }
    }
  }
  throw new Error('Invalid Fizgig environment record.');
}

// git show is already limited to 1 MiB. A genuine guard adds less than 512
// bytes. Never truncate a longer, separately edited file to fit the page.
let legacy: number | undefined;
const maxSource = 1024 * 1024;
const encoder = new TextEncoder();
export function legacyFizgigEdit(kind: number, original: string, current: string) {
  if (current.length <= original.length || current.length - original.length > 512 ||
    !current.isWellFormed() || !original.isWellFormed()) return false;
  if (!runtime) return current === bootstrapLegacy(kind, original);
  const api = runtime;
  legacy ??= api.blood_alloc(maxSource * 2 + 512, 16);
  if (!legacy) throw new Error('Unable to allocate the Fizgig verification buffer.');
  const old = encoder.encodeInto(original, new Uint8Array(api.memory.buffer, legacy, maxSource));
  const ptr = legacy + maxSource;
  const now = encoder.encodeInto(current, new Uint8Array(api.memory.buffer, ptr, maxSource + 512));
  return old.read === original.length && now.read === current.length &&
    api.fizgigLegacy(kind, legacy, old.written, ptr, now.written) === 1;
}

// Compatibility for a source-only setup-tools run before the first build.
// A legacy guard is compared in memory only, never installed or patched.
function bootstrapLegacy(kind: number, source: string): string {
  const guidance = 'Fizgig is managed by Umbra. Finish training and close Fizgig, then open Umbra Setup > Advanced > Tools > Fizgig > Update. Setup installs the reviewed version and verifies its dependencies.';
  if (kind === 1) return source.replace(/^@echo off\n/i, `@echo off\nif exist "%~dp0.umbra-environment.json" (\n  echo ${guidance.replaceAll('>', '^>')}\n  pause\n  exit /b 1\n)\n`);
  if (kind === 2) return source.replace(/^(#![^\n]+\n)/, `$1if [ -e "$(dirname "$0")/.umbra-environment.json" ]; then\n    printf '%s\\n' '${guidance}'\n    exit 1\nfi\n`);
  if (kind === 3) return source.replace('HERE = os.path.dirname(os.path.abspath(__file__))\n', `HERE = os.path.dirname(os.path.abspath(__file__))\nif os.path.exists(os.path.join(HERE, ".umbra-environment.json")):\n    print(${JSON.stringify(guidance)})\n    sys.exit(1)\n`);
  if (kind === 4) return source.replace('    return {"version": v or "unknown", "update": how,', `    if os.path.exists(os.path.join(BASE_DIR, ".umbra-environment.json")):\n        how = ${JSON.stringify(guidance)}\n    return {"version": v or "unknown", "update": how,`);
  if (kind !== 5) return source;
  return source.replace('def _update_how():\n', `def _update_how():\n    if os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", ".umbra-environment.json")):\n        return ${JSON.stringify(guidance)}\n`);
}

export const enum Update { Alias, Branch, Worktree, Revision }
export function fizgigUpdate(op: Update, flags: number) {
  if (runtime) return runtime.fizgigUpdate(op, flags);
  if (op === Update.Alias) {
    if ((flags & 3) !== 3 || flags & 8) return 0;
    if (!(flags & 4)) return 1;
    return !(flags & 16) ? 3 : flags & 32 ? 2 : 4;
  }
  if (op === Update.Branch) {
    if (!(flags & 1)) return 0;
    if (!(flags & 2)) return 3;
    if (!(flags & 4)) return 0;
    if (!(flags & 8)) return 4;
    if ((flags & 48) === 16) return 1;
    if ((flags & 48) !== 32) return 0;
    if (!(flags & 64)) return 5;
    return (flags & 896) === 896 ? 2 : 0;
  }
  if (op === Update.Worktree) return +(!(flags & 1) || (flags & 14) === 14);
  if (op === Update.Revision) return !(flags & 1) ? 1 : flags & 2 ? (flags & 8 ? 2 : 1) : +(!!(flags & 4));
  return 0;
}

// The source-only bootstrap can read existing installations before
// building the first rules artifact. Keep the status shape identical.
export function fizgigDiscovery(sources: number, interpreter: boolean, verify: boolean, result?: boolean) {
  if (!runtime) {
    if (sources !== 15) return 0;
    if (!interpreter || !verify) return 1;
    return result === undefined ? 2 : result ? 3 : 1;
  }
  return rules().fizgigControl(4, sources | +interpreter << 4 | +verify << 5,
    result === undefined ? 0 : result ? 3 : 1);
}

// symbolic-ref -q reports 1 for detached HEAD and show-ref --verify
// --quiet reports 1 for a missing branch. Other failures are inconclusive.
type Git = (args: string[]) => { status: number | null; stdout: string };
export function reconcileFizgigBranch(run: Git) {
  const branch = 'umbra-native-updates';
  let ref = '';
  let facts = +(run(['symbolic-ref', '-q', 'HEAD']).status === 1);
  for (;;) {
    const plan = fizgigUpdate(Update.Branch, facts);
    switch (plan) {
      case 3: {
        const upstream = run(['symbolic-ref', 'refs/remotes/origin/HEAD']);
        ref = upstream.stdout?.trim() || '';
        const valid = upstream.status === 0 && ref.startsWith('refs/remotes/origin/') && ref !== 'refs/remotes/origin/';
        facts |= 2 | +valid << 2;
        break;
      }
      case 4: {
        const exists = run(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).status;
        facts |= 8 | +(exists === 1) << 4 | +(exists === 0) << 5;
        break;
      }
      case 5: {
        const tracked = run(['rev-parse', branch]);
        const head = run(['rev-parse', 'HEAD']);
        const known = (result: ReturnType<Git>) => result.status === 0 && !!result.stdout?.trim();
        facts |= 64 | +known(tracked) << 7 | +known(head) << 8 | +(tracked.stdout?.trim() === head.stdout?.trim()) << 9;
        break;
      }
      case 1: case 2:
        if (run(plan === 2 ? ['switch', branch] : ['switch', '-c', branch]).status === 0) {
          run(['branch', '--set-upstream-to', ref.slice('refs/remotes/'.length), branch]);
        }
        return;
      default: return;
    }
  }
}
