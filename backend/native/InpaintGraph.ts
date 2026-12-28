import { normalizeUmbraUiModelFamilyKey } from './PipelineCatalog';
import type { UmbraUiInpaintSettings } from '../UmbraUiInpaintService';
import { runBlood } from './BloodSession';
import { numeric } from './InpaintPreflight';
import type { InpaintProjection } from './InpaintSubmit';

type Graph = Record<string, any>;
type Entry = [string, any];
type Link = { id: string; slot: number };
type ClassicPlan = {
  retained: string[];
  bindings: { model: Link; clip: Link | null; vae: Link; positive: Link; negative: Link };
};
type EditPlan = {
  roles: { role: string; id: string }[];
  sourceField: string;
  maskField: string;
};
type FinishPlan = {
  writes: { id: string; field: string; value: number; useSeed: boolean }[];
  routes: { id: string; field: string; inserted: string; node: Graph }[];
  tiles: { id: string; kind: string; field: string; tileSize: number; overlap: number }[];
};

// Send field names and candidate edges in their original order. Opaque
// scalars, prompt text and model data never need a second serialization.
function topology(graph: Graph, classesOnly = false) {
  return Object.entries(graph).flatMap(([id, node]) => {
    if (!node || typeof node !== 'object') return [];
    const kind = String(node.class_type || '');
    if (classesOnly) return [{ id, kind }];
    const inputs = Object.entries(node.inputs || {}).map(([field, value]) => {
      if (Array.isArray(value) && value.length === 2 && (typeof value[0] === 'string' || typeof value[0] === 'number')) {
        return { field, link: { id: String(value[0]), slot: numeric(value[1]) } };
      }
      return { field };
    });
    return [{ id, kind, role: String(node._meta?.umbra_role || node._meta?.role || ''),
      slot: numeric(node._meta?.umbra_output_index), inputs }];
  });
}

function ref(link: Link): [string, number] {
  return [link.id, link.slot];
}

export async function bindClassicInpaint(source: Graph, run: InpaintProjection = runBlood) {
  const { bindings, retained } = await run<ClassicPlan>('inpaint-graph', {
    action: 'classic', nodes: topology(source),
  });
  return {
    graph: Object.fromEntries(retained.map(id => [id, structuredClone(source[id])])),
    bindings: {
      model: ref(bindings.model), clip: bindings.clip ? ref(bindings.clip) : null,
      vae: ref(bindings.vae), positive: ref(bindings.positive), negative: ref(bindings.negative),
    },
  };
}

export async function bindInpaintEdit(source: Graph, image: string, mask: string, layout: boolean,
  run: InpaintProjection = runBlood) {
  const plan = await run<EditPlan>('inpaint-graph', { action: 'edit', nodes: topology(source), layout });
  const graph = structuredClone(source);
  const roles = new Map(plan.roles.map(({ role, id }) => [role, [id, graph[id]] as Entry]));
  const sourceEntry = roles.get('inpaint_source')!;
  const maskEntry = roles.get('inpaint_mask')!;
  sourceEntry[1].inputs[plan.sourceField] = image;
  maskEntry[1].inputs[plan.maskField] = mask;
  return { graph, findRole: (role: string) => roles.get(role), sourceEntry, maskEntry };
}

// Reference adapters can replace connections or remove whole nodes. Plan the
// final composites from the resulting topology, keeping seed assignment local.
export async function finishInpaintGraph(
  graph: Graph, settings: UmbraUiInpaintSettings, seed: number, originalKeys?: string[],
  run: InpaintProjection = runBlood,
) {
  const edit = settings.inpaintAdapter === 'native_edit';
  const tiled = Boolean(settings.tiledVae?.enabled);
  if (!edit && !tiled) return;
  // Key coercion must match JavaScript even for hexadecimal and
  // exponent spellings. The topology omits non-objects, but their IDs
  // still occupy slots if allocation wraps at MAX_SAFE_INTEGER.
  const keys = edit && !settings.outputOnlyMaskedRegions ? Object.keys(graph) : [];
  const { writes, routes, tiles } = await run<FinishPlan>('inpaint-graph', {
    numbers: (originalKeys ?? keys).map(Number).filter(Number.isFinite),
    other: keys.filter(id => !graph[id] || typeof graph[id] !== 'object'),
    action: 'finish', nodes: topology(graph, !edit), edit, tiled,
    maskedOnly: Boolean(settings.outputOnlyMaskedRegions),
    soft: Boolean(settings.softInpaintEnabled) && normalizeUmbraUiModelFamilyKey(settings.modelFamily) === 'mossimage',
    tileSize: numeric(settings.tiledVae?.tileSize), overlap: numeric(settings.tiledVae?.overlap),
    grow: numeric(settings.maskGrow), feather: numeric(settings.maskFeather), denoise: numeric(settings.denoise),
    preservation: numeric(settings.softInpaintPreservation), contrast: numeric(settings.softInpaintTransitionContrast),
    influence: numeric(settings.softInpaintMaskInfluence),
  });
  for (const { id, field, value, useSeed } of writes) graph[id].inputs[field] = useSeed ? seed : value;
  for (const { id, field, inserted, node } of routes) {
    if (Object.hasOwn(graph, inserted)) throw new Error('Inpaint node ID already in use.');
    graph[inserted] = node;
    graph[id].inputs[field] = [inserted, 0];
  }
  applyTiles(graph, tiles, false);
}

export async function tileImageWorkflow(graph: Graph, options?: { enabled?: boolean; tileSize?: number; overlap?: number }) {
  if (!options?.enabled) return;
  const { tiles } = await runBlood<FinishPlan>('inpaint-graph', {
    action: 'finish', nodes: topology(graph, true), tiled: true,
    tileSize: Math.floor(numeric(options.tileSize) ?? 512), overlap: Math.floor(numeric(options.overlap) ?? 64),
  });
  applyTiles(graph, tiles, true);
}

export function applyTiles(graph: Graph, tiles: FinishPlan['tiles'], temporal: boolean) {
  for (const { id, kind, field, tileSize, overlap } of tiles) {
    const node = graph[id];
    node.class_type = kind;
    node.inputs = { [field]: node.inputs?.[field], vae: node.inputs?.vae, tile_size: tileSize, overlap };
    if (temporal) Object.assign(node.inputs, { temporal_size: 64, temporal_overlap: 8 });
  }
}
