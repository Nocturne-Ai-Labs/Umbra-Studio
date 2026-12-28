import { newRulesInstance } from './EmbeddedRules';
import { remoteAccessPolicy } from '../backend/remoteAccessPolicy';
import { listenerAddresses, remoteAccessRuleNames, type RemoteAccessRules } from '../backend/native/RemoteAccessRules';
import { posix, win32 } from 'node:path';
import { UMBRA_UPDATE_EXIT_CODE } from '../shared/appUpdate';
import { UMBRA_MIGRATION_EXIT_CODE } from '../shared/onboarding/firstRun';
import { UMBRA_LAUNCH_READY_TIMEOUT_MS } from '../shared/umbraRuntimeLaunch';
import type { UmbraRuntimeStatus } from '../shared/umbraRuntimeHealth';
import { requireUpdateRules } from './UpdateRulesMacro' with { type: 'macro' };

// Bind only to the launcher's own native/bin at build/load time. An
// installation selected through argv, cwd or env cannot replace this policy.
type Rules = RemoteAccessRules & {
  memory: WebAssembly.Memory;
  blood_alloc(size: number, align: number): number;
  launchOptions(ptr: number, count: number, web: number, inline: number, prior: number): number;
  launchPath(stage: number, index: number, compiled: number, source: number, cli: number, env: number): number;
  launchPoll(stage: number, elapsed: number, limit: number, settled: number): number;
  launcherMode(windows: number, executable: number, child: number, terminal: number, pause: number,
    marker: number, packaged: number, disabled: number): number;
  launcherProbe(health: number, ready: number, seen: number, warned: number, elapsed: number, lost: number, slow: number): number;
  launcherMarker(matches: number, launcher: number, expected: number, age: number, grace: number): number;
  launcherExit(action: number, code: number, forced: number, reason: number, update: number, migration: number): number;
  launcherMigration(ptr: number, count: number): number;
};
const rules = newRulesInstance<Rules>(requireUpdateRules());
if (![rules.launchOptions, rules.launchPath, rules.launchPoll, ...remoteAccessRuleNames.map(name => rules[name]),
  rules.launcherMode, rules.launcherProbe, rules.launcherMarker, rules.launcherExit, rules.launcherMigration].every(fn => typeof fn === 'function')) {
  throw new Error('Missing web launcher rules. Rebuild or repair the Studio runtime before launching.');
}
const initial = rules.blood_alloc(512, 8);
let units = new Uint16Array(rules.memory.buffer, initial, 256);
function encode(text: string, length = text.length) {
  if (length > units.length) {
    const ptr = rules.blood_alloc(length * 2, 8);
    units = new Uint16Array(rules.memory.buffer, ptr, length);
  }
  for (let i = 0; i < length; i++) units[i] = text.charCodeAt(i);
  return units.byteOffset;
}

export const DEFAULT_PORT = 8212;
const listener = remoteAccessPolicy(rules, '0.0.0.0');
export const clampPort = listener.clampPort;
export const normalizeBindHost = listener.normalizeBindHost;
export const readListenerSettings = listener.bootstrap;
export const { buildListenerOrigin } = listenerAddresses(() => rules);

export function alreadyRunningExitCode(value?: string) {
  return rules.launcherNumber(1, Number(value), 0);
}

export function parseArgs(argv: string[]) {
  const options = { noOpen: false, port: DEFAULT_PORT, portExplicit: false, rootOverride: '', sourceRootOverride: '' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] || '';
    const split = arg.indexOf('=');
    const length = split < 0 ? arg.length : split;
    if (length > 14 || !arg.startsWith('--')) continue;
    const action = rules.launchOptions(encode(arg, length), length, 1, +(split >= 0), 0);
    if (!action) continue;
    const value = action & 32 ? argv[++i] : action & 16 ? arg.slice(split + 1) : '';
    switch (action & 15) {
      case 1: options.noOpen = true; break;
      case 2: options.port = clampPort(value, options.port); options.portExplicit = true; break;
      case 3: options.rootOverride = (value || '').trim(); break;
      case 4: options.sourceRootOverride = (value || '').trim(); break;
    }
  }
  return options;
}

type Env = Record<string, string | undefined>;
type Files = {
  platform: string; execPath: string; cwd: string; launcherRoot: string;
  env: Env; exists: (file: string) => boolean;
};
export const enum Mode { Compiled = 1, Relaunch = 2, Pause = 4, Development = 8 }
export function launchMode(platform: string, execPath: string, env: Env, marker = false, packaged = false) {
  return rules.launcherMode(+(platform === 'win32'), +(win32.basename(execPath).toLowerCase() === 'umbrastudio.exe'),
    +(env.UMBRA_TERMINAL_CHILD === '1'), +(env.UMBRA_LAUNCHER_IN_TERMINAL === '1'), +(env.UMBRA_PAUSE_ON_EXIT === '1'),
    +marker, +packaged, +(env.UMBRA_DEV_MODE === '0'));
}

