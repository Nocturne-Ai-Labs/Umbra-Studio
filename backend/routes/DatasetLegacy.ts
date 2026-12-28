import * as fs from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { BooruApiConfig } from '../booruApi';
import { RequestBodyTooLargeError } from '../BoundedRequestBody';
import { checkDatasetCaptionSize, DatasetCaptionTooLargeError, MAX_DATASET_CAPTION_REQUEST_BYTES } from '../DatasetCaptionFile';
import { mapBounded } from '../DatasetCatalog';
import { DatasetLockError, withDatasetConceptLocks } from '../DatasetConceptLock';
import { CoreError } from '../native/CoreError';
import { datasetNewName, editDatasetFolder } from '../native/DatasetEdit';
import {
  datasetGate, datasetSelection, datasetTagCaption, deleteDatasetKeys, legacyCatalog,
  maskedDatasetKeys, mergeDatasetKeys, type SelectedImage, verifiedDatasetExtension,
} from '../native/DatasetLegacy';
import { runtimeSegment } from '../native/RuntimePaths';

type Host = {
  datasetsDir: string;
  json(data: unknown, status?: number): Response;
  readJsonObject(req: Request, allowEmpty: boolean, limit: number): Promise<Record<string, unknown> | null>;
  pathAccessible(path: string): Promise<boolean>;
  resolveDatasetPathSafe(dataset: string): Promise<string | null>;
  resolveDatasetConceptPathSafe(dataset: string, concept: string): Promise<string | null>;
  saveCaption(directory: string, file: string, caption: string, revision: string, flat: boolean):
    Promise<{ caption: string; captionRevision: string; path: string }>;
  loadStoredApiKeys(): Promise<BooruApiConfig>;
  updateStoredApiKeys(mutate: (config: BooruApiConfig) => BooruApiConfig): Promise<void>;
  maskCivitaiToken(token: string): string;
  fetchImage(url: string, options: { allowPrivateNetwork: boolean; signal: AbortSignal }):
    Promise<{ bytes: Buffer; contentType: string }>;
  saveImage(directory: string, id: string, extension: string, bytes: Buffer): Promise<string>;
};

async function directoryOwner(path: string) {
  try {
    const [stat, physical] = await Promise.all([fs.stat(path, { bigint: true }), fs.realpath(path)]);
    if (!stat.isDirectory()) throw new DatasetLockError();
    return [stat.dev, stat.ino, stat.birthtimeNs, physical].join('/');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') throw new DatasetLockError();
    throw error;
  }
}

