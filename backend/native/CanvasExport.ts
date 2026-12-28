import { preferences, generationRules } from './GenerationRules';

// Use a bounded reusable page. Each operation finishes synchronously and
// copies out its result. No WASM views survive suspension or memory growth.
const pageBytes = 16_384;
let pointer: number | undefined;
let fields: Float64Array;
let units: Uint16Array;
let bytes: Buffer;
function page(api: ReturnType<typeof generationRules>) {
  pointer ||= api.blood_alloc(pageBytes, 16);
  if (!pointer) throw new Error('Unable to allocate Canvas controls.');
  if (!fields || fields.buffer !== api.memory.buffer) {
    fields = new Float64Array(api.memory.buffer, pointer, pageBytes / 8);
    units = new Uint16Array(api.memory.buffer, pointer, pageBytes / 2);
    bytes = Buffer.from(api.memory.buffer, pointer, pageBytes);
  }
  return pointer;
}

export function storedId(value: unknown, workspace = false): string {
  if (typeof value !== 'string' || value.length > 120) return '';
  const api = generationRules();
  const address = page(api);
  bytes.write(value, 0, 'utf16le');
  return api.canvasStoredId(address, value.length, +workspace) ? value : '';
}

const saveErrors = [
  '', 'A rendered canvas PNG is required.', 'The rendered canvas exceeds the 256 MB save limit.',
  'The rendered canvas is not a valid PNG.', 'Canvas metadata exceeds the 256 KB limit.',
  'Canvas metadata must be a JSON object.',
];
function failure(code: number) {
  return { error: saveErrors[code], status: code === 2 ? 413 : 400 };
}

export async function readCanvasExport(form: Pick<FormData, 'get'>) {
  const api = generationRules();
  const image = form.get('image') as File | null;
  const size = typeof image?.arrayBuffer === 'function' ? Number(image.size) : 0;
  const declared = api.canvasExportGate(0, size, 0, 0);
  if (declared) return failure(declared);
  const png = Buffer.from(await image!.arrayBuffer());
  const signature = api.canvasExportGate(1, png.length,
    png.length >= 8 ? png.readUInt32BE(0) : 0, png.length >= 8 ? png.readUInt32BE(4) : 0);
  if (signature) return failure(signature);
  const text = String(form.get('metadata') || '').trim();
  const budget = api.canvasExportGate(2, Buffer.byteLength(text, 'utf8'), 0, 0);
  if (budget) return failure(budget);
  const parsed = text ? JSON.parse(text) : {};
  const shape = api.canvasExportGate(3, +(parsed !== null && typeof parsed === 'object'), +Array.isArray(parsed), 0);
  if (shape) return failure(shape);
  return { png, metadata: parsed as Record<string, unknown> };
}

export function canvasExportOutput(value: unknown, documentName: string, task: unknown) {
  const raw = String(value || documentName || 'Umbra Canvas');
  const api = generationRules();
  const address = page(api);
  for (let i = 0; i < 4; i++) units[i] = raw.charCodeAt(raw.length - 4 + i);
  if (typeof task === 'string' && task.length === 10) {
    for (let i = 0; i < 10; i++) units[4 + i] = task.charCodeAt(i);
  } else units[4] = 0;
  const end = api.canvasExportName(address, units.length, 1, raw.length);
  const capacity = units.length - 124;
  let length = 0;
  // Stop after the first 120 units for already-safe long filenames.
  for (let start = 0; start < end && length < 120;) {
    const count = Math.min(start ? capacity : 120, end - start);
    for (let i = 0; i < count; i++) units[124 + i] = raw.charCodeAt(start + i);
    length = api.canvasExportName(address, units.length, 0, count);
    start += count;
  }
  return {
    outputTask: units[3] ? 'inpainting' as const : 'canvas' as const,
    requestedName: length ? bytes.toString('utf16le', 8, 8 + length * 2) : 'Umbra_Canvas',
  };
}

function optionalNumber(value: unknown) {
  return value == null || value === '' ? NaN : Number(value);
}

// Strings retain JS trim and UTF-16 slice semantics. Only selected rows
// materialize IDs, normalize path separators and allocate output objects.
type ExportLora = { id: string; name: string; enabled: boolean; strengthModel: number; strengthClip: number };
function exportLoras(value: unknown, api: ReturnType<typeof generationRules>, address: number): ExportLora[] {
  const result: ExportLora[] = [];
  if (!Array.isArray(value) || !value.length) return result;
  const names: string[] = [];
  const ids: string[] = [];
  // The first 32 doubles are reserved for the scalar plan.
  for (let start = 0; start < value.length; start += 256) {
    const count = Math.min(256, value.length - start);
    for (let i = 0; i < count; i++) {
      const row = value[start + i], at = 32 + 3 * i;
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        fields[at] = 0;
        continue;
      }
      // Coerce even discarded rows, as malformed JSON values can throw.
      fields[at + 1] = optionalNumber(row.strengthModel);
      ids[i] = row.id ? String(row.id) : '';
      names[i] = String(row.name || '').trim();
      fields[at] = names[i].length;
      fields[at + 2] = optionalNumber(row.strengthClip);
    }
    const accepted = api.canvasExportLoras(address + 32 * 8, count * 3, result.length);
    for (let i = 0; i < accepted; i++) {
      const at = 32 + 3 * i, index = fields[at], row = value[start + index];
      result.push({
        id: row.id ? ids[index].trim().slice(0, 160) : `canvas-lora-${start + index + 1}`,
        name: names[index].slice(0, 1000).replace(/\\/g, '/'),
        enabled: row.enabled !== false,
        strengthModel: fields[at + 1],
        strengthClip: fields[at + 2],
      });
    }
  }
  return result;
}

