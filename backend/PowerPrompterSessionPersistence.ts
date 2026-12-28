import { runBlood } from './native/BloodSession';
import { sessionRecovery } from './native/DocumentSession';
import { stat } from 'node:fs/promises';

/** The saved card stays canonical; a dirty session record is a recoverable draft. */
export interface PersistedPowerPrompterDocumentSession<TDocument = unknown> {
  version: 1;
  file: string | null;
  revision: number;
  lastSavedAt: number;
  updatedAt: number;
  dirty?: true;
  document?: TDocument;
  documentChecksum?: string;
  storageToken?: string;
}

interface PowerPrompterSessionRecordSource<TDocument> {
  file: string | null;
  revision: number;
  lastSavedAt: number;
  updatedAt: number;
  dirty: boolean;
  document: TDocument | null;
}

export function savePowerPrompterSessionRecord<TDocument>(
  path: string, session: PowerPrompterSessionRecordSource<TDocument>, storageToken?: string | null,
) {
  const { file, revision, lastSavedAt, updatedAt, dirty, document } = session;
  const record = { file, revision, lastSavedAt, updatedAt, dirty, ...(dirty ? { document, storageToken } : {}) };
  return runBlood<true>('card-session', { path, record }, { timeoutMs: 90_000 });
}

/** Publish a live dirty session only after its recovery record is durable. */
export async function commitPowerPrompterDirtySession<TSession>(
  session: TSession,
  storageToken: string,
  persist: (session: TSession, storageToken: string) => Promise<void>,
  commit: (session: TSession, storageToken: string) => void,
): Promise<void> {
  await persist(session, storageToken);
  commit(session, storageToken);
}

export async function parsePowerPrompterSessionRecord(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  // Reject explicit undefined before JSON transport can erase evidence of a malformed draft.
  for (const key of ['document', 'storageToken', 'documentChecksum']) {
    if (key in raw && (raw as Record<string, unknown>)[key] === undefined) return null;
  }
  return runBlood<PersistedPowerPrompterDocumentSession | null>('card-session', { record: raw });
}

export function getRestorablePowerPrompterDraft(
  record: PersistedPowerPrompterDocumentSession | null,
  resolvedFile: string,
  currentStorageToken: string | null,
): unknown | null {
  const action = sessionRecovery('reuse', record, resolvedFile, {
    present: !!currentStorageToken, same: record?.storageToken === currentStorageToken,
  });
  return action === 'draft' ? record?.document ?? null : null;
}

/** A failed clean-summary write may leave a dirty record after its card was saved. */
export function isPowerPrompterDirtyDraftAlreadySaved(
  record: PersistedPowerPrompterDocumentSession | null,
  resolvedFile: string,
  canonicalDocument: unknown,
): boolean {
  if (sessionRecovery('compare', record, resolvedFile, { saved: !!canonicalDocument }) !== 'compare') return false;
  try {
    if (!record?.document || typeof record.document !== 'object' || Array.isArray(record.document)
        || !canonicalDocument || typeof canonicalDocument !== 'object' || Array.isArray(canonicalDocument)) return false;
    const comparable = (value: object) => JSON.stringify({ ...value, updatedAt: undefined });
    return comparable(record.document) === comparable(canonicalDocument);
  } catch {
    return false;
  }
}

// Use one asynchronous stat for both identifiers. Legacy text is only a
// fallback for an absent sidecar, never for an unreadable card.
export async function getPowerPrompterCardStorageState(resolved: { fullPath: string; sidecarPath: string }) {
  const missing = { token: null, revision: 'missing' };
  let kind = 'card';
  const info = await stat(resolved.sidecarPath).catch(async (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT' || resolved.fullPath === resolved.sidecarPath) return null;
    kind = 'text';
    return stat(resolved.fullPath).catch(() => null);
  });
  if (!info?.isFile()) return missing;
  const revision = `${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
  return { token: `${kind}:${info.dev}:${info.ino}:${revision}`, revision };
}

export async function getPowerPrompterCanonicalStorageToken(
  resolved: { fullPath: string; sidecarPath: string },
): Promise<string | null> {
  return (await getPowerPrompterCardStorageState(resolved)).token;
}
