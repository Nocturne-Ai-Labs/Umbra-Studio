import { newRulesInstance } from '../launcher/EmbeddedRules';
import { basename, dirname } from 'node:path';
import { hasManagedRules } from '../updater/ManagedRulesMacro' with { type: 'macro' };

const verified = hasManagedRules();
const exportsRequired = ['dependencyPlatform', 'dependencyAsset', 'dependencyCandidate', 'dependencyToolPath', 'dependencyEnvironment',
  'toolkitPrepare', 'toolkitSqlite', 'toolkitText', 'toolkitDatasets', 'mediaArchivePage', 'mediaArchiveCheck',
  'dependencyNode', 'dependencySage', 'dependencyRepair',
  'comfySetupBatch', 'comfySetupCheckout', 'comfySetupNode', 'comfySetupManaged', 'comfySetupPins', 'comfySetupSource', 'comfySetupPlaceholder',
  'setupFlowMask', 'setupPython', 'setupArchive', 'setupCheckout', 'setupNodeResult', 'setupNodeGate', 'setupMaintenance', 'setupHelpers',
  'pythonRuntimeStep', 'pythonRuntimePaths', 'pythonRuntimeStatus', 'pythonUpgradeStep', 'pythonUpgradeRecovery',
  'provisionJournal', 'maintenanceArgs', 'maintenanceShutdown', 'maintenanceProcess',
  'provisionSwap', 'provisionPath', 'provisionVersion'] as const;
type Dependencies = Record<typeof exportsRequired[number], (...args: number[]) => number> & {
  memory: WebAssembly.Memory;
  blood_alloc(length: number, alignment: number): number;
};
const badPolicy = () => new Error('Missing or incompatible setup dependency rules. Build or repair Studio before retrying.');

// The wrappers in a fresh source checkout can run before the first Blood
// build. Only a missing module in that layout permits bootstrap. A stale,
// malformed or redirected module, package or detached bundle must fail.
function load() {
  const root = dirname(import.meta.dir);
  if (!verified && basename(import.meta.path) === 'DependencyPolicy.ts' && basename(import.meta.dir) === 'setup'
      && !(basename(root).toLowerCase() === 'app' && basename(dirname(root)).toLowerCase() === 'resources')) return;
  if (!verified) throw badPolicy();
  const rules = newRulesInstance<Dependencies>(verified);
  if (exportsRequired.some(name => typeof rules[name] !== 'function')) throw badPolicy();
  return rules;
}
const api = load();
export { api as setupRules };
const platformId = (platform: string) => platform === 'win32' ? 1 : platform === 'linux' ? 2 : 0;

export function setupSupported(platform: string) {
  const os = platformId(platform);
  return Boolean(api ? api.dependencyPlatform(0, os, 0, 0) : os);
}

const probes = ['py -3.11', 'python3.11', 'py -3', 'python3', 'python'];
export function pythonProbes(platform: string) {
  if (!api) return platform === 'win32' ? [...probes] : platform === 'linux' ? [probes[1], probes[3], probes[4]] : [];
  const list: string[] = [];
  for (let i = 0; i <= probes.length; i++) {
    const id = api.dependencyPlatform(1, platformId(platform), i, 0);
    if (!id) return list;
    if (!probes[id - 1]) throw badPolicy();
    list.push(probes[id - 1]);
  }
  throw badPolicy();
}

export function torchIndexes(tool: 'comfyui' | 'aitoolkit', nvidia = false, platform: string = process.platform) {
  const os = platformId(platform);
  if (!api) return !os ? [] : tool === 'comfyui' ? ['cu131', 'cu130', 'cu128', 'cu126', 'cu124', 'cpu']
    : nvidia ? ['cu130', 'cu126'] : ['cpu'];
  const list: string[] = [];
  for (let i = 0; i <= 6; i++) {
    const id = api.dependencyPlatform(tool === 'comfyui' ? 2 : 3, os, i, +nvidia);
    if (!id) return list;
    if (![131, 130, 128, 126, 124, 1].includes(id)) throw badPolicy();
    list.push(id === 1 ? 'cpu' : 'cu' + id);
  }
  throw badPolicy();
}

type Asset = { name?: string; browser_download_url?: string };
let assetBuffer = 0;
function assetRank(name: string, platform: string, arm: boolean) {
  const os = platformId(platform);
  if (!api) {
    if (!os || !/^cpython-3\.11\.\d/.test(name)) return 0;
    const arch = arm ? '-aarch64-' : '-x86_64-';
    const suffixes = os === 1 ? ['pc-windows-msvc-install_only.tar.gz', 'pc-windows-msvc-install_only_stripped.tar.gz']
      : ['unknown-linux-gnu-install_only.tar.gz', 'unknown-linux-musl-install_only.tar.gz'];
    return 1 + suffixes.findIndex(end => name.endsWith(arch + end));
  }
  assetBuffer ||= api.blood_alloc(256, 16);
  if (!assetBuffer) throw badPolicy();
  // Only bounded ASCII leaf names reach this path. Never pass URLs to WASM.
  new Uint8Array(api.memory.buffer, assetBuffer, name.length).set(Buffer.from(name, 'ascii'));
  return api.dependencyAsset(assetBuffer, name.length, os, +arm);
}

