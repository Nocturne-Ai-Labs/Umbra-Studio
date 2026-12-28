import { lazy, type FunctionComponent } from 'react';

const missingChunk = /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk|error loading dynamically imported module|Unable to preload CSS/i;
let interacted = false;
let reloading = false;
if (typeof window !== 'undefined') {
  const markActive = () => { interacted = true; };
  for (const event of ['pointerdown', 'keydown', 'input', 'drop', 'paste']) {
    window.addEventListener(event, markActive, { capture: true, once: true, passive: true });
  }
}

function retryKey(workspace: string) {
  const entry = document.querySelector<HTMLScriptElement>('script[type="module"][src]');
  const build = entry?.getAttribute('src') || import.meta.url;
  return 'umbra.lazyChunkReload.' + build + '.' + workspace;
}

function reserveStartupRetry(key: string) {
  if (reloading || interacted || navigator.userActivation?.hasBeenActive) return false;
  try {
    // Require persistent evidence before attempting an automatic navigation.
    // Some embedded/private browsers silently discard storage writes.
    const storage = window.sessionStorage;
    if (storage.getItem(key) !== null) return false;
    storage.setItem(key, '1');
    if (storage.getItem(key) !== '1') return false;
    reloading = true;
    return true;
  } catch { return false; }
}

// Confine an unavailable asset to its own layer. Sibling workspaces stay
// mounted, with their existing draft stores and beforeunload guards intact.
function UnavailableWorkspace() {
  return (
    <div role="alert" data-umbra-workspace-unavailable="" className="flex h-full w-full items-center justify-center p-6">
      <div className="glass-panel max-w-md rounded-lg p-5 text-sm">
        <p>This workspace could not load. Save your work in other tabs before reloading Studio.</p>
        <button type="button" onClick={() => window.location.reload()}
          className="mt-4 rounded border border-white/20 px-4 py-2 hover:bg-white/10">
          Reload Studio
        </button>
      </div>
    </div>
  );
}

export function lazyWorkspace<P extends object>(
  workspace: string, importer: () => Promise<{ default: FunctionComponent<P> }>,
) {
  return lazy<FunctionComponent<P>>(async () => {
    const key = retryKey(workspace);
    try {
      const module = await importer();
      try { window.sessionStorage.removeItem(key); } catch { /* Optional storage. */ }
      return module;
    } catch (error) {
      if (!missingChunk.test(String(error instanceof Error ? error.message : error))) throw error;
      if (reserveStartupRetry(key)) window.location.reload();
      // A canceled reload must also settle React's Suspense boundary.
      return { default: UnavailableWorkspace };
    }
  });
}
