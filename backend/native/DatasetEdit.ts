import { dirname, join } from 'node:path';
import { readJsonObject, RequestBodyTooLargeError } from '../BoundedRequestBody';
import { createDatasetArchive } from '../DatasetArchiveService';
import { MAX_DATASET_CONCEPT_SETTINGS_REQUEST_BYTES, readDatasetConceptSettings, writeDatasetConceptSettings } from '../DatasetConceptSettingsFile';
import { moveDatasetImages } from '../DatasetImageMoveService';
import { DatasetLockError, withDatasetConceptLocks } from '../DatasetConceptLock';
import { runBlood } from './BloodSession';
import { CoreError } from './CoreError';
import { datasetText, datasetWindow } from './DatasetImportRules';
import { generationRules } from './GenerationRules';
import { runtimeSegment } from './RuntimePaths';

const routes = ['', 'create', 'archive', 'delete', 'rename', 'concept', 'delete-concept', 'images',
  'settings', 'move-images', 'delete-images'] as const;

export function datasetEditRoute(path: string, method: string) {
  if (!path.startsWith('/api/datasets')) return '';
  const verb = method === 'GET' ? 1 : method === 'POST' ? 2 : method === 'PUT' ? 3 : method === 'DELETE' ? 4 : 0;
  // Only fixed labels up to 13 units need their exact spelling. Keep the
  // component boundaries of oversized encoded names without growing WASM.
  if (path.length > datasetWindow) {
    const parts = path.split('/', 8);
    if (parts.length === 8) return '';
    path = parts.map(part => part.slice(0, 14)).join('/');
  }
  const api = generationRules();
  const units = datasetText(api, path);
  return routes[api.datasetEditPolicy(units.byteOffset, units.length, verb)];
}

export function datasetNewName(name: string) {
  if (typeof name !== 'string' || !name) throw new CoreError('Invalid dataset name', 400);
  const api = generationRules();
  let output = '';
  for (let i = 0; i < name.length; i += datasetWindow) {
    const units = datasetText(api, name.slice(i, i + datasetWindow));
    api.datasetEditName(units.byteOffset, units.length, 0, 0, 0);
    output += Buffer.from(api.memory.buffer, units.byteOffset, units.byteLength).toString('utf16le');
  }
  return output;
}

export function datasetConceptName(value: unknown, repeats: unknown, reg: unknown) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) throw new CoreError('Concept name required', 400);
  const api = generationRules();
  const units = datasetText(api, name.slice(0, 4).padEnd(21, '\0'));
  const count = repeats ?? 10;
  const width = api.datasetEditName(units.byteOffset, units.length, 1, typeof count === 'number' ? count : NaN, +!!reg);
  if (width === -1) throw new CoreError('Repeats must be a positive integer', 400);
  if (width === -2) throw new CoreError('Ordinary concept names cannot start with "reg_"', 400);
  if (width <= 0) throw new CoreError('Invalid concept name', 400);
  const prefix = Buffer.from(api.memory.buffer, units.byteOffset, width * 2).toString('utf16le');
  const folder = runtimeSegment(prefix + name);
  if (!folder) throw new CoreError('Invalid concept name', 400);
  return folder;
}

export function datasetArchiveMetrics(source: number, archive: number) {
  const api = generationRules();
  return {
    savedBytes: api.datasetArchiveMetric(source, archive, 0),
    compressionPercent: api.datasetArchiveMetric(source, archive, 1),
  };
}

type FolderAction = 'create' | 'concept' | 'delete' | 'delete-legacy' | 'rename' | 'delete-concept';
type FolderResult = { archiveRenamed: boolean; archiveFailed: boolean };
function lockedFolderEdit(action: FolderAction, path: string, target?: string, root = dirname(path)) {
  return runBlood<FolderResult>('dataset-folder', { action, root, path, target }, { timeoutMs: 120_000 });
}

export function editDatasetFolder(action: FolderAction, path: string, target?: string, root = dirname(path)) {
  return withDatasetConceptLocks(target ? [path, target] : [path], () =>
    lockedFolderEdit(action, path, target, root));
}

type Removal = { status: number; deleted: number; problem: string };
type Preflight = { missing: string; conflict: string };