// Keep opaque strings and exact JS number formatting on the host. All
// numeric limits and categorical choices come from the shared rules module.
export function canvasExportMetadata(metadata: Record<string, unknown>, resources: Record<string, string>, now: number) {
  const prompt = String(metadata.prompt || '').trim().slice(0, 64_000);
  const negativePrompt = String(metadata.negativePrompt || '').trim().slice(0, 64_000);
  const checkpointName = String(metadata.checkpointName || '').trim().slice(0, 1000);
  const api = generationRules();
  const { operationMode, fillMode, processingScaleMode, coherenceMode } = preferences.canvasModes(metadata);
  const seedMode = preferences.seedMode(metadata.seedMode);
  const seedIncrement = preferences.seedIncrement(metadata.seedIncrement);
  const address = page(api);
  fields[0] = Number(metadata.width) || 0;
  fields[1] = Number(metadata.height) || 0;
  fields[2] = Number(metadata.processingWidth) || 0;
  fields[3] = Number(metadata.processingHeight) || 0;
  fields[4] = Number(metadata.maskGrow) || 0;
  fields[5] = Number(metadata.maskFeather) || 0;
  fields[6] = Number(metadata.seed) || 0;
  fields[7] = Number(metadata.steps) || 0;
  fields[8] = Number(metadata.cfg) || 0;
  fields[9] = Number(metadata.clipSkip) || 0;
  fields[10] = Number(metadata.samples) || 0;
  fields[11] = optionalNumber(metadata.denoise);
  fields[12] = Number(metadata.contextPadding) || 0;
  fields[13] = Number(metadata.coherenceEdgeSize) || 0;
  fields[14] = optionalNumber(metadata.coherenceMinimumDenoise);
  fields[15] = Number(metadata.infillTileSize) || 0;
  fields[16] = optionalNumber(metadata.colorMatch);
  fields[17] = optionalNumber(metadata.differentialStrength);
  fields[18] = Number(metadata.controlLayerCount) || 0;
  fields[19] = Number(metadata.referenceLayerCount) || 0;
  const color = String(metadata.infillColor || '');
  if (color.length === 7) {
    for (let i = 0; i < 7; i++) fields[21 + i] = color.charCodeAt(i);
  } else fields[21] = 0;
  api.canvasExportPlan(address, 28);
  const width = fields[0], height = fields[1];
  const processingWidth = fields[2], processingHeight = fields[3];
  const maskGrow = fields[4], maskFeather = fields[5];
  const loras = exportLoras(metadata.loras, api, address);
  const inpaintMetadata = {
    version: 4,
    source: 'umbra_ui_canvas',
    canvasProjectId: String(metadata.canvasProjectId || '').trim().slice(0, 160),
    originalSourcePath: String(metadata.originalSourcePath || '').trim().slice(0, 2000).replace(/\\/g, '/'),
    documentName: String(metadata.documentName || '').trim().slice(0, 240),
    operationMode,
    regionOnly: metadata.regionOnly === true,
    prompt,
    negativePrompt,
    checkpointName,
    modelFamily: String(metadata.modelFamily || '').trim().slice(0, 160),
    modelSource: String(metadata.modelSource || '').trim().slice(0, 80),
    workflowResources: resources,
    loras,
    seed: fields[6],
    seedMode,
    seedIncrement,
    steps: fields[7],
    cfg: fields[8],
    clipSkip: fields[9],
    samplerName: String(metadata.samplerName || '').trim().slice(0, 160),
    scheduler: String(metadata.scheduler || '').trim().slice(0, 160),
    samples: fields[10],
    denoise: fields[11],
    maskGrow,
    maskFeather,
    canvasMaskGrow: maskGrow,
    canvasMaskFeather: maskFeather,
    contextPadding: fields[12],
    processingScaleMode,
    processingWidth,
    processingHeight,
    processing: {
      mode: processingScaleMode,
      requestedWidth: processingWidth,
      requestedHeight: processingHeight,
      width,
      height,
    },
    coherenceMode,
    coherenceEdgeSize: fields[13],
    coherenceMinimumDenoise: fields[14],
    seamlessX: metadata.seamlessX === true,
    seamlessY: metadata.seamlessY === true,
    outputOnlyMaskedRegions: metadata.outputOnlyMaskedRegions === true,
    semanticCutout: metadata.semanticCutout === true,
    fillMode,
    infillColor: '#' + fields[20].toString(16).padStart(6, '0'),
    infillTileSize: fields[15],
    inpaintModelName: String(metadata.inpaintModelName || '').trim().slice(0, 500).replace(/\\/g, '/'),
    colorMatch: fields[16],
    differentialStrength: fields[17],
    controlLayerCount: fields[18],
    referenceLayerCount: fields[19],
    generationRegion: { x: 0, y: 0, width, height },
    savedAt: now,
  };
  const parameters = [
    prompt,
    negativePrompt ? `Negative prompt: ${negativePrompt}` : '',
    `Steps: ${inpaintMetadata.steps}, Sampler: ${inpaintMetadata.samplerName || 'unknown'}, Schedule type: ${inpaintMetadata.scheduler || 'unknown'}, CFG scale: ${inpaintMetadata.cfg}, Seed: ${inpaintMetadata.seed}, Size: ${width}x${height}${checkpointName ? `, Model: ${checkpointName}` : ''}`,
  ].filter(Boolean).join('\n');
  return { inpaintMetadata, parameters };
}
