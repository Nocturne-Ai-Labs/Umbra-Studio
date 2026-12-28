import * as fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { runBlood } from './native/BloodSession';
import { generationRules } from './native/GenerationRules';

type Summary = { cardCount: number; nonEmptyCardCount: number; serializedBytes: number };

export function shouldBlockSuspiciousPPCardOverwrite(previous: Summary | null, next: Summary) {
  return !!previous && !!generationRules().documentOverwrite(
    previous.cardCount, previous.nonEmptyCardCount, previous.serializedBytes,
    next.cardCount, next.nonEmptyCardCount, next.serializedBytes,
  );
}

// Treat only an absent card as a new document. A failed read must
// never grant permission to replace a file with unknown contents.
export function missingCard(error: unknown): null {
  if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return null;
  throw error;
}

export async function readCardSource(path: string) {
  const file = await fs.open(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW | constants.O_NONBLOCK));
  try {
    const revision = await file.stat({ bigint: true });
    if (!revision.isFile()) throw new Error('Invalid card file.');
    return { revision, bytes: await file.readFile() };
  } finally { await file.close(); }
}

type CardSource = Awaited<ReturnType<typeof readCardSource>>;

async function receipt({ revision, bytes }: CardSource) {
  return {
    device: String(revision.dev), inode: String(revision.ino), modified: String(revision.mtimeNs),
    digest: Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex'),
  };
}

function stamp() {
  return { stamp: new Date().toISOString().replace(/[:.]/g, '-'), nonce: randomUUID() };
}

function storage<T>(action: string, path: string, fields?: object) {
  return runBlood<T>('card-storage', { action, path, ...fields }, { timeoutMs: 90_000 });
}

type QuarantineReason = 'healed-from-backup' | 'load-parse-failed';
export function quarantineCorruptPPCardDocument(path: string, reason: QuarantineReason, original: CardSource): Promise<string>;
export function quarantineCorruptPPCardDocument(path: string, reason: QuarantineReason, original: CardSource, replacement: string): Promise<true>;
export async function quarantineCorruptPPCardDocument(
  path: string, reason: QuarantineReason, original: CardSource, replacement?: string,
) {
  return storage<string | true>(replacement === undefined ? 'quarantine' : 'repair', path,
    { reason, text: replacement, ...stamp(), ...await receipt(original) });
}

export function saveCardText(path: string, text: string) {
  return storage('text', path, { text });
}

export async function publishCard(path: string, text: string, previous: CardSource | null) {
  return storage(previous ? 'save' : 'create', path, { text, ...(previous && await receipt(previous)) });
}

export function backupCard(dir: string, text: string) {
  return storage('backup', dir, { text, ...stamp() });
}

export function cardBackups(dir: string, backupsOnly: boolean) {
  return storage<string[]>('list', dir, { backupsOnly });
}
