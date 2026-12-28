import type { ComfyNodeCatalogCache } from './ComfyNodeCatalogCache';
import { catalogLookup } from './native/CivitaiCatalog';
import { catalogTags } from './UmbraUiLoraMetadata';
import { addCatalogChoices, catalogItems, catalogName, metadataCandidates, type CatalogKind } from './native/StudioCatalog';
import { generationRules } from './native/GenerationRules';

type Data = Record<string, unknown>;
type Owner = ReturnType<ComfyNodeCatalogCache['capture']>;
type Host = {
  nodes: ComfyNodeCatalogCache;
  fetch: (url: string | URL, options: RequestInit) => Promise<Response>;
  snapshot: (hash: string) => Promise<Data | null>;
  now?: () => number;
};
const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Data : {};
const providers = ['/easyuse/metadata/', '/pysssss/metadata/', '/umbra/metadata/'];
const kindOf = (url: URL): CatalogKind => url.searchParams.get('kind')?.trim() === 'lora' ? 'lora' : 'checkpoint';
const message = (error: unknown) => String((error as Error)?.message || error);
function images(value: unknown) {
  const items = [];
  if (Array.isArray(value)) for (const raw of value) {
    const row = record(raw);
    if (!String(row.url || '').trim()) continue;
    items.push({ url: String(row.url), type: String(row.type || 'image'), nsfw: row.nsfw });
    if (!generationRules().studioCatalogProbe(3, 0, items.length, 1)) break;
  }
  return items;
}

function summary(version: Data, model: Data) {
  return {
    id: version.id, modelId: version.modelId ?? model.id, name: version.name,
    trainedWords: version.trainedWords, images: images(version.images), stats: version.stats,
    model: { id: model.id ?? version.modelId, name: model.name, type: model.type, stats: model.stats, images: images(model.images) },
  };
}

export function createStudioCatalog(host: Host) {
  const now = host.now ?? Date.now;
  const entries = new Map<string, { value: Data; at: number; ttl: number }>();
  const pending = new Map<string, Promise<Data>>();
  let active: Owner | undefined;
  function capture() {
    const owner = host.nodes.capture();
    if (active !== owner) {
      active = owner;
      entries.clear();
      pending.clear();
    }
    return owner;
  }
  function verify(owner: Owner) {
    if (capture() !== owner) throw new Error('ComfyUI catalog source changed.');
  }
  async function optional(owner: Owner, url: string | URL, fresh = false): Promise<unknown> {
    verify(owner);
    const signal = AbortSignal.any([owner.lifetime.signal, AbortSignal.timeout(10_000)]);
    try {
      const response = await host.fetch(url, { signal, ...(fresh ? { cache: 'no-store' as const } : {}) });
      if (!response.ok || signal.aborted || capture() !== owner) {
        await response.body?.cancel();
        return null;
      }
      const result = await response.json();
      return signal.aborted ? null : result;
    } catch { return null; }
    finally { verify(owner); }
  }

  async function list(url: URL) {
    const kind = kindOf(url);
    try {
      const owner = capture();
      const info = await host.nodes.refresh(owner);
      const items = catalogItems(kind, info);
      if (kind === 'lora') {
        const extra = await optional(owner, owner.baseUrl + '/pysssss/loras', true);
        if (Array.isArray(extra)) addCatalogChoices(items, extra, true);
      }
      verify(owner);
      return Response.json({ success: true, kind, items: [...items].sort((a, b) => a.localeCompare(b)) });
    } catch (error) {
      return Response.json({ success: false, kind, items: [], error: message(error) }, { status: 503 });
    }
  }

  async function local(owner: Owner, kind: CatalogKind, name: string): Promise<Data> {
    const candidates = [...metadataCandidates(kind, name)];
    const { studioCatalogProbe } = generationRules();
    for (let cursor = 0; ; ++cursor) {
      const action = studioCatalogProbe(0, cursor, candidates.length, 0);
      if (!action) return {};
      const endpoint = providers[(action >> 4) - 1];
      const payload = await optional(owner, owner.baseUrl + endpoint + encodeURIComponent(candidates[action & 15]));
      if (payload && typeof payload === 'object') return payload as Data;
    }
  }

  async function remote(owner: Owner, kind: CatalogKind, name: string, metadata: Data) {
    const hash = String(metadata['pysssss.sha256'] ?? metadata['easyuse.sha256'] ?? metadata.sha256
      ?? metadata.sshs_model_hash ?? metadata.ss_sd_model_hash ?? metadata['modelspec.hash_sha256'] ?? '').trim();
    const { studioCatalogProbe } = generationRules();
    if (studioCatalogProbe(1, 0, 0, +!!hash) === 1) {
      verify(owner);
      const snapshot = await host.snapshot(hash).catch(() => null);
      verify(owner);
      if (!studioCatalogProbe(2, 0, 0, +!!snapshot)) return summary(record(snapshot!.version), record(snapshot!.model));
    }
    const { search } = await catalogLookup(kind, name);
    verify(owner);
    if (!search) return null;
    const payload = record(await optional(owner, 'https://civitai.com/api/v1/models?' + search));
    const model = record(Array.isArray(payload.items) ? payload.items[0] : null);
    const version = record(Array.isArray(model.modelVersions) ? model.modelVersions[0] : null);
    return Object.keys(version).length ? summary(version, model) : null;
  }

  async function load(owner: Owner, key: string, kind: CatalogKind, name: string) {
    const metadata = await local(owner, kind, name);
    verify(owner);
    const civitai = await remote(owner, kind, name, metadata);
    verify(owner);
    const tags = await catalogTags(civitai, metadata, () => verify(owner));
    verify(owner);
    const value = {
      ...(kind === 'lora' ? { loraName: name } : { modelName: name }),
      metadata, civitai, ...tags,
      descriptionHtml: '', descriptionText: '',
    };
    const ttl = generationRules().studioCatalogCache(2, civitai ? 9 : 1, 0, 0);
    entries.set(key, { value, at: now(), ttl });
    while (entries.size > 1024) entries.delete(entries.keys().next().value!);
    return value;
  }

  async function info(url: URL) {
    const kind = kindOf(url), name = catalogName(url.searchParams.get('name'));
    if (!name || name.split('/').some(s => s === '.' || s === '..')) {
      return Response.json({ success: false, error: name ? 'Invalid model path.' : 'A model name is required.' }, { status: 400 });
    }
    const key = kind + ':' + name;
    try {
      const owner = capture(), cached = entries.get(key);
      let task = pending.get(key);
      const decision = generationRules().studioCatalogCache(0, 1 | (+!!task << 1) | (+!!cached << 2),
        cached ? now() - cached.at : 0, cached?.ttl ?? 0);
      if (decision === 3) return Response.json({ success: true, info: cached!.value });
      if (decision === 1) {
        if (generationRules().studioCatalogCache(4, 1, pending.size, 0) !== 1) {
          return Response.json({ success: false, error: 'Model catalog is busy. Please retry.' },
            { status: 503, headers: { 'Retry-After': '1' } });
        }
        entries.delete(key);
        task = load(owner, key, kind, name).finally(() => { if (pending.get(key) === task) pending.delete(key); });
        pending.set(key, task);
      }
      const result = await task!;
      verify(owner);
      return Response.json({ success: true, info: result });
    } catch (error) {
      return Response.json({ success: false, error: message(error) }, { status: 500 });
    }
  }
  return { list, info };
}
