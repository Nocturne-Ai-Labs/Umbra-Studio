import { resolve } from 'node:path';
import { runBlood } from './native/BloodSession';

export interface UmbraImageOutputReceipt {requestId:string; outputs:string[]; updatedAt:number}
export interface SavedImagePointer {
  requestId: string;
  promptIndex: number;
  promptId: string;
  ppuid: string;
  path: string;
  revision: string;
  privacyClass: 'normal' | 'nsfw';
  savedAt: number;
}

export class UmbraImageOutputReceipts {
  private readonly directory: string;
  private latest: SavedImagePointer | null = null;
  get latestPreview() { return this.latest; }

  constructor(directory: string, private readonly now = Date.now) {
    this.directory = resolve(directory);
  }

  // Queue snapshots are synchronous. Cache only the native store's committed pointer.
  async ready(): Promise<void> {
    this.latest = await runBlood<SavedImagePointer | null>('receipts', {
      directory: this.directory, action: 'preview', now: this.now(),
    }, { lane: 'image-outputs' });
  }

  async record(requestId: string, outputs: string[], preview?: SavedImagePointer): Promise<void> {
    this.latest = await runBlood<SavedImagePointer | null>('receipts', {
      directory: this.directory, action: 'record', now: this.now(),
      requestId: typeof requestId === 'string' ? requestId : '',
      outputs: outputs.filter(path => typeof path === 'string'), preview,
    }, { lane: 'image-outputs' });
  }

  async get(
    requestId: unknown,
    authorize: (path: string) => Promise<string | null>,
    after = 0,
  ): Promise<UmbraImageOutputReceipt | null> {
    if (typeof requestId !== 'string') return null;
    const receipt = await runBlood<UmbraImageOutputReceipt | null>('receipts', {
      action: 'outputs', directory: this.directory, now: this.now(), requestId,
      after: Number.isFinite(after) ? after : after === Infinity ? Number.MAX_SAFE_INTEGER : 0,
    }, { lane: 'image-outputs' });
    if (!receipt) return null;
    const outputs = (await Promise.all(receipt.outputs.map(authorize))).filter((path): path is string => !!path);
    return { ...receipt, outputs };
  }
}