// Only exceptional Unicode spellings need a round trip. A fold response
// always precedes mutation. Do not retry a lost acknowledgement.
export async function removeDatasetImages(directory: string, selected: unknown[]): Promise<Removal> {
  if (selected.some(name => typeof name !== 'string')) throw new CoreError('Invalid or duplicate image name', 400);
  const folds: { text: string; lower: string }[] = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    const result = await runBlood<Removal | Preflight | { fold: string[] }>('dataset-selection',
      { directory, selected, action: 'remove', folds }, { timeoutMs: 120_000, lane: 'remove' });
    if ('fold' in result) {
      for (const text of new Set(result.fold)) folds.push({ text, lower: text.toLowerCase() });
    } else if ('missing' in result) {
      if (result.missing) throw new CoreError('Image not found: ' + result.missing, 404);
      if (result.conflict) throw new CoreError('Dataset sidecar is not a file: ' + result.conflict, 409);
      throw new CoreError('Incomplete dataset deletion result.');
    } else return result;
  }
  throw new CoreError('Dataset is changing. Refresh before retrying deletion.', 409);
}

type EditRoute = Exclude<typeof routes[number], '' | 'images'>;
type EditHost = {
  json(data: unknown, status?: number): Response;
  resolveDatasetPathSafe(name: string): Promise<string | null>;
  resolveDatasetConceptPathSafe(dataset: string, concept: string): Promise<string | null>;
  pathAccessible(path: string): Promise<boolean>;
  normalizePathForCompare(path: string): string;
  datasetArchiveBuilds: Set<string>;
};

const errors = [
  '', 'Invalid dataset operation', 'Invalid dataset or concept path', 'Invalid dataset name',
  'Dataset name required', 'New name required', 'Invalid concept settings', 'Invalid move request',
  'dataset, images, from, and to required', 'Invalid delete request', 'dataset, concept, and images required',
  'Invalid concept path', 'Invalid dataset path', 'Delete a root concept through the folder delete action.',
];

function segment(value: string) {
  try { return runtimeSegment(decodeURIComponent(value)); } catch { return ''; }
}

class EditInputError extends CoreError {}

