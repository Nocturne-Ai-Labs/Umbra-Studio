import { randomUUID } from 'node:crypto';
import { runBlood } from './native/BloodSession';
import { parseStoredJson } from './native/UploadJson';

type HistorySummary = { id: string; updatedAt: number; createdAt: number };
type Document<S, Q> = S & { snapshot: Q };
type Current<S> = { revision: string; summary: S; snapshot: string };
type Legacy = { revision: string; legacy: string };

// The manifest is the commit point. Large snapshots are immutable; progress only
// replaces the small manifest. All operations on one ID share the same lock.
export class PowerPrompterHistoryStore<S extends HistorySummary, Q> {
  private operations = new Map<string, Promise<unknown>>();

  constructor(private options: {
    directory: string;
    normalizeLegacy: (value: unknown, id: string) => Document<S, Q> | null | Promise<Document<S, Q> | null>;
    summarize: (document: Document<S, Q>) => S;
  }) {}

  private locked<T>(id: string, run: () => Promise<T>): Promise<T> {
    const result = (this.operations.get(id) || Promise.resolve()).catch(() => undefined).then(run);
    this.operations.set(id, result);
    const release = () => { if (this.operations.get(id) === result) this.operations.delete(id); };
    void result.then(release, release);
    return result;
  }

  private command<T>(action: string, id: string, payload?: object) {
    return runBlood<T>('history', { directory: this.options.directory, action, id, ...payload },
      { lane: action === 'list' ? 'history-list' : 'history', timeoutMs: 120_000 });
  }

  private async commit(id: string, summary: S, snapshot?: Q, expected = ''): Promise<Current<S>> {
    const contents = snapshot === undefined ? '' : JSON.stringify(snapshot);
    const { revision } = await this.command<{ revision: string }>('commit', id, {
      expected, summary: JSON.stringify(summary), nonce: contents ? randomUUID() : '', snapshot: contents,
    });
    return { revision, summary, snapshot: contents };
  }

  private async read(id: string, load = false): Promise<Current<S> | null> {
    const row = await this.command<Current<S> | Legacy | null>(load ? 'load' : 'summary', id);
    if (!row) return null;
    if (!('legacy' in row)) return row;
    // Old clients put the whole queue in the manifest. Keep normalization
    // with the HTTP schema and compare the legacy revision on migration.
    const doc = await this.options.normalizeLegacy(await parseStoredJson(row.legacy), id);
    if (!doc) throw new Error('Queue history could not be read.');
    return this.commit(id, this.options.summarize(doc), doc.snapshot, row.revision);
  }

  create(id: string, build: () => Document<S, Q> | null | Promise<Document<S, Q> | null>): Promise<S | null> {
    return this.locked(id, async () => {
      const existing = await this.read(id);
      if (existing) return existing.summary;
      const document = await build();
      if (!document) return null;
      return (await this.commit(id, this.options.summarize(document), document.snapshot)).summary;
    });
  }

  summary(id: string): Promise<S | null> {
    return this.locked(id, async () => (await this.read(id))?.summary || null);
  }

  load(id: string): Promise<Document<S, Q> | null> {
    return this.locked(id, async () => {
      const manifest = await this.read(id, true);
      if (!manifest) return null;
      const snapshot = await parseStoredJson<Q>(manifest.snapshot);
      return { ...manifest.summary, snapshot };
    });
  }

  update(id: string, patch: (current: S) => S | null | Promise<S | null>, snapshot?: Q): Promise<S | null> {
    return this.locked(id, async () => {
      const existing = await this.read(id);
      if (!existing) return null;
      // Compare against the pre-callback state even when a patch mutates
      // its argument. A timestamp alone must never touch the manifest.
      const baseline = snapshot === undefined ? JSON.stringify({ ...existing.summary, updatedAt: 0 }) : '';
      const patched = await patch({ ...existing.summary });
      if (!patched) return existing.summary;
      const next = { ...patched, id };
      // Ignore timestamp-only changes, including reconnects and sampling steps.
      if (baseline && JSON.stringify({ ...next, updatedAt: 0 }) === baseline) {
        return existing.summary;
      }
      return (await this.commit(id, next, snapshot, existing.revision)).summary;
    });
  }

  delete(id: string): Promise<boolean> {
    return this.locked(id, async () => {
      const existing = await this.read(id);
      if (!existing) return false;
      return this.command<boolean>('delete', id, { expected: existing.revision });
    });
  }

  // Keep enumeration order as the stable tie breaker. The native queue
  // projection sorts by update and creation time as it computes resumability.
  async manifests(): Promise<S[]> {
    const { items, legacy } = await this.command<{ items: S[]; legacy: string[] }>('list', '');
    for (const id of legacy) {
      // Leave an unreadable legacy file on disk for manual recovery.
      const summary = await this.summary(id).catch(() => null);
      if (summary) items.push(summary);
    }
    return items;
  }

  async drain() {
    while (this.operations.size) await Promise.allSettled(this.operations.values());
  }
}
