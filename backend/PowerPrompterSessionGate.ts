import { sessionOwner, sessionWrite } from './native/DocumentSession';

/** Keep document opens, saves, and live edits in request order across file I/O. */
export function createPowerPrompterSessionGate() {
  let tail: Promise<void> = Promise.resolve();
  return function run<T>(action: () => T | Promise<T>): Promise<T> {
    const result = tail.then(action);
    tail = result.then(() => undefined, () => undefined);
    return result;
  };
}

export class PowerPrompterSessionConflictError extends Error {
  constructor(message = 'The Power Prompter document changed on another client. Your edits were not saved.') {
    super(message);
    this.name = 'PowerPrompterSessionConflictError';
  }
}

export function assertPowerPrompterSessionFile(activeFile: string | null, requestedFile: string): void {
  if (!sessionOwner('file', activeFile === requestedFile)) {
    throw new PowerPrompterSessionConflictError('The active Power Prompter document changed. Reopen the file before saving.');
  }
}

export function assertPowerPrompterSessionRevision(currentRevision: number, expectedRevision: unknown): void {
  if (!sessionOwner('revision', true, false, false, currentRevision, expectedRevision)) {
    throw new PowerPrompterSessionConflictError();
  }
}

export function shouldReusePowerPrompterSession(activeFile: string | null, requestedFile: string, hasDocument: boolean): boolean {
  return sessionOwner('reuse', activeFile === requestedFile, hasDocument) === 1;
}

export function assertPowerPrompterSessionCanOpen(activeFile: string | null, requestedFile: string, dirty: boolean): void {
  if (!sessionOwner('open', activeFile === requestedFile, false, dirty)) {
    throw new PowerPrompterSessionConflictError('Save the current Power Prompter document before opening another file.');
  }
}

export function assertPowerPrompterCardEditorRevision(
  activeFile: string | null,
  requestedFile: string,
  hasDocument: boolean,
  currentRevision: number,
  expectedRevision: unknown,
): boolean {
  const owner = sessionOwner('editor', activeFile === requestedFile, hasDocument, false, currentRevision, expectedRevision);
  if (!owner) throw new PowerPrompterSessionConflictError();
  return owner === 1;
}

export function assertPowerPrompterCardStorageRevision(currentRevision: string, expectedRevision: unknown): void {
  if (!sessionOwner('storage', typeof expectedRevision === 'string' && expectedRevision === currentRevision)) {
    throw new PowerPrompterSessionConflictError();
  }
}

export function planPowerPrompterSessionWrite(...args: Parameters<typeof sessionWrite>) {
  const plan = sessionWrite(...args);
  switch (plan) {
    case 'dirty':
      throw new PowerPrompterSessionConflictError('The card changed on disk. The unsaved draft remains in the session file.');
    case 'stale':
      throw new PowerPrompterSessionConflictError('The card changed on disk. Reload it before saving.');
    case 'missing':
      throw new PowerPrompterSessionConflictError('The card changed on disk. Save or reopen it before editing.');
    case 'intent':
      throw new Error('Session saves require an explicit editor/session intent.');
    case 'duplicate':
      throw new PowerPrompterSessionConflictError('A card file with that name already exists.');
    case 'invalid':
      throw new PowerPrompterSessionConflictError();
    default:
      return plan;
  }
}
