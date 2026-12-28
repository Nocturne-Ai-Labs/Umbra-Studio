import * as fs from 'node:fs/promises';
import { constants, type BigIntStats } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { StageKind, stagedKind } from './native/ComfyStaging';
import { FileCheck, sameEntry } from './native/FileWorker';
import { generationRules } from './native/GenerationRules';

const MANIFEST_VERSION = 1;
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
interface StagedVideoPreviewGrant {
  filename: string;
  inputRoot: string;
  physicalPath: string;
  size: number;
  mtimeMs: number;
  revision?: string;
  registeredAt: number;
}

function samePhysicalPath(left: string, right: string): boolean {
  return relative(left, right) === '';
}

function isInsidePhysicalRoot(root: string, candidate: string): boolean {
  const pathFromRoot = relative(root, candidate);
  return pathFromRoot !== '' && !isAbsolute(pathFromRoot) && pathFromRoot !== '..'
    && !pathFromRoot.startsWith('..' + sep);
}

function revision(stat: BigIntStats) {
  return [stat.dev, stat.ino, stat.mtimeNs].join(':');
}

async function inspectStagedVideo(inputRoot: string, filename: string) {
  const physicalRoot = await fs.realpath(inputRoot);
  const candidatePath = join(inputRoot, filename);
  const file = await fs.lstat(candidatePath, { bigint: true });
  if (!file.isFile() || !Number.isSafeInteger(Number(file.size))) return null;
  const physicalPath = await fs.realpath(candidatePath);
  if (!isInsidePhysicalRoot(physicalRoot, physicalPath)) return null;
  return { inputRoot: physicalRoot, physicalPath, file };
}

function isGrant(value: unknown): value is StagedVideoPreviewGrant {
  if (!value || typeof value !== 'object') return false;
  const grant = value as Partial<StagedVideoPreviewGrant>;
  return typeof grant.filename === 'string' && stagedKind(grant.filename) === StageKind.Video
    && typeof grant.inputRoot === 'string' && isAbsolute(grant.inputRoot)
    && typeof grant.physicalPath === 'string' && isAbsolute(grant.physicalPath)
    && typeof grant.size === 'number' && Number.isSafeInteger(grant.size) && grant.size >= 0
    && typeof grant.mtimeMs === 'number' && Number.isFinite(grant.mtimeMs)
    && (grant.revision === undefined || typeof grant.revision === 'string')
    && typeof grant.registeredAt === 'number' && Number.isFinite(grant.registeredAt);
}

const invalid = () => new Error('Invalid staged video preview grant manifest.');

export class UmbraStagedVideoPreviewGrants {
  private writeChain: Promise<void> = Promise.resolve();

  constructor(private readonly manifestPath: string, private readonly maxEntries = 1024) {
    if (!Number.isInteger(maxEntries) || !generationRules().comfyPreviewGrant(0, 0, 0, 0, maxEntries)) {
      throw new Error('Invalid staged video preview grant limit.');
    }
  }

