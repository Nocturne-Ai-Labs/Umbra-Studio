import { runBlood } from './BloodSession';

type Move = { sourcePath: string; targetPath: string };
type MutationPlan = {
  moves: Move[];
  remove: string[];
  invalidate: string[];
  matches: string[];
  capped: boolean;
};

type MutationServices = {
  trash: string;
  output: () => string;
  move: (pairs: Move[]) => Promise<unknown>;
  remove: (paths: string[]) => Promise<unknown>;
  invalidate: (paths: Set<string>, matches: Set<string>, all: boolean) => void;
};

export function planTrashMutation(pathname: string, before: string, after: string, output: string, trash: string) {
  return runBlood<MutationPlan>('trash-mutation', { action: 'plan', pathname, before, after, output, trash });
}

// Serialize post-commit work in receipt order. The filesystem mutation lock
// is already released. A slow Gallery transfer must not finish after a later
// restore of the same path, and no database transaction spans a file move.
export function createTrashReconciler(services: MutationServices) {
  let tail = Promise.resolve();
  return (pathname: string, before: string, response: Response): Promise<Response> => {
    if (!response.ok) return Promise.resolve(response);
    const complete = async () => {
      const output = services.output();
      let plan: MutationPlan | undefined;
      try {
        const after = await response.clone().text();
        plan = await planTrashMutation(pathname, before, after, output, services.trash);
        if (plan.moves.length) await services.move(plan.moves);
        if (plan.remove.length) await services.remove(plan.remove);
      } catch (error) {
        // Preserve the original acknowledgement and never repeat the mutation.
        console.warn('[GalleryDb] Failed to sync trash metadata:', error);
      }
      const paths = new Set(plan?.invalidate ?? [services.trash, output]);
      services.invalidate(paths, new Set(plan?.matches), !plan || plan.capped);
    };
    tail = tail.then(complete).catch(error => {
      console.warn('[Trash] Cache refresh failed after a completed mutation:', error);
    });
    return tail.then(() => response);
  };
}

export function checkTrashDocument(
  targets: Array<{ requestedPath: string; fullPaths: string[] }>, roots: string[], active: string[],
) {
  return runBlood<{ gated: boolean; protected: number[]; primary: number[] }>('trash-mutation', {
    action: 'guard', roots, active, targets: targets.map(item => item.fullPaths),
  });
}

export function confirmedTrashDocument(mode: string, protectedPaths: string[], after: string) {
  return runBlood<boolean>('trash-mutation', { action: 'confirmed', mode, protected: protectedPaths, after });
}
