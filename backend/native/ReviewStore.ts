import type { BigIntStats } from 'node:fs';
import type {
  CensorReviewItem as Item, CensorReviewProject as Project, CensorReviewProjectSummary as Summary,
} from '../../shared/umbra-ui/censorReview';
import { runBlood } from './BloodSession';
import { CoreError } from './CoreError';
import { CensorReviewError } from './ReviewProject';
import type { ReviewChange } from './ReviewFlow';

type Upload = Pick<Item, 'id' | 'name' | 'originalPath' | 'sourceFile' | 'sourceHash' | 'width' | 'height'
  | 'sourceBytes' | 'protectedMedia' | 'settings'>;
type Snapshot = { item: Item; settings: Item['settings']; token: string; floor: number };
type Operation = 'detect' | 'render' | 'export';
type Staged = ReadonlyMap<string, BigIntStats>;

function receipts(files: Staged) {
  return Array.from(files, ([name, stat]) => ({
    name, descriptor: [stat.dev, stat.ino, stat.size, stat.mtimeNs].join('/'),
  }));
}

// The token is bound to the actual file identity and contents. Never send
// it to the browser or accept a caller-supplied token from the route.
export class ReviewStore {
  private readonly tokens = new WeakMap<Item, string>();

  constructor(private readonly directory: string) {}

  private async run<T>(action: string, fields: object): Promise<T> {
    try {
      return await runBlood<T>('review-store', { directory: this.directory, action, ...fields },
        action === 'export' ? { lane: 'review-export', timeoutMs: 300_000 } : {});
    } catch (error) {
      if (error instanceof CoreError) throw new CensorReviewError(error.message, error.status);
      throw error;
    }
  }

  list() { return this.run<Summary[]>('list', {}); }
  create(id: string, name: string) { return this.run<Project>('create', { id, name }); }
  rename(id: string, name: string) { return this.run<Project>('rename', { id, name }); }
  project(id: string) { return this.run<Project>('project', { id }); }
  prepare(id: string) { return this.run<boolean>('prepare', { id }); }

  attach(id: string, upload: Upload, folder: BigIntStats, files: Staged) {
    return this.run<Project>('attach', {
      id, item: upload.id, upload, staged: receipts(files), device: String(folder.dev), inode: String(folder.ino),
    });
  }

  rollback(id: string, item: string, folder: BigIntStats, files: Staged) {
    return this.run<boolean>('rollback', {
      id, item, staged: receipts(files), device: String(folder.dev), inode: String(folder.ino),
    });
  }

  release(id: string, item: string, files: Staged) {
    return this.run<boolean>('release', { id, item, staged: receipts(files) });
  }

  async decide(id: string, item: string, revision: unknown, event: 'approve' | 'reject' | 'original') {
    const result = await this.run<Snapshot>('decide', {
      id, item, expected: typeof revision === 'number' ? revision : null, change: { event },
    });
    result.item.settings = result.settings;
    return result.item;
  }

  remove(id: string, item: string, revision: unknown) {
    return this.run<Project>('remove', { id, item, expected: typeof revision === 'number' ? revision : null });
  }

  async item(id: string, key: string, event?: Operation, revision?: unknown) {
    const { item, settings, token, floor } = await this.run<Snapshot>('item', {
      id, item: key, event, expected: typeof revision === 'number' ? revision : null,
    });
    this.tokens.set(item, token);
    item.settings = settings;
    return { item, floor };
  }

  asset(id: string, item: string, name: string) {
    return this.run<boolean>('asset', { id, item, name });
  }

  async edit(id: string, item: string, input: {
    revision?: unknown; settings?: unknown; rectangles?: unknown; strokes?: unknown; regionEnabled?: unknown;
  }, resolveOverlay: (path: string) => string | Promise<string>) {
    const expected = typeof input.revision === 'number' ? input.revision : null;
    const { token, settings } = await this.run<Pick<Snapshot, 'token' | 'settings'>>('item', {
      id, item, expected, event: 'edit', settings: input.settings,
    });
    if (settings.overlayPath) settings.overlayPath = await resolveOverlay(settings.overlayPath);
    const result = await this.run<Snapshot>('save', {
      id, item, expected, token, settings, change: { event: 'edited' }, regionEnabled: input.regionEnabled,
      geometry: { action: 'edits', rectangles: input.rectangles, strokes: input.strokes },
    });
    result.item.settings = result.settings;
    return result.item;
  }

  async exportFile(id: string, item: Item, output: string, name: string) {
    const updated = await this.run<Snapshot>('export', {
      id, item: item.id, expected: item.revision, token: this.tokens.get(item), output, name,
    });
    this.tokens.set(item, updated.token);
    return Object.assign(item, updated.item, { settings: updated.settings });
  }

  async save(id: string, item: Item, change: ReviewChange) {
    const fields = change.event === 'detected' ? { regions: item.regions, warnings: item.warnings } : {};
    const updated = await this.run<Snapshot>('save', {
      id, item: item.id, expected: item.revision, token: this.tokens.get(item), change, ...fields,
    });
    this.tokens.set(item, updated.token);
    return Object.assign(item, updated.item, { settings: updated.settings });
  }
}