  private async readManifest(): Promise<StagedVideoPreviewGrant[]> {
    const file = await fs.open(this.manifestPath, readFlags).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!file) return [];
    try {
      const stat = await file.stat();
      if (!generationRules().comfyPreviewGrant(1, +stat.isFile(), stat.size, 0, 0)) throw invalid();
      // Read at most the checked length plus one, even if the file grows.
      const bytes = Buffer.allocUnsafe(stat.size + 1);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, null);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset !== stat.size) throw invalid();
      const manifest = JSON.parse(bytes.toString('utf8', 0, offset));
      if (manifest?.version !== MANIFEST_VERSION || !Array.isArray(manifest.grants)
        || !manifest.grants.every(isGrant)) throw invalid();
      return manifest.grants;
    } finally { await file.close(); }
  }

  private async writeManifest(grant: StagedVideoPreviewGrant, grants: StagedVideoPreviewGrant[]): Promise<void> {
    const prefix = '{"version":' + MANIFEST_VERSION + ',"grants":[';
    const rows: string[] = [];
    let bytes = Buffer.byteLength(prefix) + 2;
    const plan = generationRules().comfyPreviewGrant;
    for (const entry of [grant, ...grants]) {
      const superseded = entry !== grant && entry.filename === grant.filename
        && samePhysicalPath(entry.inputRoot, grant.inputRoot);
      const encoded = JSON.stringify(entry);
      const total = bytes + Buffer.byteLength(encoded) + (rows.length ? 1 : 0);
      const step = plan(2, +superseded, total, rows.length, this.maxEntries);
      if (step === 2) break;
      if (step === 0) continue;
      rows.push(encoded);
      bytes = total;
    }
    if (!rows.length) throw invalid();
    await fs.mkdir(dirname(this.manifestPath), { recursive: true });
    const tempPath = this.manifestPath + '.' + randomBytes(8).toString('hex') + '.tmp';
    const file = await fs.open(tempPath, 'wx', 0o600);
    let owner: BigIntStats | undefined;
    try {
      try {
        owner = await file.stat({ bigint: true });
        await file.writeFile(prefix + rows.join(',') + ']}', 'utf8');
        await file.sync();
      } finally { await file.close(); }
      if (!sameEntry(await fs.lstat(tempPath, { bigint: true }), owner, FileCheck.Linked)) throw invalid();
      await fs.rename(tempPath, this.manifestPath);
    } catch (error) {
      const current = await fs.lstat(tempPath, { bigint: true }).catch(() => null);
      if (owner && sameEntry(current, owner, FileCheck.Linked)) await fs.unlink(tempPath).catch(() => undefined);
      throw error;
    }
  }

  async register(inputRoot: string, filename: string, sourcePath: string, expected?: BigIntStats): Promise<void> {
    const operation = this.writeChain.then(async () => {
      const inspected = stagedKind(filename) === StageKind.Video
        ? await inspectStagedVideo(inputRoot, filename).catch(() => null) : null;
      const physicalSource = await fs.realpath(sourcePath).catch(() => null);
      if (!inspected || !physicalSource || !samePhysicalPath(inspected.physicalPath, physicalSource)
        || (expected && !sameEntry(inspected.file, expected, FileCheck.Snapshot))) {
        throw new Error('The staged video is not a regular file inside the ComfyUI input directory.');
      }
      const { file, physicalPath, inputRoot: physicalRoot } = inspected;
      await this.writeManifest({
        filename, inputRoot: physicalRoot, physicalPath, revision: revision(file),
        size: Number(file.size), mtimeMs: Number(file.mtimeNs) / 1e6, registeredAt: Date.now(),
      }, await this.readManifest());
    });
    this.writeChain = operation.catch(() => undefined);
    return operation;
  }

  // Never reopen an authorized path in Bun.file after validating it. The
  // response takes ownership of this exact descriptor, including byte ranges.
  async open(inputRoot: string, filename: string) {
    if (stagedKind(filename) !== StageKind.Video) return null;
    await this.writeChain;
    let handle: fs.FileHandle | undefined;
    try {
      const grants = await this.readManifest();
      const inspected = await inspectStagedVideo(inputRoot, filename);
      if (!inspected) return null;
      const grant = grants.find(entry => entry.filename === filename && samePhysicalPath(entry.inputRoot, inspected.inputRoot));
      if (!grant) return null;
      handle = await fs.open(inspected.physicalPath, readFlags);
      const current = await handle.stat({ bigint: true });
      // Existing version-one grants use the host's millisecond conversion.
      const matches = grant.revision === undefined
        ? grant.mtimeMs === (await handle.stat()).mtimeMs
        : grant.revision === revision(current) && grant.mtimeMs === Number(current.mtimeNs) / 1e6;
      const flags = +samePhysicalPath(grant.physicalPath, inspected.physicalPath)
        | (+sameEntry(current, inspected.file, FileCheck.Snapshot) << 1)
        | (+(grant.size === Number(current.size)) << 2) | (+current.isFile() << 3) | (+matches << 4);
      if (!generationRules().comfyPreviewGrant(3, flags, grant.size, 0, 0)) return null;
      const result = { handle, size: grant.size };
      handle = undefined;
      return result;
    } catch {
      return null;
    } finally { await handle?.close().catch(() => undefined); }
  }
}