// The host supplies paths and synchronous existence checks. Blood enumerates
// candidates in priority order. Never resolve an empty --source-root to cwd.
export function findRuntimeLayout(options: ReturnType<typeof parseArgs>, files: Files) {
  const { env, cwd, platform, execPath, exists } = files;
  const path = platform === 'win32' ? win32 : posix;
  const compiled = launchMode(platform, execPath, env) & Mode.Compiled;
  const roots = ['', options.sourceRootOverride, env.UMBRA_SOURCE_ROOT, options.rootOverride,
    env.UMBRA_ROOT, cwd, path.dirname(execPath), files.launcherRoot];
  const choose = (stage: number, index: number) => rules.launchPath(stage, index, compiled,
    +!!options.sourceRootOverride, +!!options.rootOverride, +!!env.UMBRA_ROOT);
  const labels = ['', 'UmbraServer.js', 'UmbraServer.ts'] as const;
  const checked = new Set<string>();
  for (let i = 0; ; i++) {
    const plan = choose(0, i);
    if (!plan) break;
    const candidate = roots[plan & 15];
    if (!candidate?.trim()) continue;
    const root = path.resolve(cwd, candidate);
    for (let j = 0; ; j++) {
      const entry = rules.launchPath(1, j, 0, +(!!(plan & 256)), 0, 0);
      if (!entry) break;
      const sourceRoot = entry & 4 ? path.join(root, 'resources', 'app') : root;
      const label = labels[entry & 3];
      const server = path.join(sourceRoot, label);
      if (checked.has(server)) continue;
      checked.add(server);
      if (exists(server)) return { runtimeRoot: path.resolve(cwd, roots[(plan >>> 4) & 15]!), sourceRoot,
        serverEntrypoint: { path: server, label } };
    }
  }
  const fallback = path.resolve(cwd, roots[choose(3, 0)]!);
  return { runtimeRoot: fallback, sourceRoot: fallback, serverEntrypoint: null };
}

export function findBunBinary(runtimeRoot: string, files: Pick<Files, 'platform' | 'env' | 'exists'>, locate: () => string | null) {
  const { env, platform, exists } = files;
  const path = platform === 'win32' ? win32 : posix;
  const name = rules.launchPath(4, 0, +(platform === 'win32'), 0, 0, 0) === 1 ? 'bun.exe' : 'bun';
  const candidates = ['', env.UMBRA_BUN, path.join(runtimeRoot, 'Runtime', 'Bun', platform, name),
    path.join(runtimeRoot, 'resources', 'bin', platform, name)];
  for (let i = 0; ; i++) {
    const slot = rules.launchPath(2, i, 0, 0, 0, +(env.UMBRA_ALLOW_SYSTEM_BUN === '1'));
    if (!slot) return null;
    if (slot === 4) return locate();
    const candidate = candidates[slot];
    if (candidate?.trim() && exists(candidate)) return candidate;
  }
}

export const enum Listener { Wait, Warming, Warn, Start, Reuse, Foreign, Unknown, Lost }
export async function waitForListener(
  inspect: () => Promise<UmbraRuntimeStatus>, warn: () => void,
  clock = () => performance.now(), sleep: (delay: number) => Promise<unknown> = delay => Bun.sleep(delay),
) {
  const started = clock();
  let ownedAt: number | undefined;
  let warned = false;
  for (;;) {
    const status = await inspect();
    const now = clock();
    const health = status.retryable ? 3 : status.health === 'owned' ? 1 : status.health === 'absent' ? 0 : 2;
    const action: Listener = rules.launcherProbe(health, +status.ready, +(ownedAt !== undefined), +warned,
      now - started, now - (ownedAt ?? started), UMBRA_LAUNCH_READY_TIMEOUT_MS);
    if (action === Listener.Warming || action === Listener.Warn) {
      ownedAt = now;
      if (action === Listener.Warn) { warned = true; warn(); }
    } else if (action !== Listener.Wait) return action;
    await sleep(rules.launchPoll(3, 0, 0, +warned));
  }
}

export function markerAction(matches: boolean, launcher: number, expected: number, age: number, grace: number) {
  return rules.launcherMarker(+matches, launcher, expected, age, grace);
}

export const enum Exit { Stop, Update, Migration }
export function childExit(code: number, forced: boolean, reason?: string) {
  const kind = reason === 'update' ? 1 : reason === 'migration' ? 2 : 0;
  const decide = (action: number) => rules.launcherExit(action, code, +forced, kind, UMBRA_UPDATE_EXIT_CODE, UMBRA_MIGRATION_EXIT_CODE);
  return { code: decide(0), action: decide(1) as Exit };
}

export function migrationResult(value: unknown) {
  const phase = String(value || '').trim();
  const length = Math.min(9, phase.length);
  switch (rules.launcherMigration(encode(phase, length), length)) {
    case 1: return 'complete' as const;
    case 2: return 'failed' as const;
    default: return '';
  }
}
