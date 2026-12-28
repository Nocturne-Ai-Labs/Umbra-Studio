import { setTimeout as pause } from 'node:timers/promises';
import { generationRules } from './native/GenerationRules';

type Tool = 'comfyui' | 'aitoolkit';
type Target = { url: string; port: number };
type Gallery = Target & { host: string; healthy: boolean };
type Host = {
  target(tool: Tool): Target;
  gallery(): Promise<Gallery>;
  startupError(): string | null | undefined;
  probe(tool: Tool, signal: AbortSignal): Promise<boolean>;
  refresh(): Promise<void>;
  now?: () => number;
  pause?: (ms: number, signal: AbortSignal) => Promise<void>;
};

// Gallery health is shared with the control plane. Stop waiting without
// aborting another consumer's sample, and always detach this listener.
async function observe<T>(sample: Promise<T>, signal: AbortSignal) {
  let retire!: () => void;
  const canceled = new Promise<undefined>(resolve => {
    retire = () => resolve(undefined);
    if (signal.aborted) retire();
    else signal.addEventListener('abort', retire, { once: true });
  });
  try { return await Promise.race([sample, canceled]); }
  finally { signal.removeEventListener('abort', retire); }
}

export async function waitForBackend(host: Host, signal: AbortSignal, backend: unknown, timeout?: unknown) {
  if (backend !== 'gallery' && backend !== 'comfyui' && backend !== 'aitoolkit') {
    return { status: 400, data: { error: 'Invalid backend' } };
  }
  const { toolWaitLimit, toolWait } = generationRules();
  const limit = toolWaitLimit(timeout == null ? NaN : Number(timeout));
  const kind = backend === 'gallery' ? 0 : backend === 'comfyui' ? 1 : 2;
  const now = host.now ?? (() => Math.floor(performance.now()));
  const start = now();
  // A host can reuse and mutate its target object during an in-flight probe.
  // Compare each observation against the address originally probed.
  const target = backend === 'gallery' ? undefined : { ...host.target(backend) };
  const deadline = new AbortController();
  const scope = AbortSignal.any([signal, deadline.signal]);
  const timer = limit ? setTimeout(() => deadline.abort(), limit) : undefined;
  let gallery: Gallery | undefined;
  let flags = 0;
  try {
    for (;;) {
      const current = backend === 'gallery' ? undefined : host.target(backend);
      const changed = target?.url !== current?.url || target?.port !== current?.port;
      const error = backend === 'comfyui' ? host.startupError() : null;
      const elapsed = now() - start;
      const step = toolWait(kind, flags | +signal.aborted | (+deadline.signal.aborted << 1)
        | (+changed << 2) | (+!!error << 3), elapsed, limit);
      if (step < 0) {
        const ready = step === -5;
        if (ready && target) void host.refresh().catch(() => {});
        const location = gallery ? { host: gallery.host, port: gallery.port, url: gallery.url }
          : step === -4 ? { port: target?.port } : target;
        const reason = step === -4 ? error : step === -3 ? 'Backend target changed.'
          : step === -2 ? 'Request canceled.' : backend === 'gallery'
            ? 'Timeout waiting for gallery bridge' : 'Timeout waiting for server';
        return { status: step === -2 ? 499 : 200, data: {
          ready, backend, ...location, ...(ready ? {} : { error: reason }), elapsed,
        } };
      }
      if (step > 0) {
        try {
          if (host.pause) await host.pause(step, scope);
          else await pause(step, undefined, { signal: scope });
        } catch (cause) { if (!scope.aborted) throw cause; }
        flags = 0;
        continue;
      }
      if (backend === 'gallery') {
        gallery = await observe(host.gallery(), scope) ?? gallery;
        flags = gallery?.healthy ? 16 : 32;
      } else {
        flags = await observe(host.probe(backend, scope).catch(() => false), scope) ? 16 : 32;
      }
    }
  } finally { clearTimeout(timer); }
}
