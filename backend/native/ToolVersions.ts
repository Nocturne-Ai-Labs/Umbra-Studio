import { isAbsolute, join, relative, resolve } from 'node:path';
import type { ToolOperationClaim } from '../ToolOperationAdmission';
import { generationRules } from './GenerationRules';
import { runBlood } from './BloodSession';
import { toolUpdateAvailable, type loadToolVersions } from './ToolRuntime';

type Reply<R> = (body: unknown, status?: number) => R;
type Tool = 'comfyui';
type Catalog = Awaited<ReturnType<typeof loadToolVersions>>;
interface VersionIO {
  portableRoot: string;
  catalog(limit: number): Promise<Catalog>;
  claim(tool: Tool, action: string): ToolOperationClaim | null;
  busy(tool: Tool): unknown;
  status(tool: Tool): Promise<{ running: boolean }>;
  invalidate(): void;
  launch(action: string, args: string[], tool: Tool, claim: ToolOperationClaim): { id: string; status: string };
}
type VersionRequest = { read: true; limit: string | null } | { read: false; host: boolean; body: Pick<Request, 'json'> };

const invalid = () => new Error('Invalid Studio tool version decision.');
let pointer: number | undefined;
const chunk = 1024;

// Keep the old unlimited ASCII ref grammar. A fresh view on each call
// tolerates another adapter growing shared memory between requests.
function validRef(ref: string) {
  const api = generationRules();
  pointer ??= api.blood_alloc(chunk, 16);
  if (!pointer) throw invalid();
  const bytes = new Uint8Array(api.memory.buffer, pointer, chunk);
  for (let offset = 0;; offset += chunk) {
    const length = Math.min(ref.length - offset, chunk);
    for (let i = 0; i < length; i++) bytes[i] = Math.min(255, ref.charCodeAt(offset + i));
    const result = api.toolVersionRef(pointer, length, +(offset > 0));
    if (result !== 3 || offset + length === ref.length) return result;
  }
}

const steps = [
  'invalid', 'denied', 'read', 'required', 'malformed', 'claim', 'busy', 'catalog',
  'reply', 'unavailable', 'portable', 'annotate', 'outside', 'status', 'running', 'launch',
] as const;

export async function toolVersionRequest<R>(req: VersionRequest, io: VersionIO, reply: Reply<R>) {
  const api = generationRules();
  const decide = (phase: number, result: number) => steps[api.toolVersionStep(req.read ? 1 : 2, phase, result, 0)];
  const tool = 'comfyui';
  const action = 'set_comfyui_version';
  let next = decide(0, req.read === false ? +req.host : 1);
  if (next === 'denied') return reply({ error: 'Tool version switching is only available from the host PC.' }, 403);
  let claim: ToolOperationClaim | null = null;
  let transferred = false;
  let ref = '';
  try {
    if (next === 'read' && req.read === false) {
      const body = await req.body.json() as { ref?: unknown };
      ref = String(body?.ref || '').trim();
      next = decide(1, validRef(ref));
      if (next === 'required') return reply({ error: 'Version reference is required' }, 400);
      if (next === 'malformed') return reply({ error: 'Invalid version reference format' }, 400);
      if (next !== 'claim') throw invalid();
      claim = io.claim(tool, action);
      next = decide(2, +!!claim);
      if (next === 'busy') return reply(io.busy(tool), 409);
    }
    if (next !== 'catalog' || (!req.read && !claim)) throw invalid();
    const catalog = await io.catalog(req.read ? parseInt(req.limit || '300', 10) : 1);
    next = decide(3, +catalog.available);
    if (next === 'unavailable') return reply({ error: catalog.unavailableReason || 'ComfyUI versions are unavailable.' }, 404);
    if (next === 'portable') {
      const rel = relative(resolve(io.portableRoot), resolve(catalog.path));
      next = decide(4, +(!rel.startsWith('..') && !isAbsolute(rel)));
    }
    if (next === 'reply') return reply(catalog);
    if (next === 'annotate' || next === 'outside') {
      const error = `ComfyUI version switching is only available for portable installs under ${io.portableRoot.replaceAll('\\', '/')}.`;
      return next === 'annotate'
        ? reply({ ...catalog, available: false, unavailableReason: error, path: catalog.path })
        : reply({ error, path: catalog.path }, 400);
    }
    if (next !== 'status' || !claim) throw invalid();
    next = decide(5, +(await io.status(tool)).running);
    if (next === 'running') return reply({ error: 'Stop ComfyUI before switching versions.' }, 400);
    if (next !== 'launch') throw invalid();
    io.invalidate();
    const job = io.launch(action, ['set-comfyui-version', ref], tool, claim);
    transferred = true;
    return reply({ success: true, actionId: job.id, status: job.status, action, tool, ref });
  } finally {
    if (!transferred) claim?.release();
  }
}

