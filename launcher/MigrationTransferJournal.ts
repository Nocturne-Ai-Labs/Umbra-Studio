import { closeBloodLane, runBlood } from '../backend/native/BloodSession';
import { admitsMigrationPath, MigrationPath, migrationRules, Move, receiptPhase, requireReceiptId, validReceiptFields } from './MigrationPolicy';
import * as fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { assertSeparateMigrationPaths, resolveMigrationPath } from '../shared/migrationPaths';

type Identity = { dev: string; ino: string; size: string; mtime: string; kind: 'file' | 'link'; target?: string };
type Phase = 'planned' | 'staged' | 'backed_up' | 'published' | 'complete';
type Entry = { id: string; path: string; phase: Phase; source: string; previous: string | null; staged: string | null; backup: string | null };
export type MigrationTransferProgress = { totalFiles: number; processedFiles: number; totalBytes: number; processedBytes: number; currentItem: string };

export function isExcludedMigrationPath(sourceRoot: string, candidatePath: string): boolean {
  return !admitsMigrationPath(relative(resolve(sourceRoot), resolve(candidatePath)), MigrationPath.NodeExclusion);
}

function identity(path: string): Identity | null {
  let stat: fs.BigIntStats;
  try { stat = fs.lstatSync(path, { bigint: true }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  const link = stat.isSymbolicLink();
  if (!link && !stat.isFile()) throw new Error(`Migration expected a file or link: ${path}`);
  return { dev: String(stat.dev), ino: String(stat.ino), size: String(stat.size), mtime: String(stat.mtimeNs),
    kind: link ? 'link' : 'file', ...(link ? { target: fs.readlinkSync(path) } : {}) };
}

function equal(a: Identity | null, b: Identity | null): boolean { return JSON.stringify(a) === JSON.stringify(b); }
function requireIdentity(path: string, expected: Identity | null) {
  if (!equal(identity(path), expected)) throw new Error(`Migration file changed; retained for manual recovery: ${path}`);
}

// Missing evidence is different from proof of absence. A damaged staged
// receipt must never allow two null identities to authorize source removal.
function receiptIdentity(value: string | null, original?: Identity): Identity {
  const record = JSON.parse(value || 'null') as Identity | null;
  if (!record || !validReceiptFields(record.dev, record.ino, record.size, record.mtime)
    || !(record.kind === 'file' || (record.kind === 'link' && typeof record.target === 'string'))) {
    throw new Error('Missing migration receipt identity. Files retained for recovery.');
  }
  if (original && (original.kind !== record.kind || (record.kind === 'file' && record.size !== original.size))) {
    throw new Error('Migration receipt does not match the expected copy. Files retained for recovery.');
  }
  return record;
}

function removePublishedSource(path: string, source: Identity) {
  try {
    try { fs.unlinkSync(path); }
    catch (error) {
      if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM'
        || source.kind !== 'file' || (fs.statSync(path).mode & 0o200)) throw error;
      requireIdentity(path, source);
      fs.rmSync(path, { force: true });
    }
  } catch (error) {
    throw new Error(`Destination saved, but the source could not be removed. Retry migration to finish cleanup. Source: ${path}. ${(error as Error).message}`);
  }
}

// A relative path on another Windows volume is absolute. Parent prefixes
// must be complete native components to exclude a sibling named "..draft".
function underRoot(rel: string): boolean {
  return migrationRules().runtimeScope(4, +isAbsolute(rel), rel.length, +rel.startsWith('..'), +(rel[2] === sep)) === 1;
}

function ensureDirectory(root: string, path: string) {
  const rel = relative(root, path);
  if (!underRoot(rel) || resolve(root, rel) !== resolve(path)) throw new Error('Migration directory escaped its root.');
  let current = root;
  for (const segment of rel.split(sep).filter(Boolean)) {
    current = join(current, segment);
    try { fs.mkdirSync(current); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    const stat = fs.lstatSync(current);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Migration refuses a linked destination directory: ${current}`);
  }
}

// Keep recovery data under User so future app updates preserve it. Path rewriting skips this directory.
export class MigrationTransferJournal {
  readonly root: string;
  private readonly lane = randomUUID();
  private readonly executableRoot = resolve(import.meta.dir, '..');
  private closing?: Promise<void>;
  private active = false;
  readonly sourceRoot: string;
  readonly destinationRoot: string;

  private constructor(sourceRoot: string, destinationRoot: string) {
    this.sourceRoot = resolveMigrationPath(sourceRoot);
    this.destinationRoot = resolveMigrationPath(destinationRoot);
    for (const name of ['User', 'Tools']) assertSeparateMigrationPaths(join(this.sourceRoot, name), join(this.destinationRoot, name));
    const roots = `${this.sourceRoot}\0${this.destinationRoot}`;
    const key = createHash('sha256').update(process.platform === 'win32' ? roots.toLowerCase() : roots).digest('hex').slice(0, 24);
    this.root = join(this.destinationRoot, 'User', 'Recovery', 'Migrations', `transfers-${key}`);
    ensureDirectory(this.destinationRoot, this.root);
    for (const path of [join(dirname(this.root), 'owner.sqlite'), join(this.root, 'receipts.sqlite')]) {
      try { if (!fs.lstatSync(path).isFile()) throw new Error('Invalid migration journal path.'); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
  }

  static async open(sourceRoot: string, destinationRoot: string) {
    migrationRules(); // Verify the worker's ABI before creating any recovery files.
    const journal = new MigrationTransferJournal(sourceRoot, destinationRoot);
    try {
      await journal.request('open', { directory: journal.root });
      return journal;
    } catch (error) {
      await journal.close();
      throw error;
    }
  }

  // A dedicated process owns the destination until close. A new process
  // only accepts "open", so lost acknowledgements cannot replay a move.
  private assertOpen() {
    if (this.closing) throw new Error('Migration journal closed.');
  }

  private async request<T>(action: string, payload: object = {}): Promise<T> {
    this.assertOpen();
    const result = await runBlood<T>('migration-journal', { action, ...payload }, {
      sourceRoot: this.executableRoot, lane: this.lane, keepAlive: true, timeoutMs: 0x7fffffff,
    });
    this.assertOpen();
    return result;
  }

  // One owner may issue many requests. Two callers must never interleave
  // their plans, destination writes or final receipt snapshots on this lane.
  private async exclusive<T>(operation: () => Promise<T>) {
    this.assertOpen();
    if (this.active) throw new Error('A migration journal operation is already running.');
    this.active = true;
    try { return await operation(); }
    finally { this.active = false; }
  }

  close() {
    // Retiring an active lane waits for its current copy. Never release
    // destination ownership first, including when two callers close at once.
    return this.closing ??= (async () => {
      try { await closeBloodLane('migration-stage', this.lane, this.executableRoot); }
      finally { await closeBloodLane('migration-journal', this.lane, this.executableRoot); }
    })();
  }

  private paths(entry: Entry, phase: number) {
    if (!admitsMigrationPath(entry.path, MigrationPath.Receipt)) throw new Error('Invalid migration receipt path.');
    const source = join(this.sourceRoot, ...entry.path.split('/'));
    const destination = join(this.destinationRoot, ...entry.path.split('/'));
    this.checkJournalOverlap(destination);
    // Phase 3 is the first boundary at which a rename may have committed.
    if (phase >= 3 && entry.staged && equal(identity(destination), JSON.parse(entry.staged))) {
      // Same-volume staging uses hard links; a published destination can still share the source inode until unlink.
      assertSeparateMigrationPaths(dirname(source), dirname(destination));
    } else assertSeparateMigrationPaths(source, destination);
    const area = join(this.root, String(entry.id));
    ensureDirectory(this.root, area);
    ensureDirectory(this.destinationRoot, dirname(destination));
    return { source, destination, incoming: join(area, 'incoming'), previous: join(area, 'previous') };
  }

  private *walk(path: string): Generator<string> {
    const rel = relative(this.sourceRoot, path).split(sep).join('/');
    if (!admitsMigrationPath(rel, MigrationPath.Inventory)) return;
    const stat = fs.lstatSync(path);
    if (stat.isDirectory() && !stat.isSymbolicLink()) { for (const child of fs.readdirSync(path)) yield* this.walk(join(path, child)); return; }
    yield rel;
  }

  private checkJournalOverlap(destination: string) {
    if (underRoot(relative(this.root, destination))) throw new Error('Incoming migration recovery files overlap the active journal. Preserve them separately before retrying.');
  }

  private async planBatch(paths: string[]) {
    // Resumed entries may already be published hard links. Check the
    // committed plan before applying separation checks for fresh files.
    const missing = await this.request<string[]>('missing', { paths });
    if (!missing.length) return;
    const items = missing.map(rel => {
      const path = join(this.sourceRoot, ...rel.split('/'));
      const source = identity(path);
      if (!source) throw new Error(`Migration source disappeared during inventory: ${path}`);
      const destination = join(this.destinationRoot, ...rel.split('/'));
      this.checkJournalOverlap(destination);
      assertSeparateMigrationPaths(path, destination);
      ensureDirectory(this.destinationRoot, dirname(destination));
      return { path: rel, source: JSON.stringify(source), previous: JSON.stringify(identity(destination)) };
    });
    await this.request('add', { items });
  }

  plan() { return this.exclusive(() => this.inventory()); }

  private async inventory() {
    await this.request('begin');
    try {
      const batch: string[] = [];
      for (const name of ['User', 'Tools']) {
        const tree = join(this.sourceRoot, name);
        if (!fs.existsSync(tree)) continue;
        const info = fs.lstatSync(tree);
        if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Migration requires a real ${name} directory.`);
        for (const path of this.walk(tree)) {
          batch.push(path);
          if (batch.length === 256) await this.planBatch(batch.splice(0));
        }
      }
      if (batch.length) await this.planBatch(batch);
      await this.request('commit');
    } catch (error) {
      try { await this.request('rollback'); } catch { await this.close(); }
      throw error;
    }
  }

  progress() { return this.request<MigrationTransferProgress>('progress'); }
  summary() { return this.request<{ run: number; user: number; tools: number; conflicts: number }>('summary'); }
  imports() {
    return this.request<{ run: string; gallery: number; editor: number; corpus: number; downloads: number }>('imports');
  }

  private async update(entry: Entry, phase: Phase, identity?: string) {
    await this.request('advance', { id: entry.id, phase, identity });
    entry.phase = phase;
    if (phase === 'staged') entry.staged = identity!;
    if (phase === 'backed_up') entry.backup = identity!;
  }

  private async stageCopy(source: string, destination: string, expected: Identity): Promise<Identity> {
    requireIdentity(source, expected);
    let staged: Identity | null;
    if (expected.kind === 'link') {
      let type: 'file' | 'junction' | undefined;
      if (process.platform === 'win32') {
        try { type = fs.statSync(source).isDirectory() ? 'junction' : 'file'; } catch { type = 'file'; }
      }
      fs.symlinkSync(expected.target!, destination, type);
      staged = identity(destination);
      if (staged?.kind !== 'link') throw new Error('Migration link verification failed.');
    } else {
      // The stage process can only create an exclusive incoming file. Publication,
      // source removal and receipt advancement stay with the destination owner.
      this.assertOpen();
      staged = await runBlood<Identity>('migration-stage', { source, destination, expected }, {
        sourceRoot: this.executableRoot, lane: this.lane, keepAlive: true, timeoutMs: 0x7fffffff,
      });
      this.assertOpen();
      if (staged?.kind !== 'file' || staged.size !== expected.size) throw new Error('Migration copy verification failed.');
      requireIdentity(destination, staged);
    }
    requireIdentity(source, expected);
    return staged;
  }

  private async transfer(entry: Entry) {
    this.assertOpen();
    let current = entry.phase;
    let phase = receiptPhase(current);
    const paths = this.paths(entry, phase);
    const source = receiptIdentity(entry.source);
    const previous = entry.previous !== null && entry.previous !== 'null' ? receiptIdentity(entry.previous) : null;
    if (phase >= 3 && !previous && entry.backup && entry.backup !== 'null') {
      throw new Error('Conflicting migration backup receipt. Files retained for recovery.');
    }
    const rules = migrationRules();
    let observed: Move = Move.Begin;
    let present = false;

    // Guards are local and synchronous. No await between a successful
    // identity check and rename/unlink. A phase resumes only after the
    // SQLite owner durably acknowledges the preceding operation.
    for (;;) {
      this.assertOpen();
      const action: Move = rules.migrationAction(phase, +!!previous, observed, +present);
      switch (action) {
        case Move.Source: requireIdentity(paths.source, source); break;
        case Move.Destination: requireIdentity(paths.destination, previous); break;
        case Move.Incoming: requireIdentity(paths.incoming, receiptIdentity(entry.staged, source)); break;
        case Move.Saved:
          requireIdentity(paths.previous, previous ? receiptIdentity(entry.backup, previous) : null);
          break;
        case Move.Published: requireIdentity(paths.destination, receiptIdentity(entry.staged, source)); break;
        case Move.IncomingExists: present = !!identity(paths.incoming); break;
        case Move.SavedExists: present = !!identity(paths.previous); break;
        case Move.DestinationExists: present = !!identity(paths.destination); break;
        case Move.SourceExists: present = !!identity(paths.source); break;
        case Move.Missing: throw new Error(`A completed migration destination is missing: ${paths.destination}`);
        case Move.Reappeared: throw new Error(`A source file reappeared after migration; review it before continuing: ${paths.source}`);
        case Move.Done: return;
        case Move.Copy:
        case Move.Recopy: {
          if (action === Move.Recopy) fs.rmSync(paths.incoming, { force: true });
          const incoming = await this.stageCopy(paths.source, paths.incoming, source);
          await this.update(entry, 'staged', JSON.stringify(incoming));
          break;
        }
        case Move.Save:
        case Move.Resave: {
          if (action === Move.Resave) fs.rmSync(paths.previous, { force: true });
          const backup = await this.stageCopy(paths.destination, paths.previous, previous!);
          await this.update(entry, 'backed_up', JSON.stringify(backup));
          break;
        }
        case Move.NoBackup:
          requireIdentity(paths.previous, null);
          await this.update(entry, 'backed_up', 'null');
          break;
        case Move.Rename:
        case Move.AckRename:
          if (action === Move.Rename) fs.renameSync(paths.incoming, paths.destination);
          await this.update(entry, 'published');
          break;
        case Move.Remove:
        case Move.AckRemove:
          if (action === Move.Remove) removePublishedSource(paths.source, source);
          await this.update(entry, 'complete');
          return source.kind === 'file' ? Number(source.size) : 0;
        default: throw new Error('Unsupported migration transfer operation.');
      }
      // Only a committed receipt changes the phase. All other actions
      // supplied evidence for the next guard in this same phase.
      if (current !== entry.phase) {
        current = entry.phase;
        phase = receiptPhase(current);
        observed = Move.Begin;
        present = false;
      } else observed = action;
    }
  }

  private async *entries() {
    let id = '0';
    for (;;) {
      const page = await this.request<Entry[]>('entries', { id });
      if (!Array.isArray(page) || page.length > 256) throw new Error('Invalid migration receipt page.');
      // Validate the full page before exposing its first row to a mutation.
      for (const entry of page) {
        requireReceiptId(id, entry.id);
        id = entry.id;
      }
      for (const entry of page) {
        this.assertOpen();
        yield entry;
      }
      if (page.length < 256) return;
    }
  }

  move(onProgress?: (progress: MigrationTransferProgress) => unknown) {
    return this.exclusive(async () => {
      const progress = await this.progress();
      for await (const entry of this.entries()) {
        const bytes = await this.transfer(entry);
        if (bytes !== undefined) {
          progress.processedFiles++;
          progress.processedBytes += bytes;
        }
        // A rejected progress write must stop the next file. Do not queue
        // unbounded writes behind a slow consumer or leave orphan rejections.
        const pending = onProgress?.({ ...progress, currentItem: entry.path });
        if (pending) await pending;
        this.assertOpen();
      }
    });
  }

  complete() { return this.exclusive(async () => { await this.request('complete'); }); }

  writeRecoveryReport() {
    return this.exclusive(async () => {
      await this.request('recovery', { sourceRoot: this.sourceRoot, destinationRoot: this.destinationRoot });
    });
  }
}
