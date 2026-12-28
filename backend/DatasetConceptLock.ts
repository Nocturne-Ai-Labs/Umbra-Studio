import { lstat, realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { CoreError } from './native/CoreError';

export class DatasetLockError extends CoreError {
  constructor() { super('Dataset folder changed while waiting for an edit. Refresh before retrying.', 409); }
}

type Owner = { path: string; physical: string; id: string };
type Reservation = { owners: Promise<Owner[]>; done: Promise<void> };
const reservations = new Set<Reservation>();

function normalized(path: string) {
  return process.platform === 'win32' ? path.replaceAll('\\', '/').toLowerCase() : path;
}

async function observe(path: string): Promise<Owner> {
  const lexical = normalized(path);
  let current = path;
  while (true) {
    try {
      const [stat, physical] = await Promise.all([lstat(current, { bigint: true }), realpath(current)]);
      const missing = path.slice(current.length);
      return {
        path: lexical,
        physical: normalized(physical + missing),
        id: [missing.length, stat.dev, stat.ino, stat.birthtimeNs].join('/'),
      };
    } catch (error) {
      const parent = dirname(current);
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === current) throw error;
      // A create or a rename target can be absent. Pin the nearest
      // existing parent so replacing it while queued also fails closed.
      current = parent;
    }
  }
}

function overlaps(a: string, b: string) {
  return a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
}

function conflict(a: Owner[], b: Owner[]) {
  return a.some(left => b.some(right => overlaps(left.path, right.path) || overlaps(left.physical, right.physical)));
}

// Reserve all paths together in arrival order. A parent edit waits for its
// concepts and vice versa. Independent sibling concepts may run concurrently.
// Never fall through to a replacement folder after waiting for a rename.
export async function withDatasetConceptLocks<T>(
  conceptPaths: string[],
  operation: (waited: boolean) => Promise<T>,
): Promise<T> {
  const paths = [...new Set(conceptPaths.map(path => resolve(path)))];
  const previous = [...reservations];
  let release!: () => void;
  const item = {
    owners: Promise.all(paths.map(observe)),
    done: new Promise<void>(finish => { release = finish; }),
  };
  reservations.add(item);
  try {
    const before = await item.owners;
    let waited = false;
    await Promise.all(previous.map(async other => {
      const prior = await other.owners.catch(() => []);
      if (conflict(before, prior)) {
        waited = true;
        await other.done;
      }
    }));
    if (waited) {
      const now = await Promise.all(paths.map(observe));
      if (now.some((owner, i) => owner.id !== before[i].id || owner.physical !== before[i].physical)) {
        throw new DatasetLockError();
      }
    }
    return await operation(waited);
  } finally {
    reservations.delete(item);
    release();
  }
}
