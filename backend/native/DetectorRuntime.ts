import { randomUUID, createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { bundledHelperRoot } from '../../shared/bundledPythonHelpers';
import { GalleryWorkQueue } from '../../gallery/GalleryWorkQueue';
import { generationRules } from './GenerationRules';
import { mediaQueue, verifyMediaSource } from './MediaWorkers';
import type { DetectorPlan } from './ImageTools';

const file = (path: string) => stat(path).then(info => info.isFile(), () => false);

export async function detectorRuntime(root: string, specialist: boolean, platform = process.platform, exists = file) {
  const win = platform === 'win32';
  const isolated = bundledHelperRoot(root, platform);
  const runtime = join(root, 'Runtime', 'Python311');
  const managed = join(root, 'Tools', 'ComfyUI');
  const names = ['', join(isolated, 'python', win ? 'python.exe' : 'bin/python3.11'),
    join(runtime, win ? 'python.exe' : 'bin/python3.11'),
    join(runtime, win ? 'Scripts/python.exe' : 'bin/python3'),
    join(runtime, 'bin/python'),
    join(managed, 'venv', win ? 'Scripts/python.exe' : 'bin/python3'),
    join(managed, 'venv', 'bin/python'),
    join(managed, '.venv', win ? 'Scripts/python.exe' : 'bin/python3'),
    join(managed, '.venv', 'bin/python')];
  const api = generationRules();
  let step = 0;
  while ((step = api.detectorRuntime(+win, +specialist, step))) {
    if (step === 1 && !await exists(join(isolated, 'installed.json'))) continue;
    if (await exists(names[step])) return { python: names[step], isolated: step === 1 };
  }
  throw new Error('Umbra could not find its Python helper runtime or the managed ComfyUI Python environment. Install ComfyUI from Umbra Studio, then retry image censoring.');
}

export async function detectorCommand(root: string, sourceDir: string, model: string, image: string, plan: DetectorPlan,
  platform = process.platform, exists = file) {
  const { threshold, padding, labels, specialist, reviewThreshold } = plan;
  const { python, isolated } = await detectorRuntime(root, specialist, platform, exists);
  const specialistPath = join(root, 'User', 'Models', 'Detectors', 'anatomy-v2', 'cockAndBallDetection2D_v20.pt');
  const script = join(sourceDir, 'backend', 'python', 'anime_censor_detector.py');
  const paired = !specialist || await exists(specialistPath);
  const flags = generationRules().detectorArguments(+isolated, +specialist, +paired,
    +(paired && await exists(script)), +(reviewThreshold != null));
  if (flags === -1) {
    throw new Error('Paired censoring requires the separately licensed anatomy v2 model. Open Umbra Setup > Models > Automatic censoring for the official download and placement instructions. Place cockAndBallDetection2D_v20.pt in User/Models/Detectors/anatomy-v2. No fallback output was generated.');
  }
  if (flags === -2) throw new Error("Umbra's body-part detector script is missing.");
  return {
    python,
    args: (encoder: string, decoder: string) => [
      ...(flags & 1 ? ['-E', '-s', '-B'] : []), script, '--model', model, '--image', image, '--threshold', String(threshold),
      '--segment-encoder', encoder, '--segment-decoder', decoder, '--padding', String(padding), '--targets', labels.join(','),
      ...(flags & 4 ? ['--review-threshold', String(reviewThreshold)] : []),
      ...(flags & 2 ? ['--specialist-model', specialistPath] : []),
    ],
  };
}

export function detectorInstallation<T>(active: Map<string, Promise<T>>, key: string, prepare: () => Promise<T>) {
  const prior = active.get(key);
  if (generationRules().detectorInstall(0, +!!prior, 0, 0, 0) === 1) return prior!;
  const work = Promise.resolve().then(prepare).finally(() => {
    if (active.get(key) === work) active.delete(key);
  });
  active.set(key, work);
  return work;
}

async function currentDigest(path: string) {
  const hash = createHash('sha256');
  try {
    for await (const chunk of createReadStream(path, { highWaterMark: 256 * 1024 })) hash.update(chunk);
    return hash.digest('hex');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw error;
  }
}

// Hash bounded chunks, then publish the verified new file in the same
// directory. A cancellation or mismatch must preserve any earlier file.
export async function ensureDetectorPart(path: string, expected: string, segmentation: boolean,
  request: () => Promise<Response>) {
  const rules = generationRules();
  if (rules.detectorInstall(1, 0, +(await currentDigest(path) === expected), 0, 0) === 3) return false;
  const response = await request();
  const decision = rules.detectorInstall(2, 0, 0, +response.ok, +!!response.body);
  const invalid = segmentation ? 'Censor segmentation model failed its integrity check.' : 'Body-part detector download failed its integrity check.';
  if (decision === 5) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error((segmentation ? 'Censor segmentation model' : 'Body-part detector') + ' download failed (' + response.status + ').');
  }
  if (decision === 6) throw new Error(invalid);
  const reader = response.body!.getReader();
  const temp = path + '.' + randomUUID() + '.partial';
  const hash = createHash('sha256');
  let owned = false;
  try {
    const output = await open(temp, 'wx');
    owned = true;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        hash.update(value);
        await output.writeFile(value);
      }
    } finally { await output.close(); }
    if (rules.detectorInstall(3, 0, +(hash.digest('hex') === expected), 0, 0) !== 8) throw new Error(invalid);
    await rename(temp, path);
    owned = false;
    return true;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
    if (owned) await rm(temp, { force: true }).catch(() => undefined);
  }
}

let queue: GalleryWorkQueue | undefined;
export function detectorTask<T>(path: string, revision: string, run: () => Promise<T>) {
  queue ??= new GalleryWorkQueue(...mediaQueue('detector'));
  // Different thresholds, masks and warning callbacks remain independent.
  return queue.run(randomUUID(), async () => {
    await verifyMediaSource(path, revision, 'detector', 'before');
    const result = await run();
    await verifyMediaSource(path, revision, 'detector', 'after');
    return result;
  });
}
