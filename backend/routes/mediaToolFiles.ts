import { randomBytes } from 'node:crypto';
import { open, realpath, stat, type FileHandle } from 'node:fs/promises';
import { constants, type BigIntStats } from 'node:fs';
import { basename, extname } from 'node:path';
import { Readable } from 'node:stream';
import { generationRules } from '../native/GenerationRules';
import { selectionProbeLimit } from '../native/HostSelection';
import { studioInterval } from '../native/StudioMedia';

type Identity = Pick<BigIntStats, 'dev' | 'ino' | 'size' | 'mtimeNs'>;
type PendingGrant = Identity & { path: string };
type Grant = PendingGrant & { expiresAt: number };
type FileProbes = {
  realpath(path: string): Promise<string>;
  stat(path: string): Promise<Identity & Pick<BigIntStats, 'isFile'>>;
};
type Links = { previewUrl?: string; downloadUrl?: string };
const prefix = '/api/umbra-ui/media-tools/file/';

export class MediaToolFiles {
  private readonly grants = new Map<string, Grant>();

  constructor(
    private readonly extensions: ReadonlySet<string>,
    private readonly clientPath: (path: string) => string,
    private readonly gallery: (clientPath: string) => Promise<unknown>,
    private readonly clock: () => number = Date.now,
    private readonly probes: FileProbes = { realpath, stat: path => stat(path, { bigint: true }) },
  ) {}

  async links(path: string, host: boolean, review = false): Promise<Links> {
    const client = host || review ? this.clientPath(path) : '';
    const result = await this.prepare(path, client, host, review);
    if (!('path' in result)) return result;
    const pending = new Map<string, PendingGrant>();
    const previewUrl = this.reserve(pending, result);
    this.publish(pending);
    return { previewUrl, downloadUrl: `${previewUrl}?download=1` };
  }

  // Only the host-authorized native picker calls this. Use the very same
  // Gallery authorization and physical identity checks as links(). Probe
  // a bounded page concurrently, but publish in input order, including
  // repeated files. No file handles or tokens are acquired by a probe.
  async hostPreviews(paths: string[], signal?: AbortSignal) {
    if (signal?.aborted) return { paths: [], previewUrls: {} };
    const pending = new Map<string, PendingGrant>();
    const clients = paths.map(path => this.clientPath(path));
    const previewUrls: Record<string, string> = {};
    const width = selectionProbeLimit();
    for (let offset = 0; offset < paths.length; offset += width) {
      if (signal?.aborted) return { paths: [], previewUrls: {} };
      const page = await Promise.allSettled(paths.slice(offset, offset + width).map(
        (path, index) => this.prepare(path, clients[offset + index], true, false),
      ));
      if (signal?.aborted) return { paths: [], previewUrls: {} };
      for (const [index, entry] of page.entries()) {
        if (entry.status === 'rejected') throw entry.reason;
        if (!('path' in entry.value)) continue;
        previewUrls[clients[offset + index]] = this.reserve(pending, entry.value);
      }
    }
    this.publish(pending);
    return { paths: clients, previewUrls };
  }

  private async prepare(path: string, client: string, host: boolean, review: boolean): Promise<Links | PendingGrant> {
    const visible = (host || review) && !!await this.gallery(client);
    switch (generationRules().mediaFileGrant(3, 0, +host, +visible, +review, 0)) {
      case 1: {
        const previewUrl = `/api/fs/image?${new URLSearchParams({ path: client })}`;
        return { previewUrl, downloadUrl: `${previewUrl}&download=1` };
      }
      case 2: break;
      default: return {};
    }
    const physical = await this.probes.realpath(path);
    const policy = generationRules().mediaFileGrant;
    const supported = this.extensions.has(extname(physical).toLowerCase());
    const file = supported ? await this.probes.stat(physical) : null;
    switch (policy(4, 0, +supported, +!!file?.isFile(), 0, 0)) {
      case 1: throw new Error('The selected media file type is unsupported.');
      case 2: throw new Error('The selected media file is unavailable.');
    }
    const { dev, ino, size, mtimeNs } = file!;
    return { path: physical, dev, ino, size, mtimeNs };
  }

