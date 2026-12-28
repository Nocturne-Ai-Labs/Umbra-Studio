import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ownedPath, inspectToolPython } from './ComfyPythonRuntime';
import { disk, renameExclusive, snapshot } from './ProvisionSwap';
import { environments, executeUpgrade, priorUpgrade, recoveryPlan, runtimePaths, UpgradeStep, type UpgradePhase } from './PythonRuntimePolicy';

type Hooks = {
  assertIdle: () => Promise<void>; rebuild: (environment: string) => Promise<void>;
  verify: () => Promise<void>; log: (line: string) => void;
};
type Tool = 'ComfyUI' | 'AI-Toolkit';
type Receipt = {
  version: 1; id: string; phase: UpgradePhase; candidateIdentity?: string | null;
  environment: string; hadEnvironment: boolean; previousPython: string; startedAt: string;
  markers: { path: string; content: string | null }[]; error?: string; previousIdentity?: string;
  backgroundEvidence?: string | null;
};

// The new venv is created at its final path: pip launchers contain absolute paths.
// The old environment remains at its backup path until a later explicit cleanup.
export async function upgradeComfyPython(root: string, markerPaths: string[], hooks: Hooks, tool: Tool = 'ComfyUI'): Promise<void> {
  const lockPath = () => ownedPath(root, 'Tools', tool, '.umbra-python-upgrade.lock');
  const lock = lockPath();
  const changed = () => new Error('Python upgrade lock changed. Retain backups and review Setup.');
  const matches = (record: string, id?: string) =>
    !!id && disk.entry(lockPath())?.id === id && readFileSync(lock, 'utf8') === record;
  if (existsSync(lock)) {
    const file = disk.entry(lock), record = readFileSync(lock, 'utf8');
    const owner = JSON.parse(record);
    if (!Number.isInteger(owner?.pid) || owner.pid < 1) throw new Error('Unverified Python upgrade lock.');
    try { process.kill(owner.pid, 0); throw new Error('Python upgrade is already running.'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
    if (!matches(record, file?.id)) throw changed();
    unlinkSync(lock);
  }
  const record = JSON.stringify({ pid: process.pid, id: randomUUID() });
  writeFileSync(lock, record, { flag: 'wx' });
  const id = disk.entry(lock)?.id;
  const owned = () => { if (!matches(record, id)) throw changed(); };
  try { await runUpgrade(root, markerPaths, hooks, tool, owned); }
  finally { if (matches(record, id)) unlinkSync(lock); }
}

async function runUpgrade(root: string, markerPaths: string[], hooks: Hooks, tool: Tool, owned: () => void): Promise<void> {
  const target = tool === 'ComfyUI' ? '3.13' : '3.12';
  const comfy = ownedPath(root, 'Tools', tool);
  if (!existsSync(join(comfy, tool === 'ComfyUI' ? 'main.py' : 'run.py'))) throw new Error(`Install ${tool} before upgrading its Python.`);
  const checkTool = snapshot(disk, comfy);
  const receiptPath = ownedPath(root, 'Tools', tool, '.umbra-python-upgrade.json');
  const evidencePath = () => ownedPath(root, 'User/Config/background-removal-compatibility.json');
  const identity = (path: string) => {
    const entry = disk.entry(ownedPath(root, path));
    if (!entry) return;
    if (entry.kind !== 2) throw new Error('Python environment is not a managed directory. Recovery is held.');
    // Preserve previousIdentity from existing version-one journals.
    const stat = statSync(path);
    return `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`;
  };
  const read = (path: string) => existsSync(path) ? readFileSync(path, 'utf8') : null;
  const restore = (path: string, value: string | null) => {
    if (value !== null) writeFileSync(path, value);
    else if (existsSync(path)) unlinkSync(path);
  };
  if (!runtimePaths(tool, markerPaths)) throw new Error('Unsupported Python setup marker.');
  for (const path of markerPaths) ownedPath(comfy, path);
  await hooks.assertIdle();
  owned();
  checkTool();
  let observed = read(ownedPath(root, receiptPath));
  const unchanged = () => {
    owned();
    checkTool();
    if (read(ownedPath(root, receiptPath)) !== observed) throw new Error('Python upgrade receipt changed; recovery is held.');
  };
  const persist = (receipt: Receipt, phase: UpgradePhase) => {
    unchanged();
    const temporary = ownedPath(root, receiptPath + '.' + randomUUID() + '.tmp');
    const next = JSON.stringify({ ...receipt, phase }, null, 2);
    writeFileSync(temporary, next, { flag: 'wx' });
    unchanged();
    if (observed === null) renameExclusive(temporary, receiptPath);
    else renameSync(temporary, receiptPath);
    observed = next;
    receipt.phase = phase;
  };
  const rollback = (receipt: Receipt) => {
    unchanged();
    if (typeof receipt.id !== 'string' || !/^[a-f0-9-]{36}$/.test(receipt.id) ||
        !['venv', 'env', '.venv'].includes(receipt.environment) || typeof receipt.hadEnvironment !== 'boolean' ||
        !Array.isArray(receipt.markers) || receipt.previousIdentity === null ||
        [receipt.previousIdentity, receipt.candidateIdentity].some(id => id != null && (typeof id !== 'string' || !id)) ||
        (!receipt.hadEnvironment && receipt.previousIdentity !== undefined) ||
        (receipt.candidateIdentity && receipt.candidateIdentity === receipt.previousIdentity)) {
      throw new Error('Unverified Python upgrade receipt; retain backups and review Setup.');
    }
    if (!runtimePaths(tool, receipt.markers.map(marker => marker?.path))
        || receipt.markers.some(marker => marker.content !== null && typeof marker.content !== 'string')) {
      throw new Error('Unverified Python upgrade marker.');
    }
    for (const marker of receipt.markers) ownedPath(comfy, marker.path);
    if (receipt.backgroundEvidence !== undefined && receipt.backgroundEvidence !== null && typeof receipt.backgroundEvidence !== 'string') throw new Error('Unverified background compatibility backup.');
    if (tool === 'ComfyUI') evidencePath();
    const backup = ownedPath(root, 'Tools', tool, '.umbra-python-backups', receipt.id);
    const environment = ownedPath(root, 'Tools', tool, receipt.environment);
    const old = ownedPath(root, backup, 'previous');
    const previous = identity(old), active = identity(environment);
    const plan = recoveryPlan(receipt, previous, active);
    if (previous) receipt.previousIdentity = previous;
    receipt.candidateIdentity = plan.quarantine ? active : null;
    persist(receipt, 'rolling-back');
    const expect = (path: string, expected?: string) => {
      if (identity(path) !== expected) throw new Error('Python environment changed; recovery is held.');
    };
    expect(old, previous);
    expect(environment, active);
    if (plan.quarantine) renameExclusive(environment, ownedPath(root, backup, 'failed-' + randomUUID()));
    if (plan.restore) {
      expect(old, previous);
      renameExclusive(old, environment);
    }
    expect(environment, receipt.hadEnvironment ? receipt.previousIdentity : undefined);
    unchanged();
    for (const marker of receipt.markers) restore(ownedPath(comfy, marker.path), marker.content);
    if (tool === 'ComfyUI' && receipt.backgroundEvidence !== undefined) {
      if (receipt.backgroundEvidence !== null) mkdirSync(dirname(evidencePath()), { recursive: true });
      restore(evidencePath(), receipt.backgroundEvidence);
    }
    persist(receipt, 'rolled-back');
    hooks.log('Python upgrade rolled back. Previous environment and setup markers restored; diagnostic backup retained.');
  };
  const prior = observed === null ? undefined : JSON.parse(observed);
  if (priorUpgrade(prior) === UpgradeStep.Recover) {
    rollback(prior);
    throw new Error('Recovered an interrupted Python upgrade. Review the log and retry.');
  }
  // Reject redirected environments before invoking an interpreter.
  // A normal Linux venv may still link its bin/python executable.
  for (const name of environments) ownedPath(comfy, name);
  const inspected = inspectToolPython(comfy, target);
  const environment = ownedPath(root, 'Tools', tool, inspected.environment);
  const previousIdentity = identity(environment);
  const receipt: Receipt = { version: 1, id: randomUUID(), phase: 'prepared', candidateIdentity: null, environment: inspected.environment,
    hadEnvironment: !!previousIdentity, previousIdentity, previousPython: inspected.version || 'unavailable', startedAt: new Date().toISOString(),
    ...(tool === 'ComfyUI' ? { backgroundEvidence: read(evidencePath()) } : {}),
    markers: [...new Set(markerPaths)].map(path => ({ path, content: read(ownedPath(comfy, path)) })) };
  const backup = ownedPath(root, 'Tools', tool, '.umbra-python-backups', receipt.id);
  const old = ownedPath(root, backup, 'previous');
  let prepared = false, moved = false;
  let checkBackup: (() => void) | undefined;
  try {
    await executeUpgrade(tool, receipt.hadEnvironment, inspected.multipleEnvironments, {
      prepare() {
        unchanged();
        mkdirSync(dirname(backup), { recursive: true });
        mkdirSync(backup);
        checkBackup = snapshot(disk, backup);
        persist(receipt, 'prepared');
        prepared = true;
      },
      preserve() {
        if (identity(environment) !== previousIdentity) throw new Error('Previous environment identity changed; recovery is held.');
        renameExclusive(environment, old);
        moved = true;
      },
      reserve() {
        // Both rebuild hooks run python -m venv. Reserve an empty folder
        // exclusively and record its identity before handing off to Python.
        mkdirSync(environment);
        receipt.candidateIdentity = identity(environment);
        if (!receipt.candidateIdentity) throw new Error('Python replacement directory could not be verified.');
        receipt.phase = 'rebuilding';
      },
      journal() {
        persist(receipt, 'rebuilding');
        for (const marker of receipt.markers) restore(ownedPath(comfy, marker.path), null);
      },
      stable() {
        unchanged();
        checkBackup?.();
        const expected = !moved && previousIdentity ? previousIdentity : receipt.candidateIdentity ?? undefined;
        return identity(old) === (moved ? previousIdentity : undefined) && identity(environment) === expected;
      },
      async rebuild() {
        hooks.log(`Rebuilding ${tool} Python ${receipt.previousPython} → ${target}. Backup: ${backup}`);
        await hooks.rebuild(environment);
      },
      verify: () => hooks.verify(),
      complete: () => persist(receipt, 'complete'),
    });
  } catch (error) {
    if (!prepared) throw error;
    receipt.error = error instanceof Error ? error.message : String(error);
    try { checkBackup?.(); rollback(receipt); } catch (recovery) { throw new Error(`Python upgrade failed: ${receipt.error}. Recovery requires review: ${String(recovery)}. Backups: ${backup}`); }
    throw new Error(`Python upgrade failed; previous environment restored. ${receipt.error}`);
  }
  hooks.log(`Python ${target} upgrade verified. Previous environment retained: ${backup}`);
}
