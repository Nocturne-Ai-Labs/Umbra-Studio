import { generationRules } from './GenerationRules';

const operations = [
  undefined, 'inpaintModels',
  'studioList', 'studioGet', 'studioSave', 'studioDelete', 'studioRevisions', 'studioRestore', 'studioUnsupported',
  'canvasList', 'canvasGet', 'canvasSave', 'canvasDelete', 'canvasAsset', 'canvasThumbnail', 'canvasFork',
  'canvasRestoreList', 'canvasRestoreCreate', 'canvasRestoreDelete', 'canvasRestore', 'canvasUnsupported',
  'inpaintList', 'inpaintGet', 'inpaintSave', 'inpaintDelete', 'inpaintAsset',
  'inpaintSnapshots', 'inpaintSnapshotCreate', 'inpaintSnapshotDelete', 'inpaintSnapshotRestore', 'inpaintUnsupported',
] as const;
const verbs = ['', 'GET', 'POST', 'PUT', 'DELETE'];
const header = 56, capacity = 512;
let pointer: number | undefined;
let page: Uint32Array | undefined;

// The shared scratch page is consumed in one synchronous turn. Pass only
// raw UTF-16 path units and the method. Body and file access stay in the
// existing handlers, as do project permissions and revision checks.
export function resolveProjectRoute(path: string, method: string, url: URL) {
  if (!path.startsWith('/api/umbra-ui/')) return;
  const verb = verbs.indexOf(method);
  const api = generationRules();
  pointer ??= api.blood_alloc((header + capacity) * 4, 16);
  if (!page || page.buffer !== api.memory.buffer) page = new Uint32Array(api.memory.buffer, pointer, header + capacity);
  let code = 0;
  for (let offset = 0; offset < path.length; offset += capacity) {
    const length = Math.min(capacity, path.length - offset);
    for (let i = 0; i < length; i++) page[header + i] = path.charCodeAt(offset + i);
    code = api.projectRoute(pointer, header + length, offset, path.length, verb);
    if (code !== 255) break;
  }
  // A matched operation consumes its literal keywords and argument
  // ranges. Check the whole suffix for rejected forms, preserving URIError
  // even when the malformed component wouldn't have been a handler argument.
  const checkSuffix = !!(code & 1024);
  if (checkSuffix) decodeURIComponent(path.slice(page[1]));
  const action = operations[code & 255];
  if (!action) return;
  const whole = !!(code & 256);
  const ranges = !checkSuffix && !whole;
  return {
    action,
    projectId: whole ? decodeURIComponent(path.slice(page[1])).trim()
      : ranges && page[4] ? decodeURIComponent(path.slice(page[4], page[5])) : '',
    resource: ranges && page[6] ? decodeURIComponent(path.slice(page[6], page[7])) : '',
    thumbnail: !!(code & 512) && url.searchParams.get('thumb') === '1',
  };
}

export type ProjectRequest = NonNullable<ReturnType<typeof resolveProjectRoute>>;

export function projectReply(action: ProjectRequest['action'], value: unknown, failure?: {
  conflict: boolean; missing: boolean; stale: boolean; coreStatus: number;
}) {
  const api = generationRules();
  pointer ??= api.blood_alloc((header + capacity) * 4, 16);
  const facts = failure ? 1 | (+failure.conflict << 2) | (+failure.missing << 3) | (+failure.stale << 4) : value ? 0 : 2;
  const n = api.projectReply(pointer, capacity, operations.indexOf(action), facts, failure?.coreStatus ?? 0);
  const result = new Uint32Array(api.memory.buffer, pointer, n + 1);
  const status = result[0] & 65535;
  const text = String.fromCharCode(...result.subarray(1));
  if (status === 200) return { status, body: text ? { success: true, [text]: value } : { success: true } };
  const detail = failure && ((value as Error)?.message || ((result[0] & 65536) && value));
  return { status, body: { success: false, error: String(detail || text) } };
}

const featureNodes = [
  'INPAINT_LoadInpaintModel', 'INPAINT_InpaintWithModel', 'INPAINT_MaskedFill', 'INPAINT_ExpandMask',
  'INPAINT_ColorMatch', 'DifferentialDiffusion', 'UmbraSoftInpaintComposite', 'EmptyImage',
  'UmbraTileInfill', 'UmbraSeamlessTiling', 'InvertMask', 'JoinImageWithAlpha',
  'Image Rembg (Remove Background)', 'SplitImageWithAlpha', 'MaskComposite',
];

// Preserve Object.keys semantics without allocating every catalog key
// or reading any node value. Take the snapshot before awaiting the model list.
export function projectInpaintFeatures(catalog: unknown) {
  let mask = 0;
  if (catalog) {
    for (let i = 0; i < featureNodes.length; ++i) {
      if (Object.prototype.propertyIsEnumerable.call(catalog, featureNodes[i])) mask |= 1 << i;
    }
  }
  const flags = generationRules().projectFeatures(mask);
  return {
    modelInfill: !!(flags & 1),
    maskedFill: !!(flags & 2),
    maskExpand: !!(flags & 4),
    colorMatch: !!(flags & 8),
    differentialDiffusion: !!(flags & 16),
    softInpaintComposite: !!(flags & 32),
    colorPrefill: !!(flags & 64),
    tilePrefill: !!(flags & 128),
    seamless: !!(flags & 256),
    maskedOutput: !!(flags & 512),
    backgroundRemoval: !!(flags & 1024),
    semanticCutout: !!(flags & 2048),
  };
}
