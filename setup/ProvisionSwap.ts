import { lstatSync, mkdirSync, mkdtempSync, readdirSync, rmdirSync } from 'node:fs';
import { dirname, resolve, toNamespacedPath } from 'node:path';
import { inspectDirectory } from '../backend/native/ToolPathGuard';

// Both entry points are Bun programs. The installed core may be absent
// or inside the very folder being swapped. Never fall back to overwriting
// renameSync, copying through a link or removing the original on failure.
export function renameExclusive(source: string, target: string) {
  const windows = process.platform === 'win32';
  if (!windows && process.platform !== 'linux') throw new Error('Exclusive rename requires Windows or Linux.');
  let moved = false;
  try {
    const { dlopen, ptr } = require('bun:ffi') as typeof import('bun:ffi');
    if (windows) {
      const kernel = dlopen('kernel32.dll', { MoveFileExW: { args: ['ptr', 'ptr', 'u32'], returns: 'i32' } });
      try {
        const from = Buffer.from(toNamespacedPath(resolve(source)) + '\0', 'utf16le');
        const to = Buffer.from(toNamespacedPath(resolve(target)) + '\0', 'utf16le');
        moved = kernel.symbols.MoveFileExW(ptr(from), ptr(to), 0) !== 0;
      } finally { kernel.close(); }
    } else {
      const libc = dlopen('libc.so.6', { renameat2: { args: ['i32', 'ptr', 'i32', 'ptr', 'u32'], returns: 'i32' } });
      try {
        const from = Buffer.from(resolve(source) + '\0'), to = Buffer.from(resolve(target) + '\0');
        // AT_FDCWD, RENAME_NOREPLACE. No cross-volume copy fallback.
        moved = libc.symbols.renameat2(-100, ptr(from), -100, ptr(to), 1) === 0;
      } finally { libc.close(); }
    }
  } catch (error) {
    if (!moved) throw new Error('Exclusive rename unavailable. Existing files retained. ' + String(error));
  }
  if (!moved) throw new Error('Exclusive rename failed. Check for locks, a conflicting destination or different volumes: ' + source + ' -> ' + target);
}

