import { lstatSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { inspectDirectory } from '../backend/native/ToolPathGuard';
import { ArchiveStep, archiveStep } from './SetupFlow';

export const runtimeReceipt = '.umbra-runtime-311';
export const receiptText = 'Umbra Studio portable Python 3.11\n';
const changed = () => new Error('Portable runtime paths changed or could not be verified. Review Runtime/Python311 before retrying.');

function identity(path: string): string | null {
  try {
    const info = inspectDirectory(path);
    if (!info.directory || info.link || info.reparse || !info.ino) throw changed();
    return [info.dev, info.ino, info.birth].join(':');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function ownership(home: string): 'empty' | 'managed' | 'custom' {
  const names = readdirSync(home);
  if (!names.length) return 'empty';
  if (names.includes(runtimeReceipt)) {
    const file = join(home, runtimeReceipt);
    const stat = lstatSync(file);
    if (stat.isFile() && !stat.isSymbolicLink() && stat.size === receiptText.length &&
        readFileSync(file, 'utf8') === receiptText) return 'managed';
  }
  return 'custom';
}

const production = { identity, ownership, move: (from: string, to: string) => renameSync(from, to) };

// Snapshot the old home before download. Never delete a previous runtime
// or treat an incompatible, unmarked custom installation as disposable.
export function preparePortableRuntime(runtime: string, io = production) {
  const home = join(runtime, 'Python311');
  const id = io.identity;
  const parent = dirname(runtime);
  const rootId = id(parent), runtimeId = id(runtime);
  if (!rootId || !runtimeId) throw changed();
  const previous = id(home);
  const kind = previous ? io.ownership(home) : null;
  const action = archiveStep('home', !!previous, kind === 'empty', kind === 'managed');
  if (action !== (previous ? ArchiveStep.Preserve : ArchiveStep.Publish)) {
    throw new Error('The existing Runtime/Python311 folder was preserved. Supply a working Python 3.11 or review the custom installation.');
  }
  const stable = () => id(parent) === rootId && id(runtime) === runtimeId;
  return (work: string) => {
    const workId = id(work);
    if (!stable() || !workId || dirname(work) !== runtime || !work.startsWith(join(runtime, '.python-bootstrap-'))) throw changed();
    const backup = work + '-previous', failed = join(work, '.failed');
    const workspaceIntact = () => stable() && id(work) === workId;
    const original = () => workspaceIntact() && id(home) === previous && (!previous || io.ownership(home) === kind);
    let retain = false;

    function checkExtracted(directoryPath: string) {
      const inside = relative(work, directoryPath);
      if (!workspaceIntact() || !inside || isAbsolute(inside) || inside.split(sep)[0] !== 'extract') throw changed();
      let path = work;
      return inside.split(sep).map(part => {
        path = join(path, part);
        const directory = path, expected = id(directory);
        if (!expected) throw changed();
        return () => id(directory) === expected;
      });
    }

    return {
      canClean: () => !retain && workspaceIntact(),
      checkExtracted,
      publish(candidate: string, verify: (home: string) => boolean) {
        if (!original()) throw changed();
        const staged = checkExtracted(candidate);
        const next = id(candidate);
        const ready = !!next && io.ownership(candidate) === 'managed';
        if (!ready || archiveStep('stage', ready, original(), id(backup) === null, !!previous) !== action) throw changed();

        let moved = false, published = false, committed = false;
        try {
          if (previous) {
            io.move(home, backup);
            moved = true;
          }
          if (!workspaceIntact() || id(home) !== null || !staged.every(check => check()) ||
              id(candidate) !== next || (moved && id(backup) !== previous)) throw changed();
          io.move(candidate, home);
          published = true;
          if (!workspaceIntact() || id(home) !== next) throw changed();
          const valid = verify(home);
          if (archiveStep('verify', workspaceIntact(), id(home) === next, valid) !== ArchiveStep.Commit) throw changed();
          committed = true;
          return moved ? backup : null;
        } finally {
          if (!committed) {
            // Keep recovery evidence on any interrupted publication.
            retain = moved || published;
            if (published && archiveStep('verify', workspaceIntact(), id(home) === next, false) === ArchiveStep.Quarantine
                && id(failed) === null) io.move(home, failed);
            if (moved && archiveStep('recover', workspaceIntact(), id(home) === null, id(backup) === previous, moved) === ArchiveStep.Restore) {
              io.move(backup, home);
            }
            if (!workspaceIntact() || id(home) !== previous || (published && id(failed) !== next)) {
              throw new Error('Runtime/Python311 changed during setup. Existing files were preserved. Check ' + work + ' and ' + backup);
            }
            retain = false;
          }
        }
      },
    };
  };
}
