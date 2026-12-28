import { createHash, randomUUID } from 'crypto';
import { createReadStream, type BigIntStats } from 'fs';
import * as fs from 'fs/promises';
import { basename, extname, join, relative, isAbsolute, resolve } from 'path';
import sharp from 'sharp';
import { MetadataParser } from './MetadataParser';
import { classifyUmbraMediaMetadata } from '../shared/nsfwPrivacyClassifier';
import { detectUmbraUiCensorRegions, type UmbraUiCensorDetection } from './UmbraUiCensorDetectorService';
import { applyUmbraUiImageCensor } from './UmbraUiMediaToolsService';
import { renderCensorReviewMask, censorReviewOverlayRegions } from './UmbraUiCensorReviewMask';
import { CensorReviewError, planReviewRender } from './native/ReviewProject';
import { reviewDetections, reviewOutputs } from './native/ReviewStages';
import { copyFileExclusive } from './FsTransferCopy';
import { imageFrame, reviewSettings } from './native/ImageTools';
import { reviewExtension, reviewSize, type ReviewChange } from './native/ReviewFlow';
import { ReviewStore } from './native/ReviewStore';
import {
  type CensorReviewItem,
  type CensorReviewProject,
  type CensorReviewProjectSummary,
} from '../shared/umbra-ui/censorReview';

const MAX_PIXELS = 64 * 1024 * 1024;
export { CensorReviewError };
function id(value: string): string {
  if (!/^[a-f0-9-]{36}$/i.test(value)) throw new CensorReviewError('Invalid review identifier.');
  return value;
}
async function stageBytes(path: string, bytes: Uint8Array): Promise<BigIntStats> {
  const file = await fs.open(path, 'wx');
  let partial: BigIntStats | null = null;
  try {
    await file.writeFile(bytes);
    await file.sync();
    return await file.stat({ bigint: true });
  } catch (error) {
    partial = await file.stat({ bigint: true }).catch(() => null);
    throw error;
  } finally {
    await file.close();
    if (partial && unchanged(await fs.lstat(path, { bigint: true }).catch(() => null), partial))
      await fs.unlink(path).catch(() => undefined);
  }
}

function unchanged(current: BigIntStats | null, original: BigIntStats) {
  return current?.isFile() && current.dev === original.dev && current.ino === original.ino
    && current.size === original.size && current.mtimeNs === original.mtimeNs;
}

async function hash(path: string): Promise<string> {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest('hex');
}

export class UmbraUiCensorReviewService {
  readonly directory: string;
  private busy = new Set<string>();
  private computing = false;
  private readonly store: ReviewStore;
  constructor(
    private rootDir: string,
    private sourceDir: string,
    private detector = detectUmbraUiCensorRegions,
  ) {
    this.directory = resolve(rootDir, 'User', 'UmbraUI', 'CensorReviews');
    this.store = new ReviewStore(this.directory);
  }
  private projectDir(projectId: string) {
    return join(this.directory, id(projectId));
  }
  private itemDir(projectId: string, itemId: string) {
    return join(this.projectDir(projectId), 'items', id(itemId));
  }
  private async owned(path: string): Promise<string> {
    const root = await fs.realpath(this.directory),
      resolved = await fs.realpath(path);
    const child = relative(root, resolved);
    const expected = join(root, relative(this.directory, path));
    if (relative(this.directory, root) || relative(expected, resolved) || isAbsolute(child) || child === '..' || child.startsWith('../') || child.startsWith('..\\'))
      throw new CensorReviewError('Review path is outside its project storage.', 403);
    return resolved;
  }
  private async locked<T>(key: string, action: () => Promise<T>): Promise<T> {
    if (this.busy.has(key))
      throw new CensorReviewError('This image is busy. Wait for its current operation to finish.', 409);
    this.busy.add(key);
    try {
      return await action();
    } finally {
      this.busy.delete(key);
    }
  }
  private async compute<T>(action: () => Promise<T>): Promise<T> {
    if (this.computing)
      throw new CensorReviewError('A censor operation is already running. Retry when it finishes.', 409);
    this.computing = true;
    try {
      return await action();
    } finally {
      this.computing = false;
    }
  }
  list(): Promise<CensorReviewProjectSummary[]> {
    return this.store.list();
  }
  create(name: string): Promise<CensorReviewProject> {
    return this.store.create(randomUUID(), name);
  }
  rename(projectId: string, name: string): Promise<CensorReviewProject> {
    return this.locked(projectId, () => this.store.rename(projectId, name));
  }
  getProject(projectId: string): Promise<CensorReviewProject> {
    return this.store.project(projectId);
  }
  async getItem(projectId: string, itemId: string): Promise<CensorReviewItem> {
    return (await this.store.item(projectId, itemId)).item;
  }
  removeItem(projectId: string, itemId: string, revision: unknown): Promise<CensorReviewProject> {
    return this.locked(projectId, () => this.locked(`${projectId}/${itemId}`,
      () => this.store.remove(projectId, itemId, revision)));
  }

