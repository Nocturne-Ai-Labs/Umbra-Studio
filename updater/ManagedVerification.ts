import { inspectionRules, repairRules } from './ManagedPolicy';
import type { ManagedRepairStep } from './ManagedDependencyRepair';
import type { ListenerProbe } from '../shared/loopbackListener';

// Only the host resolves JSON keys and formats messages. Blood folds
// duplicate rows and carries first-observation order across fixed pages.
const pageSize = 512;
let catalogAddress: number | undefined;
type Report = { slot: number; state: number };
type CatalogItem = {
  id?: string; workflowId?: string; compatible?: unknown; policyHold?: unknown;
  readiness?: { graph?: { status?: unknown }; runtime?: {
    comfyUi?: unknown; nodes?: { status?: unknown }; resources?: { status?: unknown };
  } };
};

export function catalogEvidence(ids: readonly string[], rows: readonly (CatalogItem | null)[], official: boolean) {
  const api = repairRules();
  catalogAddress ||= api.blood_alloc(3 * pageSize * 4, 8);
  if (!catalogAddress) throw new Error('Unable to allocate managed catalog storage.');
  const page = new Uint32Array(api.memory.buffer, catalogAddress, 3 * pageSize);
  const reports = new Map<string, Report>();
  for (const id of ids) reports.set(id, { slot: -1, state: 0 });
  const active: Report[] = [];
  let cursor = pageSize;
  const flush = () => {
    if (!api.managedCatalog(page.byteOffset, cursor, +official, pageSize)) throw new Error('Invalid managed catalog evidence.');
    for (const report of active) {
      report.state = page[report.slot];
      report.slot = -1;
    }
    cursor = pageSize;
    active.length = 0;
  };
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const id = official ? row?.id : row?.workflowId;
    const report = typeof id === 'string' ? reports.get(id) : undefined;
    if (!report || !row) continue;
    if (report.slot < 0) {
      report.slot = active.length;
      page[report.slot] = report.state;
      active.push(report);
    }
    page[cursor++] = report.slot;
    const readiness = row.readiness, runtime = readiness?.runtime;
    page[cursor++] = official ? i + 1 :
      +!!row.compatible | (+!!row.policyHold << 1) | (+(readiness?.graph?.status === 'valid') << 2)
      | (+(runtime?.comfyUi === 'online') << 3) | (+(runtime?.nodes?.status === 'ready') << 4)
      | (+(runtime?.resources?.status === 'ready') << 5);
    if (cursor === page.length) flush();
  }
  if (active.length) flush();
  return reports;
}

type Owner = { pid: number; port: number };
type Bridge = {
  stale?: unknown; refreshing?: unknown;
  backends?: { comfyui?: {
    ownerPid?: unknown; port?: unknown; running?: unknown; healthy?: unknown; ownership?: unknown;
  } };
};

export function verifiedOwner(phase: 0 | 1 | 2, result: Bridge | null, prior?: Owner) {
  const entry = result?.backends?.comfyui;
  const pid = typeof entry?.ownerPid === 'number' ? entry.ownerPid : 0;
  const port = typeof entry?.port === 'number' ? entry.port : 0;
  const flags = +!!result?.stale | (+!!result?.refreshing << 1) | (+(entry?.running === true) << 2)
    | (+(entry?.healthy === true) << 3) | (+(entry?.ownership === 'owned') << 4);
  return repairRules().managedShutdown(phase, flags, pid, port, prior?.pid ?? 0, prior?.port ?? 0) === 1
    ? { pid, port } : undefined;
}

// Source-only setup can query shutdown evidence before its first native
// build. Mutation and preflight always require the embedded policy.
export function localEndpoint(protocol: string, host: string, port: number) {
  if (typeof port !== 'number') return false;
  const http = protocol === 'http:', local = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host);
  const api = inspectionRules();
  if (!api) return http && local && Number.isInteger(port) && port >= 1 && port <= 65535;
  return api.managedShutdown(3, +http | (+local << 1), 0, port, 0, 0) === 1;
}

export function listenersClosed(port: number, probes: ListenerProbe[]) {
  const v4 = probes.find(entry => entry.host === '127.0.0.1');
  const v6 = probes.find(entry => entry.host === '::1');
  if (typeof port !== 'number' || typeof v4?.port !== 'number' || typeof v6?.port !== 'number') return false;
  const flags = +(v4.state === 'closed') | (+(v6.state === 'closed') << 1);
  const api = inspectionRules();
  if (!api) return flags === 3 && probes.length === 2 && Number.isInteger(port) && port > 0
    && port <= 65535 && v4.port === port && v6.port === port;
  return api.managedShutdown(4, flags, v4.port, port, v6.port, probes.length) === 1;
}