export function createLegacyDatasetRoutes(host: Host) {
  const { datasetsDir, json, pathAccessible } = host;

  async function folder(value: unknown, nested?: unknown) {
    const dataset = runtimeSegment(value);
    const concept = nested && dataset ? runtimeSegment(nested) : '';
    const layout = datasetGate('folder', [dataset, nested, concept]);
    const path = layout === 2
      ? await host.resolveDatasetConceptPathSafe(dataset, concept)
      : await host.resolveDatasetPathSafe(dataset);
    datasetGate('path', [path]);
    return { dataset, path: path!, flat: layout === 1 };
  }

  async function caption(req: Request) {
    try {
      const body = await host.readJsonObject(req, false, MAX_DATASET_CAPTION_REQUEST_BYTES) ?? {};
      datasetGate('caption', [body.dataset, body.image, typeof body.caption === 'string']);
      const { path, flat } = await folder(body.dataset, body.concept);
      return await withDatasetConceptLocks([path], async () => {
        const exists = await pathAccessible(path);
        const image = exists ? runtimeSegment(body.image) : '';
        datasetGate('filename', [exists, image && image === body.image], 0, extname(image));
        const stat = await fs.lstat(join(path, image)).catch(() => null);
        const revision = body.captionRevision;
        datasetGate('revision', [stat?.isFile(), typeof revision === 'string' && revision]);
        const caption = checkDatasetCaptionSize((body.caption as string).trim());
        const saved = await host.saveCaption(path, image, caption, revision as string, flat);
        return json({ success: true, ...saved });
      });
    } catch (error: any) {
      return json({ error: error.message }, error instanceof CoreError ? error.status :
        error instanceof RequestBodyTooLargeError || error instanceof DatasetCaptionTooLargeError ? 413 : 500);
    }
  }

  async function list() {
    try {
      if (!await pathAccessible(datasetsDir)) {
        await fs.mkdir(datasetsDir, { recursive: true });
        return json([]);
      }
      const root = await legacyCatalog(await fs.readdir(datasetsDir, { withFileTypes: true }));
      const datasets = await mapBounded(root.folders, 4, async name => {
        const dir = join(datasetsDir, name);
        const { folders: concepts, images } = await legacyCatalog(await fs.readdir(dir, { withFileTypes: true }));
        let imageCount = images;
        for (const concept of concepts) {
          const files = await fs.readdir(join(dir, concept));
          imageCount += (await legacyCatalog(files)).images;
        }
        return { name, imageCount, conceptCount: concepts.length, concepts };
      });
      return json(datasets);
    } catch (error: any) {
      return json({ error: error.message }, 500);
    }
  }

  async function edit(req: Request, create: boolean) {
    try {
      const body = await req.json() as { name: string };
      if (!body.name) return json({ error: 'Dataset name required' }, 400);
      if (create && typeof body.name !== 'string') throw new TypeError('Dataset name must be a string');
      const name = create ? datasetNewName(body.name) : runtimeSegment(body.name);
      datasetGate('folder', [name]);
      const path = await host.resolveDatasetPathSafe(name);
      if (!path) return json({ error: create ? 'Invalid dataset name' : 'Invalid dataset path' }, 400);
      await editDatasetFolder(create ? 'create' : 'delete-legacy', path);
      return json(create ? { success: true, name, path } : { success: true, message: `Dataset ${body.name} deleted` });
    } catch (error: any) {
      return json({ error: error.message }, error instanceof CoreError ? error.status : 500);
    }
  }

  async function keys(req: Request, method: 'GET' | 'POST' | 'DELETE') {
    try {
      if (method === 'GET') {
        return json({ config: maskedDatasetKeys(await host.loadStoredApiKeys(), host.maskCivitaiToken) });
      }
      // Select against the most recent values inside the serialized writer.
      if (method === 'POST') {
        const body = await req.json() as BooruApiConfig;
        await host.updateStoredApiKeys(existing => mergeDatasetKeys(existing, body));
        console.log('[API Keys] Configuration saved');
      } else {
        const body = await req.json() as { site: string };
        await host.updateStoredApiKeys(existing => deleteDatasetKeys(existing, body.site));
      }
      return json({ success: true });
    } catch (error: any) {
      return json({ error: error.message }, 500);
    }
  }

  async function download(req: Request, isHost: () => boolean) {
    const startedAt = Date.now();
    try {
      const body = await host.readJsonObject(req, false, 1024 * 1024);
      const images = body?.images as SelectedImage[];
      const validArray = Array.isArray(images);
      datasetGate('selection', [body, body?.dataset, validArray], validArray ? images.length : 0);
      const { path, dataset } = await folder(body!.dataset);
      const plan = datasetSelection(images);
      const owner = await withDatasetConceptLocks([path], async () => {
        req.signal.throwIfAborted();
        if (!await pathAccessible(path)) await fs.mkdir(path, { recursive: true });
        if (await host.resolveDatasetPathSafe(dataset) !== path) throw new DatasetLockError();
        return directoryOwner(path);
      });

      let downloaded = 0;
      let errors = 0;
      console.log(`[Download] Batch started dataset=${dataset} images=${images.length}`);
      for (const [index, image] of images.entries()) {
        try {
          req.signal.throwIfAborted();
          const flags = plan[index];
          if (!flags) { errors++; continue; }
          const url = flags & 4 ? image.fullUrl! : image.url;
          // The import service returns the MIME from verified bytes. Never
          // derive the extension from a URL or a remote Content-Type header.
          const { bytes, contentType } = await host.fetchImage(url, {
            allowPrivateNetwork: isHost(), signal: req.signal,
          });
          req.signal.throwIfAborted();
          const extension = verifiedDatasetExtension(contentType);
          const caption = flags & 2 ? await datasetTagCaption(image.tags!) : undefined;
          // Do not hold a directory reservation over a network request.
          // Pin the original directory across the batch, including renames.
          await withDatasetConceptLocks([path], async () => {
            if (await directoryOwner(path) !== owner) throw new DatasetLockError();
            req.signal.throwIfAborted();
            const filename = await host.saveImage(path, image.id, extension, bytes);
            if (caption !== undefined) {
              const sidecar = join(path, filename.slice(0, -extension.length) + '.txt');
              await fs.writeFile(sidecar, caption, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
                if (error.code !== 'EEXIST') throw error;
              });
            }
          });
          downloaded++;
        } catch (error) {
          const failed = datasetGate('failure', [req.signal.aborted, error instanceof DatasetLockError], images.length - index);
          if (!failed) throw error;
          errors += failed;
          if (failed > 1) break;
        }
      }
      console.log(`[Download] Batch completed dataset=${dataset} downloaded=${downloaded} errors=${errors} ms=${Date.now() - startedAt}`);
      return json({ success: true, downloaded, errors, message: `Downloaded ${downloaded} images with captions` });
    } catch (error: any) {
      return json({ error: error.message }, error instanceof CoreError ? error.status :
        error instanceof RequestBodyTooLargeError ? 413 : 500);
    }
  }

  return { caption, list, edit, keys, download };
}
