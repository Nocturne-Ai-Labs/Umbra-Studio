import { confirmedTrashDocument } from './native/TrashMutation';
import { realpath as realpathFs } from 'node:fs/promises';
import { assertPowerPrompterSessionRevision, PowerPrompterSessionConflictError } from './PowerPrompterSessionGate';

export type PowerPrompterTrashMode = 'umbra-trash' | 'system-trash' | 'permanent';

export function powerPrompterTrashModeForPath(pathname: string): PowerPrompterTrashMode | null {
  if (pathname === '/api/trash/delete' || pathname === '/api/fs/trash/move') return 'umbra-trash';
  if (pathname === '/api/trash/system') return 'system-trash';
  if (pathname === '/api/trash/delete-direct') return 'permanent';
  return null;
}

export async function resolvePowerPrompterTrashTargetPaths(
  paths: string[],
  resolveWorkspacePath: (path: string) => { fullPath: string } | null,
  realpath: (path: string) => Promise<string> = realpathFs,
): Promise<Array<{ requestedPath: string; fullPaths: string[] }>> {
  // Preserve request order without filling the entire asynchronous file
  // queue for a large multiselect, especially on a slow external volume.
  const targets: Array<{ requestedPath: string; fullPaths: string[] }> = [];
  let next = 0;
  const inspect = async () => {
    while (next < paths.length) {
      const index = next++;
      const requestedPath = paths[index];
      let resolved: { fullPath: string } | null = null;
      try { resolved = resolveWorkspacePath(requestedPath); } catch { /* The route reports invalid paths. */ }
      const fullPaths: string[] = [];
      if (resolved) {
        fullPaths.push(resolved.fullPath);
        const realPath = await realpath(resolved.fullPath).catch(() => null);
        if (realPath && realPath !== resolved.fullPath) fullPaths.push(realPath);
      }
      targets[index] = { requestedPath, fullPaths };
    }
  };
  await Promise.all(Array.from({ length: Math.min(paths.length, 16) }, inspect));
  return targets;
}

export function assertPowerPrompterTrashRevision(affectsSession: boolean, currentRevision: number, expectedRevision: unknown): void {
  if (affectsSession) assertPowerPrompterSessionRevision(currentRevision, expectedRevision);
}

function responseWithBody(response: Response, body: Record<string, unknown>): Response {
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.set('content-type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(body), { status: response.status, headers });
}

export async function runGuardedPowerPrompterTrashMutation(options: {
  mode: PowerPrompterTrashMode;
  requestedPaths: string[];
  protectedPaths: string[];
  primaryPaths: string[];
  currentRevision: number;
  expectedRevision: unknown;
  conflictHeaders?: Record<string, string>;
  perform: (allowedPaths: string[]) => Promise<Response>;
  clearSession: () => Promise<void>;
}): Promise<Response> {
  let conflictedPaths: string[] = [];
  try {
    assertPowerPrompterTrashRevision(options.protectedPaths.length > 0, options.currentRevision, options.expectedRevision);
  } catch (error) {
    if (!(error instanceof PowerPrompterSessionConflictError)) throw error;
    conflictedPaths = options.protectedPaths;
  }
  const conflictSet = new Set(conflictedPaths);
  const allowedPaths = options.requestedPaths.filter((path) => !conflictSet.has(path));
  if (!allowedPaths.length) {
    return Response.json({
      success: false,
      error: 'The active Power Prompter document changed. Reload it before deleting.',
      failed: conflictedPaths.map((path) => ({ path, error: 'The active document changed.' })),
    }, { status: 409, headers: options.conflictHeaders });
  }

  const response = await options.perform(allowedPaths);
  if (!response.ok) return response;
  if (!conflictedPaths.length && !options.primaryPaths.length) return response;
  const text = await response.clone().text().catch(() => '');
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { raw = null; }
  const body = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  if (conflictedPaths.length > 0) {
    const error = 'The active Power Prompter document changed. Reload it before deleting.';
    const conflicts = conflictedPaths.map((path) => ({ path, requestedPath: path, success: false, error }));
    const failed = options.mode === 'umbra-trash'
      ? { failed: [...(Array.isArray(body.failed) ? body.failed : []), ...conflicts] }
      : { results: [...(Array.isArray(body.results) ? body.results : []), ...conflicts] };
    return responseWithBody(response, { ...body, ...failed, success: false });
  }

  if (options.primaryPaths.length > 0
    && await confirmedTrashDocument(options.mode, options.protectedPaths, text).catch(() => false)) {
    await options.clearSession();
    return responseWithBody(response, { ...body, powerPrompterSessionCleared: true });
  }
  return response;
}
