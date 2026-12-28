import { spawn } from 'child_process';
import { detectorPlan, detectorResults } from './native/ImageTools';
import { detectorCommand, detectorInstallation, detectorTask, ensureDetectorPart } from './native/DetectorRuntime';
import { collectMediaOutput, mediaBudget, parseDetectorReply } from './native/MediaWorkers';
import { mediaFileRevision } from './mediaFileRevision';
import * as fs from 'fs/promises';
import { join, resolve } from 'node:path';

export type UmbraUiCensorTarget = 'maleGenitals' | 'femaleGenitals';

export interface UmbraUiCensorDetection {
  reviewOnly?: boolean;
  target: UmbraUiCensorTarget;
  score: number;
  x: number;
  y: number;
  width: number;
  height: number;
  maskPngBase64?: string;
  maskKind?: 'contour' | 'box-fallback';
  maskScore?: number;
}

const MODEL_REVISION = '0cf62fd6b28213b40ae0c0055f92e7ae6a96bdc2';
const MODEL_URL = `https://huggingface.co/deepghs/anime_censor_detection/resolve/${MODEL_REVISION}/censor_detect_v1.0_n/model.onnx`;
const MODEL_SHA256 = '029de0a116f6c3c73bde62d2a8354c78664795579858f3c8e28fc1b4633a891c';
const detectorInstalls = new Map<string, Promise<string>>();
const segmentationInstalls = new Map<string, Promise<string[]>>();
const SEGMENTATION_REVISION = '1cf49585c39567bfc49e991ab8eb31f491ad4877';
const SEGMENTATION_MODELS = [
  ['encoder', '84ed466ffcc5c1f8d08409bc34a23bb364ab2c15e402cb12d4335a42be0e0951'],
  ['decoder', 'a62f8fa5ea080447c0689418d69e58f1e83e0b7adf9c142e2bd9bcc8045c0b11'],
] as const;

function modelRequest(url: string) {
  return fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(180_000) });
}

function ensureSegmentationModels(rootDir: string) {
  const directory = join(rootDir, 'User', 'Models', 'Detectors', 'efficient-sam-ti');
  return detectorInstallation(segmentationInstalls, directory, async () => {
    await fs.mkdir(directory, { recursive: true });
    const paths: string[] = [];
    for (const [part, hash] of SEGMENTATION_MODELS) {
      const path = join(directory, part + '.onnx');
      const url = `https://huggingface.co/yunyangx/EfficientSAM/resolve/${SEGMENTATION_REVISION}/efficientsam_ti_${part}.onnx`;
      await ensureDetectorPart(path, hash, true, () => modelRequest(url));
      paths.push(path);
    }
    await fs.writeFile(join(directory, 'MODEL_SOURCE.txt'), [
      'EfficientSAM-Ti / official split ONNX models',
      'License: Apache-2.0',
      'https://github.com/yformer/EfficientSAM',
      `https://huggingface.co/yunyangx/EfficientSAM/tree/${SEGMENTATION_REVISION}`,
      ...SEGMENTATION_MODELS.map(([part, hash]) => `${part}.onnx SHA-256: ${hash}`), '',
    ].join('\n'));
    return paths;
  });
}

function ensureDetectorModel(rootDir: string) {
  const modelDirectory = join(rootDir, 'User', 'Models', 'Detectors', 'anime-censor-v1');
  const modelPath = join(modelDirectory, 'model.onnx');
  return detectorInstallation(detectorInstalls, modelPath, async () => {
    await fs.mkdir(modelDirectory, { recursive: true });
    if (await ensureDetectorPart(modelPath, MODEL_SHA256, false, () => modelRequest(MODEL_URL))) {
      await fs.writeFile(join(modelDirectory, 'MODEL_SOURCE.txt'), [
        'DeepGHS anime_censor_detection / censor_detect_v1.0_n',
        `Source: ${MODEL_URL}`,
        'License: MIT',
        `SHA-256: ${MODEL_SHA256}`,
        '',
      ].join('\n'));
    }
    return modelPath;
  });
}

export async function detectUmbraUiCensorRegions(options: {
  rootDir: string;
  sourceDir?: string;
  sourcePath: string;
  targets: UmbraUiCensorTarget[];
  threshold?: number;
  reviewThreshold?: number;
  padding?: number;
  onWarnings?: (warnings: string[]) => void;
}): Promise<UmbraUiCensorDetection[]> {
  // Snapshot paths, callbacks and targets before any asynchronous work.
  const { rootDir, sourceDir, sourcePath, onWarnings } = options;
  const request = { targets: [...options.targets], threshold: options.threshold,
    padding: options.padding, reviewThreshold: options.reviewThreshold };
  const plan = await detectorPlan(request);
  const path = resolve(rootDir, sourcePath);
  const revision = mediaFileRevision(await fs.stat(path));
  const modelPath = await ensureDetectorModel(rootDir);
  const command = await detectorCommand(rootDir, sourceDir || rootDir, modelPath, sourcePath, plan);
  const [encoder, decoder] = await ensureSegmentationModels(rootDir);
  const budget = mediaBudget('detector');
  const result = await detectorTask(path, revision, async () => {
    const child = spawn(command.python, command.args(encoder, decoder), {
      cwd: rootDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const raw = parseDetectorReply(await collectMediaOutput('detector', child, budget));
    return detectorResults(request, raw);
  });
  onWarnings?.call(options, result.warnings);
  return result.detections;
}
