import { join, resolve } from 'node:path';
import { runBlood } from './BloodSession';
import { generationRules } from './GenerationRules';

export interface RemoteCommit { sha: string; date: string; message: string }
interface VersionConfig {
  portablePath: string;
  remoteRepo: string;
  remoteBranch?: string;
  displayName: string;
}
interface VersionResult {
  next: '' | 'log' | 'github' | 'heads';
  issue: '' | 'empty' | 'checkout';
  portable: boolean;
  currentRef: string;
  currentCommit: string;
  versions: { ref: string; commit: string; date: string | null; subject: string | null }[];
}

type VersionGit = (args: string[], cwd?: string) => Promise<{ ok: boolean; stdout: string }>;
type PendingFetch = { branch: string; done: Promise<'finished' | 'late'> };
const refreshes = new WeakMap<VersionGit, Map<string, PendingFetch>>();

// Fetch mutates refs and FETCH_HEAD. Two catalogs for the same checkout
// can share that mutation, but their requested limits and read results
// remain independent. An unrelated branch must wait its turn.
async function refreshVersionRefs(git: VersionGit, path: string, branch = '', waitMs?: number) {
  const api = generationRules();
  const key = process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
  let paths = refreshes.get(git);
  if (!paths) refreshes.set(git, paths = new Map());
  for (;;) {
    const active = paths.get(key);
    const step = api.toolVersionStep(4, +!!active, +(active?.branch === branch), 0);
    if (step === 1 && !active) {
      const fetch = git(['fetch', '--tags', '--force', '--prune', 'origin', ...(branch ? [branch] : [])], path);
      // Resolve waiting readers together. If the network is slow, allow
      // them to use the existing refs while the original fetch finishes.
      const done = new Promise<'finished' | 'late'>((resolve, reject) => {
        const timer = setTimeout(() => resolve('late'), waitMs ?? api.toolVersionStep(5, 0, 0, 0));
        const release = () => {
          clearTimeout(timer);
          if (paths.get(key)?.done === done) paths.delete(key);
        };
        void fetch.then(() => { release(); resolve('finished'); }, error => { release(); reject(error); });
      });
      paths.set(key, { branch, done });
      await done;
      return;
    }
    if (step === 2 && active) { await active.done; return; }
    if (step !== 3 || !active) throw new Error('Unexpected version refresh action.');
    if (await active.done.catch(() => undefined) === 'late') return;
  }
}

export async function loadToolVersions(
  config: VersionConfig, toolPath: string, local: boolean, requested: number,
  git: VersionGit,
  commits: (repo: string, branch: string, limit: number) => Promise<RemoteCommit[]>,
  refreshWaitMs?: number,
) {
  const limit = generationRules().toolVersionStep(3, 0, 0, Number(requested));
  const read = async (args: string[], cwd?: string) => {
    const row = await git(args, cwd);
    return row.ok ? row.stdout : '';
  };
  const reduce = (source: string, text: string, remote: RemoteCommit[] = [], commit = '', tag = '') =>
    runBlood<VersionResult>('tool-runtime', { action: 'versions', source, text, remote, commit, tag, limit }, { lane: 'versions' });
  let result: VersionResult;
  if (local) {
    // Refresh first, then independent read-only commands may run together.
    const branch = config.remoteBranch;
    await refreshVersionRefs(git, toolPath, branch, refreshWaitMs);
    const [commit, tag, tags, remote] = await Promise.all([
      read(['rev-parse', '--short', 'HEAD'], toolPath),
      read(['describe', '--tags', '--exact-match'], toolPath),
      read(['for-each-ref', '--sort=-creatordate', '--format=%(refname:strip=2)|%(objectname:short)|%(creatordate:iso8601)|%(subject)', 'refs/tags'], toolPath),
      commits(config.remoteRepo, branch || 'master', Math.min(limit, 100)),
    ]);
    result = await reduce('tags', tags, remote, commit, tag);
    if (result.next === 'log') {
      const log = await read(['log', `--max-count=${limit}`, '--date=iso8601', '--pretty=format:%h|%ad|%s'], toolPath);
      result = await reduce('log', log, remote, commit, tag);
    }
  } else {
    result = await reduce('remote', await read(['ls-remote', '--tags', '--refs', config.remoteRepo]));
    if (result.next === 'github') {
      result = await reduce('github', '', await commits(config.remoteRepo, config.remoteBranch || 'main', limit));
    }
    if (result.next === 'heads') {
      result = await reduce('heads', await read(['ls-remote', '--heads', config.remoteRepo]));
    }
  }
  if (result.next) throw new Error('Unexpected version catalog action.');
  const { portable, currentRef, currentCommit, versions, issue } = result;
  return {
    path: portable ? config.portablePath : toolPath, currentRef, currentCommit, versions, available: !issue,
    unavailableReason: issue === 'checkout'
      ? `${config.displayName} version catalog is unavailable until a git checkout is installed.`
      : issue === 'empty' ? `${config.displayName} does not currently expose any switchable versions.` : null,
  };
}