export async function handleDatasetEdit(req: Request, path: string, route: EditRoute, host: EditHost) {
  const { json, resolveDatasetPathSafe: root, resolveDatasetConceptPathSafe: child, pathAccessible, datasetArchiveBuilds } = host;
  const operation = routes.indexOf(route);
  const plan = (phase: number, facts: number) => {
    const result = generationRules().datasetEditPlan(operation, phase, facts);
    if (result < 0) throw new EditInputError(errors[-result], 400);
    return result;
  };
  try {
    const mode = plan(0, +(req.method === 'GET'));
    const parts = path.split('/');
    let dataset = mode & 4 ? segment(parts[3]) : '';
    let concept = mode & 8 ? segment(parts[5]) : '';
    if (mode & 4) plan(1, +!!dataset | (+!!concept << 1));

    let primary = concept ? await child(dataset, concept) : dataset ? await root(dataset) : null;
    if (mode & 4 && !primary) plan(3, 0);
    if (route === 'settings') {
      if (!await pathAccessible(primary!)) return json({ error: 'Concept not found' }, 404);
      if (!(mode & 3)) return json({ settings: await readDatasetConceptSettings(primary!, concept) });
    }

    const reader = mode & 3;
    const input: Record<string, unknown> | null = reader === 1 ? await req.json() as Record<string, unknown> | null
      : reader === 2 ? await readJsonObject(req, false, MAX_DATASET_CONCEPT_SETTINGS_REQUEST_BYTES)
      : reader === 3 ? await readJsonObject(req, false, 512 * 1024) : null;
    const body = input ?? {};
    const images = Array.isArray(body.images) ? body.images : [];
    plan(2, +!!input | (+!!body.name << 1) | (+!!body.newName << 2) | (+!!body.dataset << 3)
      | (+!!images.length << 4) | (+!!body.from << 5) | (+!!body.to << 6) | (+!!body.concept << 7));

    let target = '', destination = '';
    let secondary: string | null = null;
    if (reader === 3) {
      dataset = runtimeSegment(body.dataset);
      concept = runtimeSegment(route === 'move-images' ? body.from : body.concept);
      if (route === 'move-images') {
        target = runtimeSegment(body.toDataset || body.dataset);
        destination = runtimeSegment(body.to);
      }
      plan(1, +!!dataset | (+!!concept << 1) | (+!!target << 2) | (+!!destination << 3));
      primary = await child(dataset, concept);
      if (destination) secondary = await child(target, destination);
    } else if (route === 'concept' || route === 'create') {
      dataset = route === 'concept' ? datasetConceptName(body.name, body.repeats, body.isReg)
        : datasetNewName(body.name as string);
      primary = await root(dataset);
    } else if (route === 'delete-concept') {
      secondary = await root(dataset);
    } else if (route === 'rename' || route === 'archive') {
      if (!await pathAccessible(primary!)) return json({ error: 'Dataset not found' }, 404);
      if (route === 'rename') {
        target = datasetNewName(body.newName as string);
        secondary = await root(target);
        if (await root(dataset) !== primary) return json({ error: 'Invalid dataset path' }, 400);
      }
    }

    const count = plan(3, +!!primary | (+!!secondary << 1) | (+(primary === secondary) << 2));
    const source = primary!;
    const locks = count === 2 ? [source, secondary!] : [source];
    const archiveKey = route === 'archive' ? host.normalizePathForCompare(source) : '';
    if (archiveKey && datasetArchiveBuilds.has(archiveKey)) {
      return json({ error: 'This dataset archive is already being built.' }, 409);
    }
    if (archiveKey) datasetArchiveBuilds.add(archiveKey);
    try {
      return await withDatasetConceptLocks(locks, async waited => {
        if (waited) {
          const current = concept ? await child(dataset, concept) : await root(dataset);
          const next = destination ? await child(target, destination)
            : target ? await root(target) : route === 'delete-concept' ? await root(dataset) : null;
          if (current !== source || next !== secondary) {
            return json({ error: 'Dataset folder changed. Refresh before retrying.' }, 409);
          }
        }
        switch (route) {
          case 'settings':
            return json({ success: true, settings: await writeDatasetConceptSettings(source, concept, body) });
          case 'move-images':
            if (!await pathAccessible(source) || !await pathAccessible(secondary!)) {
              return json({ error: 'Source or destination concept not found' }, 404);
            }
            return json({ success: true, moved: await moveDatasetImages(source, secondary!, images) });
          case 'delete-images': {
            if (!await pathAccessible(source)) return json({ error: 'Concept not found' }, 404);
            const { status, problem, deleted } = await removeDatasetImages(source, images);
            return problem ? json({ error: problem, deleted }, status) : json({ success: true, deleted });
          }
          case 'archive': {
            const archivePath = join(dirname(source), dataset + '.zip');
            const result = await createDatasetArchive({ datasetPath: source, datasetName: dataset, archivePath, signal: req.signal });
            return json({ success: true, ...result, ...datasetArchiveMetrics(result.sourceBytes, result.archiveBytes) });
          }
          default: {
            // Already locked. The low-level worker must not reserve the same paths twice.
            const result = await lockedFolderEdit(route, source, route === 'rename' ? secondary! : undefined,
              route === 'delete-concept' ? secondary! : dirname(source));
            if (result.archiveFailed) console.warn('[Datasets] Dataset renamed but its share archive could not be renamed.');
            if (route === 'rename') return json({ success: true, name: target, archiveRenamed: result.archiveRenamed });
            if (route === 'create') return json({ success: true, name: dataset });
            if (route === 'concept') return json({ success: true, folder: dataset, dataset });
            return json({ success: true });
          }
        }
      });
    } finally {
      if (archiveKey) datasetArchiveBuilds.delete(archiveKey);
    }
  } catch (error) {
    if (error instanceof EditInputError) return json({ error: error.message }, 400);
    const failure = error instanceof RequestBodyTooLargeError ? 1 : error instanceof DatasetLockError ? 2
      : error instanceof CoreError ? error.status : 0;
    const status = plan(4, failure);
    const message = error instanceof Error ? error.message : String(error);
    if (route === 'archive') console.error('[Datasets] Failed to archive dataset:', error);
    if (route === 'delete-images' && !(error instanceof CoreError && error.status < 500)) {
      return json({ error: message, deleted: 0 }, status);
    }
    return json({ error: message }, status);
  }
}