  private insert<T>(table: Map<string, T>, token: string, entry: T) {
    const policy = generationRules().mediaFileGrant;
    while (policy(2, table.size, 0, 0, 0, 0)) {
      const oldest = table.keys().next().value;
      if (!oldest) break;
      table.delete(oldest);
    }
    table.set(token, entry);
  }

  private reserve(pending: Map<string, PendingGrant>, file: PendingGrant) {
    const token = randomBytes(24).toString('hex');
    this.insert(pending, token, file);
    return prefix + token;
  }

  // Canceling a later page or rejecting a file must not evict unrelated
  // links. The pending table uses the same cap as the live grants. Sweep
  // the latter just once and publish synchronously, without another await.
  private publish(pending: Map<string, PendingGrant>) {
    if (!pending.size) return;
    const policy = generationRules().mediaFileGrant;
    const now = this.clock();
    const expiresAt = now + policy(0, 0, 0, 0, 0, 0);
    for (const [key, grant] of this.grants) {
      if (policy(1, grant.expiresAt - now, 0, 0, 0, 0)) this.grants.delete(key);
    }
    for (const [token, file] of pending) this.insert(this.grants, token, { ...file, expiresAt });
  }

  // Only the host-only route calls this handler. Check the opened handle,
  // then hand that same handle to the response stream. A path replacement
  // cannot redirect the response to a second, unchecked file.
  async serve(req: Request, url: URL): Promise<Response> {
    const token = url.pathname.slice(prefix.length);
    const grant = this.grants.get(token);
    const policy = generationRules().mediaFileGrant;
    const expired = () => new Response('File link expired', { status: 404 });
    const unavailable = () => new Response('File is no longer available', { status: 404 });
    const valid = /^[a-f0-9]{48}$/.test(token);
    const check = policy(5, (grant?.expiresAt ?? 0) - this.clock(), +valid, +!!grant, 0, 0);
    if (check === 1) return new Response('File not found', { status: 404 });
    if (!grant || check === 2) {
      this.grants.delete(token);
      return expired();
    }

    let handle: FileHandle | undefined;
    try {
      const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
      handle = await open(grant.path, flags).catch(() => undefined);
      const current = await handle?.stat({ bigint: true }).catch(() => null);
      const active = this.grants.get(token) === grant;
      const sameFile = current?.dev === grant.dev && current.ino === grant.ino;
      const sameData = current?.size === grant.size && current.mtimeNs === grant.mtimeNs;
      const decision = policy(6, grant.expiresAt - this.clock(), +active, +!!current?.isFile(), +sameFile, +sameData);
      if (!handle || decision !== 0) {
        if (active) this.grants.delete(token);
        return decision === 2 ? expired() : unavailable();
      }

      const size = Number(grant.size);
      const range = req.headers.get('range')?.trim() || '';
      const bounds = range ? studioInterval(range, size) : null;
      const status = policy(7, 0, +!!range, +!!bounds, 0, 0);
      const headers: Record<string, string> = {
        'Content-Type': Bun.file(grant.path).type || 'application/octet-stream',
        'Cache-Control': 'private, no-store',
        'Accept-Ranges': 'bytes',
      };
      if (url.searchParams.get('download') === '1') {
        const rawName = basename(grant.path) || 'umbra-media';
        const ascii = rawName.replace(/[^\x20-\x7e]+/g, '_').replace(/["\\\r\n]/g, '_') || 'umbra-media';
        headers['Content-Disposition'] = `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(rawName)}`;
      }
      if (status === 416) return new Response(null, { status, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
      if (bounds) headers['Content-Range'] = `bytes ${bounds.start}-${bounds.end}/${size}`;
      headers['Content-Length'] = String(bounds ? bounds.end - bounds.start + 1 : size);
      if (!size) return new Response(null, { status, headers });
      const stream = handle.createReadStream({
        start: bounds?.start ?? 0, end: bounds?.end ?? size - 1, autoClose: true, signal: req.signal,
      });
      // Bound queued bytes even if a slow client pauses a large video.
      const body = Readable.toWeb(stream, {
        strategy: { highWaterMark: 256 * 1024, size: chunk => chunk.byteLength },
      });
      // FileHandle streams emit bytes. Node and DOM disagree on the BYOB
      // overloads of getReader at the Response boundary.
      const response = new Response(body as unknown as Response['body'], { status, headers });
      handle = undefined;
      return response;
    } finally {
      await handle?.close().catch(() => undefined);
    }
  }
}