export function toolUpdateAvailable(current: string, latest: string, pytorch = false) {
  return runBlood<boolean>('tool-runtime', { action: 'newer', current, latest, pytorch });
}

export function classifyToolOwnership(trackedAlive: boolean, signaturePids: number[], portPids: number[], ownedPids: number[]) {
  return runBlood<{
    kind: 'owned' | 'external-compatible' | 'unknown-port' | 'stopped';
    externalPids: number[]; unknownPortPids: number[]; portOpen: boolean;
  }>('tool-runtime', { action: 'ownership', trackedAlive, signaturePids, portPids, ownedPids });
}

type Capability = { supportsCorsHeader: boolean; supportsDisableAutoLaunch: boolean; supportsPreviewMethod: boolean };
export function comfyLaunchFlags(host: string, port: number, origin: string, vram: unknown, attention: string, sage: boolean, capability: Capability | null) {
  return runBlood<string[]>('tool-runtime', {
    action: 'comfy', host, port, origin, vram: String(vram ?? ''), attention, sage,
    supportsCorsHeader: capability?.supportsCorsHeader, supportsDisableAutoLaunch: capability?.supportsDisableAutoLaunch,
    supportsPreviewMethod: capability?.supportsPreviewMethod,
  });
}

type ToolkitState = 'node' | 'dependencies' | 'assets' | 'probe' | 'python' | 'launch' | 'canceled';
type ToolkitPlan = { state: ToolkitState; environment: string; args: string[] };
type Evidence = { prefix: string; version: string };
const canonical = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);

async function toolkitPython(directory: string, environment: string) {
  return runBlood<Evidence | null>('tool-probe', { action: 'toolkit-python', directory, environment },
    { lane: 'toolkit-python', timeoutMs: 10_000 });
}

export async function toolkitLaunchPlan(root: string, port: number, node: boolean, target: string,
  current: () => boolean, inspect = toolkitPython): Promise<ToolkitPlan> {
  const directory = process.platform === 'win32' ? resolve(root).replaceAll('\\', '/') : resolve(root);
  const check = (environment = '', version = '') => runBlood<ToolkitPlan>('tool-runtime',
    { action: 'toolkit', directory, port, node, target, environment, version }, { lane: 'toolkit' });
  const canceled: ToolkitPlan = { state: 'canceled', environment: '', args: [] };
  if (!current()) return canceled;
  const plan = await check();
  if (!current()) return canceled;
  if (plan.state !== 'probe') return plan;
  const { environment } = plan;
  const evidence = await inspect(directory, environment).catch(() => null);
  if (!current()) return canceled;
  if (!evidence?.prefix || canonical(evidence.prefix) !== canonical(join(directory, environment))) {
    return { state: 'python', environment: '', args: [] };
  }
  const verified = await check(environment, evidence.version);
  return current() ? verified : canceled;
}
