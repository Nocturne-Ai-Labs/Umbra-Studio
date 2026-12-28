import { resolve } from 'node:path';
import { runBlood } from './native/BloodSession';

type UnknownRecord = Record<string, unknown>;

export interface PowerPrompterReceiptInput {
  ppuid: string;
  outputPath: string;
  metadata: UnknownRecord;
  savedAt?: string;
}

export interface PowerPrompterReceipt extends PowerPrompterReceiptInput {
  version: 1;
}

const PPUID_PATTERN = /^pp_[a-z0-9][a-z0-9_-]{7,127}$/i;

function isRecord(value: unknown): value is UnknownRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function normalizePowerPrompterReceiptUid(value: unknown): string {
  const ppuid = String(value || '').trim().toLowerCase();
  return PPUID_PATTERN.test(ppuid) ? ppuid : '';
}

// Blood sessions run from the application root, independent of the caller's cwd.
function receiptDirectory(root: string): string {
  const path = resolve(root);
  return process.platform === 'win32' ? path.replaceAll('\\', '/') : path;
}

export async function writePowerPrompterReceipt(
  receiptRoot: string,
  input: PowerPrompterReceiptInput,
): Promise<PowerPrompterReceipt> {
  const ppuid = normalizePowerPrompterReceiptUid(input.ppuid);
  if (!ppuid) throw new Error('Invalid Power Prompter UID.');
  if (!isRecord(input.metadata)) throw new Error('Power Prompter receipt metadata is required.');

  return runBlood<PowerPrompterReceipt>('prompter-receipt', {
    action: 'write', directory: receiptDirectory(receiptRoot), ppuid,
    outputPath: String(input.outputPath || '').trim(),
    savedAt: String(input.savedAt || new Date().toISOString()),
    metadata: input.metadata,
  });
}

export async function readPowerPrompterReceipt(
  receiptRoot: string,
  value: unknown,
): Promise<PowerPrompterReceipt | null> {
  const ppuid = normalizePowerPrompterReceiptUid(value);
  if (!ppuid) return null;

  return runBlood<PowerPrompterReceipt | null>('prompter-receipt', {
    action: 'read', directory: receiptDirectory(receiptRoot), ppuid,
  });
}