export function portablePythonAsset(assets: readonly Asset[], platform: string, arch: string) {
  let best: Required<Asset> | undefined;
  for (const asset of assets) {
    const name = asset?.name, url = asset?.browser_download_url;
    if (typeof name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,254}$/.test(name)
        || typeof url !== 'string' || !/^https:\/\/github\.com\/(?:indygreg|astral-sh)\/python-build-standalone\/releases\/download\/[a-zA-Z0-9][a-zA-Z0-9._+-]*\/[^/?#\s]+$/.test(url)) continue;
    try { if (decodeURIComponent(url.slice(url.lastIndexOf('/') + 1)) !== name) continue; }
    catch { continue; }
    const rank = assetRank(name, platform, arch === 'arm64');
    const candidate = { name, browser_download_url: url };
    if (rank === 1) return candidate;
    if (rank === 2) best ??= candidate;
  }
  return best;
}

let directoryPage = 0;
export function selectToolDirectory(entries: string[], patterns: string[]): string | undefined {
  const names = entries.map(name => name.toLowerCase());
  for (const pattern of patterns) {
    const key = pattern.toLowerCase();
    if (!api) {
      let index = names.indexOf(key);
      if (index < 0) index = names.findIndex(name => name.startsWith(key));
      if (index < 0) index = names.findIndex(name => name.includes(key));
      if (index >= 0) return entries[index];
      continue;
    }
    let rank = 0, selected = -1;
    for (let base = 0; base < entries.length && rank < 3; base += 256) {
      directoryPage ||= api.blood_alloc(2048, 16);
      if (!directoryPage) throw badPolicy();
      const page = new Int32Array(api.memory.buffer, directoryPage, 2 * Math.min(256, entries.length - base));
      for (let i = 0; i < page.length; i += 2) {
        const name = names[base + i / 2];
        page[i] = name.indexOf(key);
        page[i + 1] = name.length;
      }
      const result = api.dependencyToolPath(directoryPage, page.length, key.length, rank);
      rank = Math.floor(result / 512);
      if (result % 512) selected = base + result % 512 - 1;
    }
    if (selected >= 0) return entries[selected];
  }
}

export function portableScore(path: string) {
  const p = path.replaceAll('\\', '/');
  const a = +p.includes('/python/install/'), b = +p.includes('/install/'), c = +p.includes('/bin/');
  return api ? api.dependencyCandidate(0, a, b, c, p.length) : 50 * a + 20 * b + 10 * c - p.length / 1000;
}
type Version = { major: number; minor: number };
export function isPython311Version({ major, minor }: Version) {
  return api ? !!api.dependencyCandidate(1, major, minor, 0, 0) : major === 3 && minor === 11;
}
export function newerCuda(next: Version, current: Version) {
  return api ? !!api.dependencyCandidate(2, next.major, next.minor, current.major, current.minor)
    : next.major > current.major || (next.major === current.major && next.minor > current.minor);
}

export function pipRepair(comfy: boolean, toolkit: boolean) {
  const step = api ? api.dependencyEnvironment(0, +comfy, +toolkit, 0, 0) : comfy ? 1 : toolkit ? 2 : 3;
  if (step < 1 || step > 3) throw badPolicy();
  return (['', 'comfy-upgrade', 'toolkit-upgrade', 'refresh'] as const)[step];
}
export function toolkitEnvironment(healthy: boolean, upgrade: boolean) {
  return api ? api.dependencyEnvironment(1, 1, +healthy, +upgrade, 0) === 1 : healthy && !upgrade;
}
export function installTorch(marker: boolean, probe: () => boolean) {
  if (!api) return !marker && !probe();
  const step = api.dependencyEnvironment(2, +marker, 0, 0, 0);
  return step === 2 && api.dependencyEnvironment(2, 0, 1, +probe(), 0) === 3;
}
export function reuseRequirements(marker: boolean, matches: boolean) {
  return api ? api.dependencyEnvironment(3, 1, +marker, +matches, 0) === 1 : marker && matches;
}
export function reuseHelpers(matches: boolean, verify: () => boolean) {
  const verified = matches && verify();
  return api ? api.dependencyEnvironment(4, +matches, +verified, 0, 0) === 1 : verified;
}

const nodeActions = ['skip', 'hold', 'missing', 'warn', 'incomplete', 'requirements', 'dasiwa', 'umbra', 'worldmirror'] as const;
export function nodeDependency(name: string, skipGpu: boolean, selected: boolean, required: boolean, failed: boolean,
  targeted: boolean, exists: () => boolean, complete: () => boolean) {
  const recipe = ['ComfyUI-DaSiWa-Nodes', 'Umbra-Nodes', 'ComfyUI_HYWorld2'].indexOf(name) + 1;
  if (!api) {
    if (skipGpu || (!selected && !required)) return 'skip';
    if (failed) return required ? 'hold' : 'skip';
    if (!exists()) return required ? 'missing' : 'warn';
    if (targeted && !complete()) return 'incomplete';
    return nodeActions[5 + recipe];
  }
  const decide = (present: number, init: boolean) =>
    api.dependencyNode(+skipGpu, +selected, +required, +failed, present, +targeted, +init, recipe);
  let step = decide(2, false);
  if (step === 9) {
    const present = exists();
    step = decide(+present, present && targeted && complete());
  }
  if (!nodeActions[step]) throw badPolicy();
  return nodeActions[step];
}

export function sageWheel(torch: string, cuda: string, python: string, arch: string) {
  const t = Number(/^2\.(\d+)\./.exec(torch)?.[1]);
  const p = Number(/^3\.(\d+)\./.exec(python)?.[1]);
  const variant = ['12.8', '13.0'].indexOf(cuda) + 1;
  return api ? api.dependencySage(0, 1, +(arch === 'x64'), t, p, variant, 0, 0) !== 0
    : arch === 'x64' && t >= 10 && t <= 14 && p >= 10 && p <= 14 && !!variant;
}
export function sageCpp20(windows: boolean, torch: string) {
  const minor = Number(/^2\.(\d{2})\./.exec(torch)?.[1]);
  return api ? !!api.dependencySage(1, +windows, 0, minor, 0, 0, 0, 0) : !windows && minor >= 14 && minor <= 99;
}
export function cudaMismatch(torch: string, toolkit: string) {
  const cuda = torch !== 'unknown' && torch !== 'cpu', present = toolkit !== 'unknown' && toolkit !== 'not-found';
  const same = torch.startsWith(toolkit.split('.')[0] + '.');
  return api ? !!api.dependencySage(2, 0, 0, 0, 0, +cuda, +present, +same) : cuda && present && !same;
}

export function migrationNodes<T extends { name: string; isSymbolicLink(): boolean; isDirectory(): boolean }>(entries: readonly T[]) {
  return entries.filter(entry => {
    const linked = entry.isSymbolicLink(), disabled = entry.name.endsWith('.disabled'), directory = entry.isDirectory();
    const hidden = entry.name.startsWith('.') || entry.name === '__pycache__';
    const step = api ? api.dependencyEnvironment(5, +linked, +disabled, +directory, +hidden)
      : linked && !disabled ? 2 : !disabled && directory && !hidden ? 1 : 0;
    if (step === 2) throw new Error('Linked custom nodes require review before Python migration. Their files were preserved.');
    return step === 1;
  });
}

export function migrationPackages(rows: [string, string][]) {
  const names = ['sageattention', 'triton', 'triton-windows', 'xformers', 'flash-attn'];
  const seen = new Map<string, string>();
  const restore: [string, string][] = [], last: [string, string][] = [];
  for (const [rawName, version] of rows) {
    const name = rawName.toLowerCase().replace(/[_.]/g, '-');
    const known = names.includes(name), valid = typeof version === 'string' && /^[0-9][A-Za-z0-9.!+_-]*$/.test(version);
    const conflict = seen.has(name) && seen.get(name) !== version, sage = name === 'sageattention';
    const step = api ? api.dependencyEnvironment(6, +known, +valid, +conflict, +sage)
      : !known || !valid ? 0 : conflict ? 1 : sage ? 3 : 2;
    if (!step) throw new Error('Unverified attention dependency version.');
    if (step === 1) throw new Error(`Multiple ${name} versions require review before migration.`);
    if (seen.has(name)) continue;
    seen.set(name, version);
    (step === 3 ? last : restore).push([name, version]);
  }
  return { restore: restore.concat(last), imports: [...seen.keys()].map(name =>
    name.replace('triton-windows', 'triton').replace('flash-attn', 'flash_attn')), sage: seen.has('sageattention') };
}

export function backgroundRepair(verified: boolean, required: boolean, automatic: boolean, status: string, constrained: boolean) {
  const held = status === 'held', validate = status === 'validation-required';
  const action = api ? api.dependencyRepair(+verified, +required, +automatic, +held, +constrained, +validate)
    : verified ? 1 : !required && !automatic ? 2 : held ? 3 : constrained || validate ? 4 : 5;
  if (action < 1 || action > 5) throw badPolicy();
  return (['', 'verified', 'optional', 'held', 'repair', 'prepare'] as const)[action];
}
