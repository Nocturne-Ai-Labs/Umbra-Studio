import { dirname, join } from 'node:path';
import { beginSwap, disk, snapshot, Step, Swap, type Entry, type TransferIO } from '../setup/ProvisionSwap';
import { protectedUpdateEntry, shouldRecoverUpdate, transferPersistentRuntime, updateTransfer } from './UpdatePolicy';
import type { UmbraUpdateWorkerRequest } from '../shared/appUpdate';

const persistent = [
  'Runtime/Python311', 'Runtime/Python312', 'Runtime/Python313', 'Runtime/Git', 'Runtime/PythonHelpers/venv', 'Runtime/PythonHelpers/env',
  'Runtime/PythonHelpers/.venv', 'Runtime/PythonHelpers/.helper_requirements_installed',
];

// An explicit record of the private paths actually transplanted by
// this update. An older interrupted session has no such record.
type Receipt = { backupRoot: string; moved: Map<string, string>; verify(): void };
const receipts = new WeakMap<UmbraUpdateWorkerRequest, Receipt>();

function observed(io: TransferIO, root: string, name: string): Entry | null {
  let path = root, entry: Entry | null = null;
  for (const part of name.split('/')) {
    path = join(path, part);
    entry = io.entry(path);
    if (!entry) return null;
    if (entry.kind !== 2 && path !== join(root, name)) throw new Error('Invalid runtime directory: ' + path);
  }
  return entry;
}

export function checkBackupRemoval(request: UmbraUpdateWorkerRequest, path: string) {
  const receipt = receipts.get(request);
  if (!receipt || receipt.backupRoot !== path) throw new Error('Unverified application backup: ' + path);
  receipt.verify();
}

function updateFiles(io: TransferIO, anchors: string[]) {
  const moved = new Map<string, string>();
  const tx = beginSwap(updateTransfer, io, anchors);
  function application(from: string, to: string, inventory?: Map<string, string>) {
    const source = snapshot(io, from), target = snapshot(io, to);
    for (const name of io.list(from)) {
      if (protectedUpdateEntry(name)) continue;
      source(); target();
      const path = join(from, name);
      const prior = inventory ? io.entry(path) : undefined;
      if (prior) inventory!.set(name, prior.id);
      tx.transfer(path, join(to, name), false, prior);
    }
  }
  function runtime(from: string, to: string, restoring: boolean, receipt?: Receipt) {
    for (const name of persistent) {
      const source = join(from, name), target = join(to, name);
      let prior: Entry | null, conflict: boolean;
      try {
        prior = observed(io, from, name);
        conflict = !!prior && !!observed(io, to, name);
      } catch (error) {
        throw new Error('Python runtime preservation refuses redirected paths. ' + String(error));
      }
      const expected = receipt?.moved.get(name);
      const route = updateTransfer.provisionPath(7, receipt ? expected ? 2 : 1 : 0,
        prior?.kind ?? 0, +(!expected || (expected === prior?.id && !conflict)));
      if (route === 0) continue; // Came with the failed release. Leave it in quarantine.
      if (route !== 1) throw new Error('Preserved runtime changed during update: ' + name);
      const present = !!prior;
      if (!transferPersistentRuntime(name, present, false, conflict, restoring)) continue;
      tx.directory(join(to, 'Runtime'));
      if (dirname(target) !== join(to, 'Runtime')) tx.directory(dirname(target));
      tx.transfer(source, target, false, prior);
      if (prior) moved.set(name, prior.id);
    }
  }
  return { ...tx, application, runtime, moved };
}

export function rollbackSwap(request: UmbraUpdateWorkerRequest, backupRoot: string, preservedRoot: string, io: TransferIO = disk) {
  const home = request.runtimeRoot, workspace = request.workspaceRoot;
  const installed = receipts.get(request);
  const receipt = installed?.backupRoot === backupRoot ? installed : undefined;
  receipt?.verify();
  const backup = !!io.entry(backupRoot);
  const restore = shouldRecoverUpdate(null, backup, !backup && !!io.entry(home));
  const failed = restore ? io.temp(join(workspace, 'failed-app-')) : '';
  const tx = updateFiles(io, [workspace, ...(io.entry(home) ? [home] : []), ...(backup ? [backupRoot, failed] : [])]);
  const legacy = (name: 'User' | 'Tools') => {
    const source = join(preservedRoot, name), target = join(home, name);
    const present = !!io.entry(preservedRoot) && !!io.entry(source);
    if (shouldRecoverUpdate(name, present, present && !!io.entry(target))) tx.transfer(source, target);
  };
  tx.run(Swap.Restore, restore, [backupRoot, failed, preservedRoot].filter(Boolean).join(', '), step => {
    switch (step) {
      case Step.Quarantine:
        tx.directory(home);
        tx.application(home, failed);
        break;
      case Step.Previous: tx.application(backupRoot, home); break;
      case Step.Reconnect: tx.runtime(failed, home, true, receipt); break;
      case Step.User: legacy('User'); break;
      case Step.Tools: legacy('Tools'); break;
      default: throw new Error('Invalid update recovery phase.');
    }
  });
  // Recovery may have found files outside the declared application
  // inventory. Never recursively delete a quarantine on this path.
  if (restore) {
    try { tx.check(); io.empty(backupRoot); } catch { /* Preserve any unexpected entries. */ }
  }
  if (receipt) receipts.delete(request);
  return failed;
}

export function applyPayload(request: UmbraUpdateWorkerRequest, payloadRoot: string, io: TransferIO = disk) {
  const home = request.runtimeRoot, workspace = request.workspaceRoot;
  const safeVersion = request.currentVersion.replace(/[^a-z0-9._-]+/gi, '-');
  const preservedRoot = join(workspace, 'preserved');
  const check = snapshot(io, workspace);
  const backupRoot = io.temp(join(workspace, 'backup-' + safeVersion + '-'));
  check();
  const tx = updateFiles(io, [workspace, backupRoot, payloadRoot, ...(io.entry(home) ? [home] : [])]);
  const entries = new Map<string, string>();
  const verify = () => {
    tx.check();
    const names = io.list(backupRoot);
    if (names.length !== entries.size || names.some(name => !entries.has(name) ||
          entries.get(name) !== io.entry(join(backupRoot, name))?.id) ||
        persistent.some(name => !!observed(io, backupRoot, name))) {
      throw new Error('Application backup changed. Retain for review: ' + backupRoot);
    }
  };
  try {
    tx.run(Swap.Install, false, backupRoot, step => {
      switch (step) {
        case Step.Backup:
          tx.directory(home);
          tx.application(home, backupRoot, entries);
          break;
        case Step.Payload: tx.application(payloadRoot, home); break;
        case Step.Runtime: tx.runtime(backupRoot, home, false); break;
        case Step.Protected:
          tx.directory(join(home, 'User'));
          tx.directory(join(home, 'Tools'));
          verify();
          break;
        default: throw new Error('Invalid update replacement phase.');
      }
    });
  } catch (error) {
    // Only remove a verified empty directory. A failed undo may leave
    // this as the only copy of a runtime, original app or user file.
    try { tx.check(); io.empty(backupRoot); } catch { /* Retain recovery evidence. */ }
    throw error;
  }
  receipts.set(request, { backupRoot, moved: tx.moved, verify });
  return { backupRoot, preservedRoot };
}
