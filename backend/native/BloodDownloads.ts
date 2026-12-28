import { parseStoredJson } from './UploadJson';
import { generationRules } from './GenerationRules';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bloodStatus, CoreError } from './CoreError';

// Only the download worker owns this pipe. Writes are acknowledged after
// SQLite has committed. Losing the pipe also loses exclusive recovery rights.
export class BloodDownloads {
  private readonly child: ChildProcessWithoutNullStreams;
  private waitForReply?: { resolve: (value: unknown) => void; reject: (err: Error) => void };
  private tail: Promise<void> = Promise.resolve();
  private fault?: Error;
  private readonly stopped: Promise<void>;
  private closed = false;
  private ready = false;
  private batch?: { entries: string[]; bytes: number; result: Promise<unknown> };

  constructor(private directory: string, private onLost: () => void) {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const name = process.platform === 'win32' ? 'umbra-core.exe' : 'umbra-core';
    this.child = spawn(join(root, 'native', 'bin', name), ['downloads'], {
      stdio: ['pipe', 'pipe', 'pipe'], shell: false, windowsHide: true, cwd: root,
    });
    this.stopped = new Promise(resolve => this.child.once('close', () => resolve()));
    const failed = () => {
      if (this.fault || this.closed) return;
      this.fault = new CoreError('The download journal stopped. Restart the worker to recover pending downloads.');
      this.waitForReply?.reject(this.fault);
      this.waitForReply = undefined;
      if (this.ready) onLost();
      this.close();
    };
    this.child.on('error', failed);
    this.child.on('close', failed);
    this.child.stdin.on('error', failed);
    this.child.stdout.on('error', failed);
    this.child.stderr.resume();
    this.child.stdout.setEncoding('utf8');
    let buffer = '';
    let decoding = false;
    this.child.stdout.on('data', async (text: string) => {
      if (decoding) return failed();
      buffer += text;
      if (buffer.length > 64 * 1024 * 1024 + 2) return failed();
      if (!buffer.endsWith('\n')) return;
      const listener = this.waitForReply;
      if (!listener) return failed();
      try {
        decoding = true;
        const frame = buffer;
        buffer = '';
        const reply = await parseStoredJson(frame);
        if (this.waitForReply !== listener || this.closed || this.fault) return;
        decoding = false;
        this.waitForReply = undefined;
        if (typeof reply?.error === 'string') listener.reject(new CoreError(reply.error, bloodStatus(reply.code)));
        else if (reply?.ok === true || Array.isArray(reply)) listener.resolve(reply);
        else { listener.reject(new CoreError('Invalid download journal response.')); failed(); }
      } catch { failed(); }
    });
  }

  private request(value: { directory: string } | { action: 'list' } | { action: 'remove'; id: string } | string[]): Promise<unknown> {
    this.batch = undefined;
    const deadline = performance.now() + 4000;
    const result = this.tail.then(() => new Promise<unknown>((resolve, reject) => {
      if (this.fault || this.closed) return reject(this.fault ?? new CoreError('Download journal closed.'));
      // Account for earlier pending saves. Try once with a zero timeout
      // after the deadline so that a released writer can still make progress.
      const waitMs = generationRules().studioBudget(deadline - performance.now(), 1, 0);
      // Each entry is already JSON-encoded at submission for its exact byte
      // budget. Join those immutable frames without encoding every row again.
      const line = Array.isArray(value)
        ? '{"action":"batch","entries":[' + value.join(',') + '],"waitMs":' + waitMs + '}\n'
        : JSON.stringify('action' in value ? { ...value, waitMs } : value) + '\n';
      if (Buffer.byteLength(line) >= 4 * 1024 * 1024) return reject(new CoreError('Download record too large.', 413));
      const timer = setTimeout(() => {
        this.fault = new CoreError('Download journal timeout.');
        reject(this.fault);
        this.child.kill();
        if (this.ready) this.onLost();
      }, 12_000);
      this.waitForReply = {
        resolve: reply => { clearTimeout(timer); resolve(reply); },
        reject: err => { clearTimeout(timer); reject(err); },
      };
      this.child.stdin.write(line);
    }));
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }

  async open() {
    try { await this.request({ directory: this.directory }); this.ready = true; }
    catch (error) { this.close(); throw error; }
  }

  async list(): Promise<unknown[]> {
    const reply = await this.request({ action: 'list' });
    if (!Array.isArray(reply)) throw new CoreError('Invalid recovery list.');
    return reply;
  }

  async save(id: string, receipt: object) {
    // Snapshot before yielding. The network loop can update a receipt while
    // earlier saves are still waiting for another writer.
    const entry = JSON.stringify({ id, receipt: JSON.stringify(receipt) });
    const bytes = Buffer.byteLength(entry) + 1;
    if (!this.batch || generationRules().studioGroup(0, this.batch.entries.length, this.batch.bytes + bytes)) {
      const entries: string[] = [];
      const result = this.request(entries);
      const group = this.batch = { entries, result, bytes: 0 };
      queueMicrotask(() => { if (this.batch === group) this.batch = undefined; });
    }
    const batch = this.batch;
    batch.bytes += bytes;
    const index = batch.entries.push(entry) - 1;
    const results = await batch.result;
    const outcome = Array.isArray(results) && results.length === batch.entries.length && results[index];
    if (outcome?.ok !== true) {
      throw new CoreError(outcome?.error ?? 'Invalid download journal acknowledgement.', bloodStatus(outcome?.code));
    }
  }

  async remove(id: string) {
    await this.request({ action: 'remove', id });
  }

  close() {
    if (this.closed) return this.stopped;
    this.closed = true;
    this.waitForReply?.reject(new CoreError('Download journal closed.'));
    this.waitForReply = undefined;
    this.child.stdin.end();
    return this.stopped;
  }
}