type Detected = { detected: boolean; path: string };
type Installation = 'comfyui' | 'aitoolkit';
export type VersionSource = Installation | 'h3';
interface UpdateIO {
  now(): number;
  skip(): boolean;
  detect(): Promise<Record<Installation, Detected>>;
  comfy(): Promise<Detected>;
  accessible(path: string): Promise<boolean>;
  blackwell(): Promise<boolean | null>;
  wheels(cuda: string): Promise<string>;
  local(probe: 'git' | 'torch', path: string): Promise<string | null>;
  latest(tool: VersionSource): Promise<string | null>;
  log(line: string): void;
}

type Update = {
  tool: string; currentVersion: string; latestVersion: string; hasUpdate: boolean;
  updateType: 'pytorch' | 'tool'; details: string;
};
interface Projection {
  pytorch: { latestVersion: string; cudaVersion: string };
  tools: Update[];
  pending: { tool: string; type: Update['updateType']; from: string; to: string }[];
}
type CatalogCheck = Projection & { lastChecked: number };
type H3Check = { latestCommit: string | null; updateAvailable: boolean };

const cacheSteps = ['invalid', 'skip', 'hit', 'join', 'load', 'publish', 'discard'] as const;

// Each cache owns at most one current promise. Invalidation and refresh
// detach an older flight without letting its finally clear the new one.
function cache<T>(op: 1 | 2, now: () => number, published?: (value: T) => number) {
  let cached: { key: string; checkedAt: number; value: T } | undefined;
  let active: { key: string; promise: Promise<T>; refresh: boolean } | undefined;
  const invalidate = () => { cached = undefined; active = undefined; };
  async function check(key: string, load: () => Promise<T>, refresh: boolean, skip: T | undefined, stale = false) {
    const api = generationRules();
    const flags = +(skip !== undefined) | (+refresh << 1) | (+(cached?.key === key) << 2)
      | (+(active?.key === key) << 3) | (+!!active?.refresh << 4);
    const step = cacheSteps[api.toolUpdateStep(op, 0, flags, cached ? now() - cached.checkedAt : 0)];
    if (step === 'skip' && skip !== undefined) {
      if (refresh) invalidate();
      return skip;
    }
    if (step === 'hit' && cached) return cached.value;
    if (step === 'join' && active) return active.promise;
    if (step !== 'load') throw invalid();
    if (stale) return load();
    cached = undefined;
    const ticket = { key, refresh, promise: load() };
    active = ticket;
    try {
      const value = await ticket.promise;
      const result = +(active === ticket) | (+(active?.key === key) << 1);
      const decision = cacheSteps[api.toolUpdateStep(op, 1, result, 0)];
      if (decision === 'publish') cached = { key, checkedAt: published?.(value) ?? now(), value };
      else if (decision !== 'discard') throw invalid();
      return value;
    } finally {
      if (active === ticket) active = undefined;
    }
  }
  return { check, invalidate };
}

