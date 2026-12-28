import { resolve } from 'node:path';
import { runBlood } from './native/BloodSession';

export type UmbraUiImg2ImgReceiptStatus = 'saved' | 'completed' | 'failed' | 'canceled' | 'interrupted';

export interface UmbraUiImg2ImgCompletionReceipt {
  requestId: string;
  promptIndex: 0;
  status: UmbraUiImg2ImgReceiptStatus;
  outputPath: string;
  createdAt: number;
  updatedAt: number;
}

interface ReceiptIdentity {
  requestId: unknown;
  promptIndex: unknown;
  outputOwner: unknown;
  outputMode: unknown;
}

interface SavedInput extends ReceiptIdentity {
  outputPath: unknown;
}

interface TerminalInput extends ReceiptIdentity {
  status: unknown;
}

export class UmbraUiImg2ImgCompletionReceipts {
  private readonly directory: string;

  constructor(directory: string, private readonly now = Date.now) {
    this.directory = resolve(directory);
  }

  private update(action: 'saved' | 'terminal', input: ReceiptIdentity, value: unknown): Promise<boolean> {
    return runBlood<boolean>('receipts', {
      directory: this.directory, action, now: this.now(),
      requestId: String(input.requestId || ''), promptZero: Number(input.promptIndex) === 0,
      outputOwner: String(input.outputOwner || ''), outputMode: String(input.outputMode || ''),
      value: String(value || ''),
    }, { lane: 'image-completion' });
  }

  recordSaved(input: SavedInput): Promise<boolean> {
    return this.update('saved', input, input.outputPath);
  }

  recordTerminal(input: TerminalInput): Promise<boolean> {
    return this.update('terminal', input, input.status);
  }

  async get(
    requestId: unknown,
    authorizeOutputPath: (path: string) => Promise<string | null>,
  ): Promise<UmbraUiImg2ImgCompletionReceipt | null> {
    const receipt = await runBlood<UmbraUiImg2ImgCompletionReceipt | null>('receipts', {
      directory: this.directory, action: 'completion', requestId: String(requestId || ''), now: this.now(),
    }, { lane: 'image-completion' });
    if (!receipt?.outputPath) return receipt;
    const allowedPath = await authorizeOutputPath(receipt.outputPath);
    return allowedPath ? { ...receipt, outputPath: allowedPath } : null;
  }
}