  async importImage(
    projectId: string,
    source: { path?: string; bytes?: Uint8Array; name: string; tags?: string[] },
    initialSettings?: unknown,
  ): Promise<CensorReviewProject> {
    return this.locked(projectId, async () => {
      await this.store.prepare(projectId);
      const extension = extname(source.name).toLowerCase();
      await reviewExtension(basename(source.name));
      const sourceStat = source.path ? await fs.stat(source.path, { bigint: true }) : null;
      const size = sourceStat ? Number(sourceStat.size) : source.bytes?.byteLength ?? 0;
      await reviewSize(size);
      const itemId = randomUUID(),
        directory = this.itemDir(projectId, itemId);
      await this.owned(join(this.projectDir(projectId), 'items'));
      await fs.mkdir(directory);
      const folder = await fs.lstat(await this.owned(directory), { bigint: true });
      const staged = new Map<string, BigIntStats>();
      const sourceFile = `source${extension}`,
        sourcePath = join(directory, sourceFile);
      try {
        if (source.path && sourceStat) {
          const stagedSource = await copyFileExclusive(source.path, sourcePath).catch(error => {
            if (error instanceof Error && error.message.startsWith('Source changed during transfer'))
              throw new CensorReviewError('Source changed during import. Retry once it has finished writing.');
            throw error;
          });
          staged.set(sourceFile, stagedSource);
          const after = await fs.stat(source.path, { bigint: true });
          if (!unchanged(after, sourceStat)) {
            throw new CensorReviewError('Source changed during import. Retry once it has finished writing.');
          }
        } else staged.set(sourceFile, await stageBytes(sourcePath, source.bytes!));
        await this.owned(sourcePath);
        const metadata = await sharp(sourcePath, { limitInputPixels: MAX_PIXELS }).metadata();
        const { originalWidth: width, originalHeight: height } = await imageFrame('import', {}, metadata)
          .catch(error => { throw new CensorReviewError(error.message); });
        const thumbnail = await sharp(sourcePath)
          .rotate()
          .resize(256, 256, { fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 80 })
          .toBuffer();
        const thumbnailPath = join(await this.owned(directory), 'thumbnail.jpg');
        staged.set('thumbnail.jpg', await stageBytes(thumbnailPath, thumbnail));
        const item = {
          id: itemId,
          name: basename(source.name),
          originalPath: source.path || '',
          sourceFile,
          sourceHash: await hash(sourcePath),
          width,
          height,
          sourceBytes: size,
          protectedMedia:
            classifyUmbraMediaMetadata(
              await MetadataParser.parse(sourcePath).catch(() => ({})),
              source.tags,
            ) === 'nsfw',
          settings: await reviewSettings(initialSettings),
        };
        return await this.store.attach(projectId, item, folder, staged);
      } catch (error) {
        await this.store.rollback(projectId, itemId, folder, staged).catch(() => undefined);
        throw error;
      }
    });
  }
  private persist(projectId: string, item: CensorReviewItem, change: ReviewChange): Promise<CensorReviewItem> {
    return this.store.save(projectId, item, change);
  }
  async saveEdits(
    projectId: string,
    itemId: string,
    input: Parameters<ReviewStore['edit']>[2],
    resolveOverlay: (path: string) => string | Promise<string>,
  ): Promise<CensorReviewItem> {
    return this.locked(`${projectId}/${itemId}`, () =>
      this.store.edit(projectId, itemId, input, resolveOverlay));
  }
  async detect(projectId: string, itemId: string, revision: number): Promise<CensorReviewItem> {
    return this.locked(`${projectId}/${itemId}`, () =>
      this.compute(async () => {
        const { item, floor } = await this.store.item(projectId, itemId, 'detect', revision);
        const staged = new Map<string, BigIntStats>();
        try {
          const directory = this.itemDir(projectId, itemId);
          let warnings: string[] = [];
          const detections = await this.detector({
            rootDir: this.rootDir,
            sourceDir: this.sourceDir,
            sourcePath: await this.owned(join(directory, item.sourceFile)),
            targets: item.settings.targets,
            threshold: item.settings.cutoff,
            reviewThreshold: floor,
            padding: item.settings.padding,
            onWarnings: (value) => {
              warnings = value;
            },
          });
          const regions = await reviewDetections(detections, randomUUID);
          for (const [index, region] of regions.entries()) {
            if (region.maskFile) {
              const mask = Buffer.from(detections[index].maskPngBase64!, 'base64');
              staged.set(region.maskFile, await stageBytes(join(await this.owned(directory), region.maskFile), mask));
            }
          }
          item.regions = regions;
          item.warnings = warnings;
          return await this.persist(projectId, item, { event: 'detected', floor });
        } catch (error) {
          if (staged.size) await this.store.release(projectId, itemId, staged).catch(() => undefined);
          const message = error instanceof Error ? error.message : String(error);
          await this.persist(projectId, item, { event: 'failure', message });
          throw error;
        }
      }),
    );
  }
  async render(projectId: string, itemId: string, revision: number): Promise<CensorReviewItem> {
    return this.locked(`${projectId}/${itemId}`, () =>
      this.compute(async () => {
        const { item } = await this.store.item(projectId, itemId, 'render', revision);
        const staged = new Map<string, BigIntStats>();
        try {
          const directory = this.itemDir(projectId, itemId);
          const auto: UmbraUiCensorDetection[] = [];
          const plan = await planReviewRender(item);
          for (const index of plan.autoIndices) {
            const region = item.regions[index];
            auto.push({
              ...region,
              maskPngBase64: region.maskFile
                ? (await fs.readFile(await this.owned(join(directory, region.maskFile)))).toString('base64')
                : undefined,
            });
          }
          const mask = await renderCensorReviewMask(item.width, item.height, auto, item.rectangles, plan.paths);
          const { maskFile, previewFile, coverage } = await reviewOutputs(randomUUID(), item.settings, mask.hasCoverage);
          const regions = coverage === 'empty'
            ? []
            : coverage === 'overlay'
              ? await censorReviewOverlayRegions(mask.bytes, item.width, item.height, plan.boxes)
              : [{ x: 0, y: 0, width: 1, height: 1, maskPngBase64: mask.bytes.toString('base64') }];
          // Publish the shared-name mask only after the preview encoder
          // finishes. Its UUID must stay private while the encoder opens it.
          const preview = join(await this.owned(directory), previewFile);
          const censored = await applyUmbraUiImageCensor({
            sourcePath: await this.owned(join(directory, item.sourceFile)),
            outputPath: preview,
            mode: item.settings.mode,
            overlayPath: item.settings.overlayPath || undefined,
            mosaicSize: item.settings.mosaicSize,
            regions,
            exportSettings: item.settings,
          });
          staged.set(previewFile, await fs.lstat(await this.owned(preview), { bigint: true }));
          staged.set(maskFile, await stageBytes(join(await this.owned(directory), maskFile), mask.bytes));
          return await this.persist(projectId, item, { event: 'rendered', maskFile, previewFile, censored });
        } catch (error) {
          if (staged.size) await this.store.release(projectId, itemId, staged).catch(() => undefined);
          const message = error instanceof Error ? error.message : String(error);
          await this.persist(projectId, item, { event: 'failure', message });
          throw error;
        }
      }),
    );
  }
  async approveUncensored(projectId: string, itemId: string, revision: number): Promise<CensorReviewItem> {
    return this.locked(`${projectId}/${itemId}`, () => this.store.decide(projectId, itemId, revision, 'original'));
  }
  async review(
    projectId: string,
    itemId: string,
    revision: number,
    approve: boolean,
  ): Promise<CensorReviewItem> {
    return this.locked(`${projectId}/${itemId}`, () =>
      this.store.decide(projectId, itemId, revision, approve ? 'approve' : 'reject'));
  }
  async asset(projectId: string, itemId: string, filename: string): Promise<string> {
    await this.store.asset(projectId, itemId, filename);
    return this.owned(join(this.itemDir(projectId, itemId), filename));
  }
  async exportItem(
    projectId: string,
    itemId: string,
    revision: number,
    resolveOutput: (originalPath: string) => string | Promise<string>,
    register: (path: string, censored: boolean, protectedMedia: boolean) => Promise<void>,
  ): Promise<{ item: CensorReviewItem; path: string }> {
    return this.locked(`${projectId}/${itemId}`, async () => {
      const { item } = await this.store.item(projectId, itemId, 'export', revision);
      const directory = await resolveOutput(item.originalPath);
      await this.store.exportFile(projectId, item, directory, basename(item.name, extname(item.name)));
      const receipt = item.lastExport!;
      if (!receipt.registered) {
        await register(receipt.path, item.censored, item.protectedMedia);
        await this.persist(projectId, item, { event: 'registered' });
      }
      return { item, path: receipt.path };
    });
  }
}
