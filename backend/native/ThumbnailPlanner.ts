import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { mediaFileRevision } from '../mediaFileRevision';
import { runBlood } from './BloodSession';

export type ThumbnailSize = 'small' | 'medium' | 'large';
export type ThumbnailFormat = 'webp' | 'jpeg';
export type ThumbnailOptions = { size: ThumbnailSize; format?: ThumbnailFormat; quality?: number; sidecar?: any };
export type ThumbnailVariant = 'thumbnail' | 'frame' | 'preview' | 'grid' | 'viewer';
export type PreviewOptions = Partial<ThumbnailOptions> & { duration?: number; fps?: number; maxLongSide?: number };

export type PreviewEdits = {
  effects: boolean; modulate: boolean; exponent: number; saturation: number;
  linear: boolean; slope: number; intercept: number;
  recombine: boolean; red: number; green: number; blue: number;
  sigma: number;
};
type NativeRecipe = {
  cacheKey: string;
  renderer: 'sharp' | 'bun' | 'frame' | 'preview' | 'edited';
  width: number;
  format: ThumbnailFormat;
  quality: number;
  sharpTasks: ('rotate' | 'modulate' | 'linear' | 'recombine' | 'sharpen' | 'resize' | 'png' | 'effects' | ThumbnailFormat)[];
  edits: PreviewEdits | null;
  webp: { quality: number; effort: number; alphaQuality: number; nearLossless: boolean; lossless: boolean } | null;
  jpeg: { quality: number; mozjpeg: boolean; chromaSubsampling: '4:2:0' | '4:4:4' } | null;
  clip: { args: string[]; timeoutMs: number; maxBytes: number } | null;
};

export type PreviewRecipe = NativeRecipe & { layers: ReturnType<typeof layerControls> };

// Preserve JavaScript's number coercions and JSON property order. Send just
// the scalar edit controls and digest, never the full sidecar or pixel data.
function finite(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

type Effect = {
  kind: 'pixelate' | 'vignette' | 'film_grain'; blend: 'over' | 'multiply' | 'screen';
  width: number; height: number; inner: number; outer: number;
  svg: string; midOpacity: number; edgeOpacity: number; alpha: number; spread: number;
};

// Only an edited cache miss needs the geometry of the resized PNG. Retain
// JS scalar coercions for saved sidecars, including explicit null as zero.
export function layerControls(layers: any[]) {
  return Array.from(layers, layer => {
    if (layer?.enabled === false) return { enabled: false };
    const p = layer?.params;
    return {
      enabled: true, kind: String(layer?.kind || ''), blend: typeof layer?.blendMode === 'string' ? layer.blendMode : '',
      opacity: finite(layer?.opacity), size: finite(p?.size), amount: finite(p?.amount),
      intensity: finite(p?.intensity), strength: finite(p?.strength), softness: finite(p?.softness),
    };
  });
}

export function planThumbnailEffects(width: number, height: number, controls: PreviewRecipe['layers']) {
  return runBlood<{ active: boolean; steps: Effect[] }>('thumbnail-policy', {
    action: 'effects', width, height, layers: controls,
  }, { lane: 'effects' });
}

function sidecarControls(value: any) {
  if (!value || typeof value !== 'object') return;
  let sidecarHash = 'plain';
  try {
    sidecarHash = createHash('md5').update(JSON.stringify(value)).digest('hex').slice(0, 10);
  } catch { /* A non-serializable sidecar has always used the plain key. */ }
  const effects = value.effects;
  // Capture scalar controls in the same turn as the digest. A caller can
  // mutate the original sidecar during a stat, disk miss or codec wait.
  const layers = layerControls(effects?.enabled && Array.isArray(effects.layers) ? effects.layers : []);
  return {
    layers,
    sidecarHash,
    adjustments: {
      exposure: finite(value.exposure), contrast: finite(value.contrast), saturation: finite(value.saturation),
      vibrance: finite(value.vibrance), temperature: finite(value.temperature), tint: finite(value.tint),
      sharpen: finite(value.sharpen),
      effectsEnabled: !!effects?.enabled, layers: layers.map(layer => layer.enabled),
    },
  };
}

type PendingPlan = {
  input: object;
  resolve: (plan: NativeRecipe | null) => void;
  reject: (error: unknown) => void;
};
let waiting: PendingPlan[] = [];

async function flush() {
  const batch = waiting;
  waiting = [];
  try {
    const plans = await runBlood<(NativeRecipe | null)[]>('thumbnail-plan', batch.map(item => item.input));
    if (!Array.isArray(plans) || plans.length !== batch.length) throw new Error('Invalid thumbnail plan response');
    for (let i = 0; i < batch.length; i++) batch[i].resolve(plans[i]);
  } catch (error) {
    for (const item of batch) item.reject(error);
  }
}

// Collect one event-loop turn of ready requests. A slow network stat never
// holds up another drive or the lane responsible for disk cache eviction.
export async function planThumbnail(path: string, variant: ThumbnailVariant, options: PreviewOptions, observed?: string) {
  // Keep a malformed caller from failing a batch of unrelated requests.
  if (typeof path !== 'string' || (options.size !== undefined && typeof options.size !== 'string')
    || (options.format !== undefined && typeof options.format !== 'string')) return null;
  const controls = variant === 'thumbnail' ? sidecarControls(options.sidecar) : undefined;
  const input = {
    path, variant, size: options.size, format: options.format, quality: finite(options.quality),
    maxLongSide: finite(options.maxLongSide), duration: options.duration?.toString(), fps: options.fps?.toString(),
    sidecarHash: controls?.sidecarHash, adjustments: controls?.adjustments,
  };
  // An authorized HTTP request already owns the exact stat used by
  // its validator. The cache and codec still recheck it before serving.
  let revision = observed;
  if (!revision) {
    const source = await stat(path).catch(() => null);
    if (!source?.isFile()) return null;
    revision = mediaFileRevision(source);
  }
  const recipe = await new Promise<NativeRecipe | null>((resolve, reject) => {
    const batch = waiting;
    batch.push({ input: { ...input, revision }, resolve, reject });
    if (batch.length === 1) setImmediate(() => { if (waiting === batch) void flush(); });
    if (batch.length >= 64) void flush();
  });
  if (!recipe) return null;
  // Cache locations are always built by the owner under its configured root.
  if (!/^[a-f0-9]{12}_[a-f0-9]{12}_[a-z0-9-]+\.(webp|jpeg|webm)$/.test(recipe.cacheKey)) {
    throw new Error('Invalid thumbnail cache key');
  }
  return { ...recipe, revision, layers: controls?.layers ?? [] };
}