async function collect(io: UpdateIO): Promise<CatalogCheck> {
  io.log('[UpdateCheck] Checking for updates...');
  const api = generationRules();
  const { comfyui, aitoolkit } = await io.detect();
  const flags = +comfyui.detected | (+!!comfyui.path << 1) | (+aitoolkit.detected << 2) | (+!!aitoolkit.path << 3);
  const selected = api.toolUpdateStep(3, 0, flags, 0);
  const cudaVersion = 'cu' + api.toolUpdateStep(3, 1, +!!await io.blackwell(), 0);
  if (selected > 3 || (cudaVersion !== 'cu130' && cudaVersion !== 'cu126')) throw invalid();
  const observe = async (mask: number, name: Installation, path: string) => {
    if (!(selected & mask)) return { torch: '', local: '', remote: '' };
    // Each probe kind already has its own serial Blood lane. Overlap the
    // independent network and local reads without extra Python workers.
    const [torch, local, remote] = await Promise.all([io.local('torch', path), io.local('git', path), io.latest(name)]);
    return { torch: torch || '', local: local || '', remote: remote || '' };
  };
  const [html, comfy, toolkit] = await Promise.all([
    io.wheels(cudaVersion), observe(1, 'comfyui', comfyui.path), observe(2, 'aitoolkit', aitoolkit.path),
  ]);
  const result = await runBlood<Projection>('tool-updates', {
    action: 'check', cudaVersion, html, tools: [comfy, toolkit],
  }, { lane: 'check' });
  return { lastChecked: io.now(), ...result };
}

// A completed superseded check may only answer its own original callers.
// It must not log contradictory results after a more recent check.
function announce(io: UpdateIO, result: CatalogCheck) {
  if (result.pending.length) {
    io.log(`[UpdateCheck] Found ${result.pending.length} available update(s):`);
    for (const row of result.pending) io.log(`  - ${row.tool}: ${row.from} → ${row.to} (${row.type})`);
  } else io.log('[UpdateCheck] All tools are up to date');
  return result.lastChecked;
}

export function createToolUpdates(io: UpdateIO) {
  const tools = cache<CatalogCheck>(1, io.now, result => announce(io, result));
  const h3 = cache<H3Check>(2, io.now);
  let observations = 0, newest = 0;
  const invalidate = () => { newest = ++observations; tools.invalidate(); h3.invalidate(); };
  async function updates(summary: boolean, refresh: boolean) {
    const result = await tools.check('tools', () => collect(io), refresh, io.skip()
      ? { lastChecked: 0, pytorch: { latestVersion: '', cudaVersion: '' }, tools: [], pending: [] } : undefined);
    const pendingCount = result.pending.length;
    const hasPendingUpdates = pendingCount > 0;
    if (summary) return { pendingCount, hasPendingUpdates, updates: result.pending };
    return { lastChecked: result.lastChecked, pytorch: result.pytorch, updates: result.tools, pendingCount, hasPendingUpdates };
  }
  async function director() {
    const order = ++observations;
    const comfy = await io.comfy();
    const path = comfy.detected && comfy.path ? join(comfy.path, 'custom_nodes', 'ComfyUI-DaSiWa-Nodes') : '';
    const installed = !!path && await io.accessible(join(path, '__init__.py'));
    const installedCommit = path && await io.accessible(path) ? await io.local('git', path) : null;
    const stale = order < newest;
    if (!stale) newest = order;
    if (!installedCommit) return { installed, updateAvailable: false };
    const result = await h3.check(installedCommit, async () => {
      const latestCommit = await io.latest('h3');
      return { latestCommit, updateAvailable: !!latestCommit && await toolUpdateAvailable(installedCommit, latestCommit) };
    }, false, undefined, stale);
    return { installed, updateAvailable: result.updateAvailable, installedCommit, latestCommit: result.latestCommit };
  }
  return { updates, director, invalidate };
}
