import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

export class RemoteFile<T> {
  private revision = 0;

  constructor(private readonly label: string, private readonly path: string,
    private readonly decode: (parsed: unknown) => T, private readonly fallback: () => T) {}

  version() { return this.revision; }
  published() { this.revision++; }

  private parse(text: string) {
    return this.decode(JSON.parse(text.replace(/^\uFEFF/, '')));
  }

  private unavailable(error: unknown) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      console.warn('[UmbraRemote] Failed to load ' + this.label + ':', error);
    }
    return this.fallback();
  }

  // Mutations must observe the most recently published file without
  // yielding between the read and atomic replacement.
  latest() {
    try { return this.parse(readFileSync(this.path, 'utf8')); }
    catch (error) { return this.unavailable(error); }
  }

  // Never cache permissions across requests. The caller confirms the
  // publication version in the same turn as its access decision.
  async read() {
    const revision = this.revision;
    try { return { revision, value: this.parse(await readFile(this.path, 'utf8')) }; }
    catch (error) { return { revision, value: this.unavailable(error) }; }
  }

  confirm(snapshot: { revision: number; value: T }) {
    return snapshot.revision === this.revision ? snapshot.value : this.latest();
  }
}
