import { newRulesInstance } from './EmbeddedRules';
import { requireUpdateRules } from './UpdateRulesMacro' with { type: 'macro' };

// The detached worker is loaded from resources/app/launcher. Its policy
// comes from the sibling native/bin only, never from a migration request.
type Rules = {
  migrationAdmission(event: number, flags: number): number;
  migrationSource(stage: number, evidence: number): number;
  migrationWorker(previous: number, wait: number, files: number, processed: number, bytes: number, copied: number): number;
  migrationSignal(operation: number, a: number, b: number, c: number, d: number, elapsed: number): number;
  migrationReceipt(ptr: number, length: number, operation: number, argument: number): number;
  memory: WebAssembly.Memory;
  blood_alloc(bytes: number, alignment: number): number;
  runtimeScope(mode: number, a: number, b: number, c: number, d: number): number;
  migrationPath(ptr: number, length: number, mode: number): number;
  migrationPhase(ptr: number, length: number): number;
  migrationAction(phase: number, previous: number, done: number, present: number): number;
  migrationImports(gallery: number, editor: number, corpus: number, downloads: number): number;
  migrationProgress(force: number, writeMs: number, consoleMs: number, files: number, done: number, bytes: number, copied: number): number;
};

const verified = requireUpdateRules();
let api: Rules | undefined;
let units: Uint16Array;
export function migrationRules() {
  if (!api) {
    const rules = newRulesInstance<Rules>(verified);
    if (![rules.runtimeScope, rules.migrationAdmission, rules.migrationSource,
      rules.migrationPath, rules.migrationPhase, rules.migrationAction,
      rules.migrationImports, rules.migrationProgress, rules.migrationWorker, rules.migrationSignal,
      rules.migrationReceipt].every(item => typeof item === 'function')) {
      throw new Error('Missing migration rules. Repair the Studio runtime before migrating.');
    }
    const ptr = rules.blood_alloc(2048, 8);
    // Older modules accepted non-JSON leaves and lacked the physical root
    // check. Refuse them before a journal can create or replace any files.
    if (!ptr || rules.migrationPath(ptr, 0, MigrationPath.Config) !== 0 || rules.runtimeScope(4, 0, 0, 0, 0) !== 1) {
      throw new Error('Incompatible migration rules. Rebuild the Blood runtime before migrating.');
    }
    units = new Uint16Array(rules.memory.buffer, ptr, 1024);
    api = rules;
  }
  return api;
}

function encode(rules: Rules, first: string, second = '', count = 0) {
  const length = first.length + count;
  if (length > units.length) {
    const capacity = Math.max(length, units.length * 2);
    const ptr = rules.blood_alloc(capacity * 2, 8);
    if (!ptr) throw new Error('Cannot allocate migration policy storage.');
    units = new Uint16Array(rules.memory.buffer, ptr, capacity);
  }
  for (let i = 0; i < first.length; i++) units[i] = first.charCodeAt(i);
  for (let i = 0; i < count; i++) units[first.length + i] = second.charCodeAt(i);
  return units.byteOffset;
}

export const enum MigrationPath { NodeExclusion, Inventory, Receipt, Config }
export function admitsMigrationPath(path: string, mode: MigrationPath) {
  const rules = migrationRules();
  return rules.migrationPath(encode(rules, path), path.length, mode) === 1;
}

export const enum Move {
  Begin, Source, Destination, IncomingExists, Copy, Recopy, Incoming, SavedExists, Save, Resave,
  NoBackup, Saved, Rename, Published, AckRename, SourceExists, Remove, AckRemove,
  DestinationExists, Missing, Reappeared, Done,
}
export function receiptPhase(phase: string) {
  const rules = migrationRules();
  const code = rules.migrationPhase(encode(rules, phase), phase.length);
  if (!code) throw new Error('Unsupported migration receipt phase.');
  return code;
}

export const enum MigrationStep {
  Done, Wait, Inspect, Plan, Transfer, Imports, Preferences, Documents, Database, Nodes, Commit, Publish,
}

type Counts = { totalFiles: number; processedFiles: number; totalBytes: number; processedBytes: number };
export function nextMigrationStep(previous: MigrationStep, wait: boolean, counts: Counts): MigrationStep {
  const code = migrationRules().migrationWorker(previous, +wait, counts.totalFiles, counts.processedFiles,
    counts.totalBytes, counts.processedBytes);
  if (code === 90) throw new Error('Migration inventory is incomplete. The journal and remaining files were retained for recovery.');
  if (code > MigrationStep.Publish) throw new Error('Invalid migration step.');
  return code;
}

export function migrationDelay(probe: 'alive' | 'ESRCH' | 'EPERM' | 'unknown', elapsed: number) {
  const observation = probe === 'ESRCH' ? 0 : probe === 'alive' ? 1 : probe === 'EPERM' ? 2 : 3;
  const delay = migrationRules().migrationSignal(0, observation, 0, 0, 0, elapsed);
  if (delay === 1) throw new Error('Umbra did not shut down within ten minutes. Migration was not started.');
  if (delay !== 250 && delay !== 500) throw new Error('Unable to verify that Umbra has exited. Migration was not started.');
  return delay;
}

export const enum NodeSync { Skip, Missing, Install, Verified }
export function migrationNodeSync(installed: boolean, script: boolean, status?: number | null, output = ''): NodeSync {
  const verified = output.split(/[\r\n]/).some(line => line.trim() === 'UMBRA_VERIFY_OK|setup-tools');
  return migrationRules().migrationSignal(1, +installed, +script, +(status === 0), +verified, 0);
}

export const enum Relaunch { Skip, Windows, Shell, Source }
export function migrationRelaunch(enabled: boolean, owner: string, windows: boolean, launcher: boolean): Relaunch {
  const platform = windows ? +launcher : 2;
  return migrationRules().migrationSignal(2, +enabled, +(owner === 'launcher'), platform, +launcher, 0);
}

export function admitMigrationRequest(shape: boolean, matchingPath: boolean, trusted: boolean, runtime: boolean) {
  if (migrationRules().migrationSignal(3, +shape, +matchingPath, +trusted, +runtime, 0) !== 1) {
    throw new Error('The migration request is invalid or unsupported.');
  }
}

export function requireReceiptId(cursor: string, id: string) {
  const rules = migrationRules();
  if (typeof id !== 'string' || id.length > 19 || rules.migrationReceipt(encode(rules, cursor, id, id.length),
    cursor.length + id.length, 0, cursor.length) !== 1) {
    throw new Error('Invalid or repeated migration receipt ID. Files retained for recovery.');
  }
}

export function validReceiptFields(...fields: unknown[]) {
  if (!fields.every(item => typeof item === 'string' && item.length <= 33)) return false;
  const value = fields.join('/');
  const rules = migrationRules();
  return rules.migrationReceipt(encode(rules, value), value.length, 1, 0) === 1;
}