export type Entry = { kind: 1 | 2; id: string };
export type TransferIO = {
  entry(path: string): Entry | null;
  move(from: string, to: string): void;
  mkdir(path: string): void;
  empty(path: string): void;
  list(path: string): string[];
  temp(prefix: string): string;
};
const changed = (path: string) => new Error('Provisioning path changed, was redirected or could not be verified: ' + path);
export const disk: TransferIO = {
  entry(path) {
    let info;
    try { info = lstatSync(path, { bigint: true }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    if (!info.ino || info.isSymbolicLink() || (!info.isFile() && !info.isDirectory())) throw changed(path);
    if (process.platform === 'win32' && info.isDirectory() && inspectDirectory(path).reparse) throw changed(path);
    return { kind: info.isDirectory() ? 2 : 1, id: [info.dev, info.ino, info.birthtimeNs].join(':') };
  },
  move: renameExclusive,
  mkdir: path => mkdirSync(path),
  empty: path => rmdirSync(path),
  list: path => readdirSync(path),
  temp: prefix => mkdtempSync(prefix),
};

export type TransferRules = {
  provisionSwap(kind: number, done: number, recovering: number, pending: number, backup: number): number;
  provisionPath(op: number, source: number, target: number, stable: number): number;
  provisionJournal(op: number, done: number, source: number, target: number, evidence: number): number;
};

const enum Op { Required = 1, Optional, Template, Directory, Reverse, Remove, Checkout = 8 }
const enum Action { Skip, Pin, Move, Create, Empty, Restore, Commit, Displace }

export enum Swap { Checkout = 1, Install, Restore }
export enum Step {
  Finish, Templates, Data, Archive, Publish, Backup, Payload, Runtime, Protected,
  Quarantine, Previous, Reconnect, User, Tools, Undo,
}

const same = (a: Entry | null, b: Entry | null) => a?.kind === b?.kind && a?.id === b?.id;
export function snapshot(io: TransferIO, path: string) {
  const before = io.entry(path);
  if (before?.kind !== 2) throw changed(path);
  return () => {
    if (!same(io.entry(path), before)) throw changed(path);
  };
}

export function beginSwap(api: TransferRules, io: TransferIO, anchors: string[]) {
  const guards = anchors.map(path => snapshot(io, path));
  const check = () => guards.forEach(guard => guard());
  const undo: (() => void)[] = [];
  const prepared = new Map<string, { destination: string; data: Entry | null; template: Entry | null }>();
  function decide(op: Op, done: Action, path: string, source: Entry | null, destination: Entry | null,
    sourceMatches = true, targetMatches = true) {
    const evidence = +sourceMatches | (+targetMatches << 1);
    const result = api.provisionJournal(op, done, source?.kind ?? 0, destination?.kind ?? 0, evidence);
    if (result === -1) throw new Error('Refusing to overwrite ' + path + ' while moving application files.');
    if (result < 0 || result > Action.Displace) throw changed(path);
    return result;
  }
  function transfer(from: string, to: string, optional = false, expected?: Entry | null) {
    check();
    const op = optional ? Op.Optional : Op.Required;
    const held = prepared.get(from);
    const source = io.entry(from), target = io.entry(to);
    const plan = decide(op, Action.Skip, to, source, target,
      (expected === undefined || same(expected, source)) && (!held || same(held.data, source)),
      !held || (held.destination === to && same(held.template, target)));
    if (optional && plan === Action.Skip) return false;
    if (plan !== Action.Pin || !source) throw changed(from);
    const parent = snapshot(io, dirname(from)), destination = snapshot(io, dirname(to));
    function rename(a: string, b: string, mode: Op) {
      check();
      parent();
      destination();
      // Observe the destination first. The exclusive OS operation also
      // refuses a collision appearing after this check.
      const existing = io.entry(b), observed = io.entry(a);
      const action = decide(mode, Action.Pin, b, observed, existing, same(source, observed));
      if (action !== (mode === Op.Reverse ? Action.Restore : Action.Move)) throw changed(a);
      io.move(a, b);
      // Journal before any fallible postcondition read. A failed inverse
      // must never be acknowledged as a successful recovery.
      if (action === Action.Move) undo.push(() => rename(b, a, Op.Reverse));
      const result = io.entry(b);
      if (decide(mode, action, b, io.entry(a), result, true, same(source, result)) !== Action.Commit) throw changed(b);
    }
    rename(from, to, op);
    return true;
  }
  function directory(path: string) {
    check();
    const plan = decide(Op.Directory, Action.Skip, path, io.entry(path), null);
    if (plan === Action.Skip) return;
    if (plan !== Action.Pin) throw changed(path);
    const parent = snapshot(io, dirname(path));
    check();
    parent();
    const action = decide(Op.Directory, plan, path, io.entry(path), null);
    if (action !== Action.Create) throw changed(path);
    io.mkdir(path);
    const expected = io.entry(path);
    if (decide(Op.Directory, action, path, expected, null) !== Action.Commit) throw changed(path);
    undo.push(() => {
      check();
      parent();
      const observed = io.entry(path);
      const inverse = decide(Op.Remove, Action.Pin, path, observed, null, same(expected, observed));
      if (inverse !== Action.Empty) throw changed(path);
      io.empty(path); // rmdir refuses an injected child
      if (decide(Op.Remove, inverse, path, io.entry(path), null) !== Action.Commit) throw changed(path);
    });
  }
  function template(data: string, staged: string, displaced: string) {
    check();
    const original = io.entry(data), next = io.entry(staged);
    const plan = decide(Op.Template, Action.Skip, staged, original, next);
    if (plan === Action.Displace) transfer(staged, displaced, false, next);
    else if (plan !== Action.Skip) throw changed(staged);
    // Keep absent entries too. A file appearing after template planning
    // was never authorized for transfer into the new checkout.
    prepared.set(data, { destination: staged, data: original, template: plan === Action.Displace ? null : next });
  }
  function confirmCheckout(phase: Step.Archive | Step.Publish | Step.Finish) {
    check();
    for (const [original, held] of prepared) {
      const path = phase === Step.Finish ? original : held.destination;
      const current = io.entry(path);
      const source = phase === Step.Archive ? io.entry(original) : null;
      const facts = +same(current, held.data) | (+same(current, held.template) << 1) | (+!!held.data << 2);
      if (api.provisionJournal(Op.Checkout, phase, source?.kind ?? 0, current?.kind ?? 0, facts) !== Action.Commit) {
        throw changed(path);
      }
    }
  }
  function run(kind: Swap, backup: boolean, location: string, perform: (step: Step) => void) {
    let done = Step.Finish;
    try {
      for (;;) {
        check();
        const next = api.provisionSwap(kind, done, 0, undo.length, +backup);
        if (!next) return;
        if (next <= done || next >= Step.Undo) throw new Error('Invalid application transfer plan.');
        perform(next);
        done = next;
      }
    } catch (failure) {
      try {
        while (api.provisionSwap(kind, done, 1, undo.length, +backup) === Step.Undo) {
          const restore = undo.at(-1);
          if (!restore) throw new Error('Invalid application recovery plan.');
          restore();
          undo.pop();
        }
        if (undo.length) throw new Error('Application recovery stopped early.');
      } catch (recovery) {
        throw new Error(String(failure) + '. Recovery incomplete; retain ' + location + '. ' + String(recovery));
      }
      throw failure;
    }
  }
  return { transfer, template, directory, confirmCheckout, run, check };
}