export function markerProcessActive(pid: number, alive: (pid: number) => boolean) {
  const api = inspectionRules();
  if (typeof pid !== 'number') return true;
  const valid = api ? api.managedShutdown(5, 0, pid, 0, 0, 0) === 1
    : Number.isInteger(pid) && pid > 0 && pid <= 2147483647;
  // Never issue a liveness check for an invalid or truncated PID.
  if (!valid) return true;
  try { return alive(pid) !== false; } catch { return true; }
}

type Roots = { main: string; venv: string; runtime: string };
type Listing = { status: number | null; stdout: string; error?: unknown };
const fold = (value: string) => value.replaceAll('\\', '/').toLowerCase();
let processAddress: number | undefined;
const maximum = 1024 * 1024; // managedProbe's output limit

export function processListClear(roots: Roots, windows: boolean, result: Listing) {
  if (result.status !== 0 || result.error || typeof result.stdout !== 'string' || !result.stdout || result.stdout.length > maximum) return false;
  const main = fold(roots.main), venv = fold(roots.venv) + '/', runtime = fold(roots.runtime) + '/';
  const api = inspectionRules();
  if (api) {
    processAddress ||= api.blood_alloc(maximum + 8, 8);
    if (!processAddress) return false;
  }
  const page = api ? new Uint8Array(api.memory.buffer, processAddress, maximum + 8) : null;
  let offset = 0;
  const add = (line: string, path: string) => {
    if (line.includes('\0') || path.includes('\0')) return false;
    if (!line.trim()) return true; // Hidden OS process, not positive evidence.
    const command = fold(line), executable = fold(path);
    const flags = +command.includes(main) | (+command.includes(venv) << 1) | (+command.includes(runtime) << 2)
      | (+executable.startsWith(venv) << 3) | (+executable.startsWith(runtime) << 4);
    if (!page) {
      offset++;
      return !(flags & 1) && (!flags || !/(?:^|[\s"'\/])main\.py(?:[\s"']|$)/.test(command));
    }
    // Retain only token boundaries and the characters of main.py. Unrelated
    // rows need only an observation byte. Never retain command arguments.
    const masked = flags ? command.replace(/\s/g, ' ').replace(/[^ "'/main.py]/g, '_') : '_';
    if (offset + masked.length + 2 > page.length) return false;
    page[offset++] = flags;
    for (let i = 0; i < masked.length; i++) page[offset++] = masked.charCodeAt(i);
    page[offset++] = 0;
    return true;
  };
  try {
    if (windows) {
      let rows: unknown;
      try { rows = JSON.parse(result.stdout); } catch { return false; }
      if (!Array.isArray(rows)) return false;
      for (const row of rows) {
        if (typeof row?.command !== 'string' || typeof row?.executable !== 'string' || !add(row.command, row.executable)) return false;
      }
    } else {
      for (const line of result.stdout.split(/\r?\n/)) {
        if (!line.trim()) continue;
        if (!/^\s*[1-9]\d*\s+\S/.test(line) || !add(line, '')) return false;
      }
    }
    return offset > 0 && (!page || api!.managedProcessList(page.byteOffset, offset) === 1);
  } finally { page?.fill(0, 0, offset); }
}

function samePins(first: readonly string[] | undefined, next: readonly string[] | undefined) {
  if (first === undefined) return next === undefined;
  return Array.isArray(first) && Array.isArray(next) && first.length === next.length
    && first.every((pin, i) => typeof pin === 'string' && pin === next[i]);
}

export function repairDecision(stage: 0 | 1 | 2, approved: boolean, featureId: string,
  step: ManagedRepairStep, current: ManagedRepairStep | undefined, observed?: string) {
  return repairRules().managedConsent(stage, +approved, +!!current, +(current?.kind === step.kind),
    +(step.kind === 'package'), +(featureId === 'all-managed-dependencies'), +!!current?.verified,
    +!!current?.filesVerified, +!!current?.pythonDependenciesVerified, +samePins(step.pins, current?.pins),
    +samePins(step.requiredCommits, current?.requiredCommits),
    +(step.requiredVersion === current?.requiredVersion && step.requiredFrontendVersion === current?.requiredFrontendVersion),
    +(observed === current?.installedCommit));
}
