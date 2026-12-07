import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { galleryPathKey } from '@/lib/galleryPathIdentity';

type FileState = 'checking' | 'available' | 'missing' | 'unreadable';

export function useSavedGenerationPreview(image: { path: string; imageUrl: string; ppuid?: string } | null, visible: boolean) {
  const path = image?.path;
  const url = image?.imageUrl;
  const ppuid = image?.ppuid;
  const [result, setResult] = useState<{ url: string; state: FileState; attempt: number } | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const revisions = useRef(new Map<string, string>());
  const verifyFile = useRef<(() => Promise<boolean>) | null>(null);
  const verify = useCallback(() => verifyFile.current?.() ?? Promise.resolve(false), []);
  const state = result && result.url === url ? result.state : 'checking';

  useLayoutEffect(() => {
    if (!path || !url || !visible) {
      setResult(null);
      return;
    }
    let disposed = false;
    let rejectedRevision: string | null = null;
    let request: AbortController | undefined;
    const outputKey = galleryPathKey(path);
    const matches = (value: unknown) => {
      const key = galleryPathKey(value);
      return !!key && (key === outputKey || outputKey.startsWith(key.endsWith('/') ? key : key + '/'));
    };
    const publish = (next: FileState, refreshImage = false) => {
      if (!disposed) setResult(last => {
        if (!refreshImage && last?.url === url && last.state === next && last.attempt >= retryCount) return last;
        // Restoring a file must bypass any cached 404 or broken image.
        const attempt = Math.max(retryCount, last?.url === url ? last.attempt : 0)
          + (refreshImage || (last?.url === url && last.state !== 'available' && next === 'available') ? 1 : 0);
        return { url, state: next, attempt };
      });
    };
    const check = async () => {
      if (document.hidden || request) return false;
      const controller = new AbortController();
      request = controller;
      try {
        // Range keeps this check cheap and uses the same authorization as the actual image.
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
        const response = await fetch(url, { cache: 'no-store', headers: { Range: 'bytes=0-0' }, signal });
        void response.body?.cancel().catch(() => {});
        if (disposed || controller.signal.aborted) return false;
        if (response.status === 404 || response.status === 410) { publish('missing'); return false; }
        if (!response.ok) { publish('unreadable'); return false; }
        const revision = response.headers.get('etag');
        const original = revisions.current.get(url);
        const changed = !!revision && !!original && revision !== original;
        if (changed) {
          // Gallery metadata edits can change the file revision without changing the generation.
          if (!ppuid || revision === rejectedRevision) { publish('missing'); return false; }
          const metadata = await fetch(`/api/fs/metadata?${new URLSearchParams({ path })}`, { cache: 'no-store', signal });
          if (!metadata.ok) throw new Error('Output metadata unavailable');
          const identity = (await metadata.json()).umbra_power_prompter?.ppuid;
          if (disposed || controller.signal.aborted) return false;
          if (identity !== ppuid) { rejectedRevision = revision; publish('missing'); return false; }
        }
        if (revision && (!original || changed)) {
          revisions.current.set(url, revision);
          const oldest = revisions.current.keys().next().value;
          if (revisions.current.size > 32 && oldest) revisions.current.delete(oldest);
        }
        publish('available', changed);
        return true;
      } catch {
        if (!controller.signal.aborted) publish('unreadable');
        return false;
      } finally {
        if (request === controller) request = undefined;
      }
    };
    const cancel = () => { request?.abort(); request = undefined; };
    verifyFile.current = () => { cancel(); return check(); };
    const change = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      const paths: unknown[] = Array.isArray(detail?.paths) ? detail.paths : [detail?.folderPath ?? detail?.path];
      if (!paths.some(matches)) return;
      cancel();
      if (event.type === 'umbra:gallery-remove-paths') publish('missing');
      else void check();
    };
    const wake = () => { if (document.hidden) cancel(); else void check(); };
    const events = ['umbra:gallery-remove-paths', 'umbra:gallery-restore-paths', 'umbra:gallery-content-changed'];
    events.forEach(event => window.addEventListener(event, change));
    window.addEventListener('focus', wake);
    document.addEventListener('visibilitychange', wake);
    const timer = window.setInterval(check, 30000);
    void check();
    return () => {
      disposed = true;
      verifyFile.current = null;
      cancel();
      clearInterval(timer);
      window.removeEventListener('focus', wake);
      document.removeEventListener('visibilitychange', wake);
      events.forEach(event => window.removeEventListener(event, change));
    };
  }, [path, url, ppuid, visible, retryCount]);

  const attempt = result && result.url === url ? result.attempt : 0;
  const src = state === 'available' && url ? url + (attempt ? '&previewRetry=' + attempt : '') : '';
  const [brokenSrc, setBrokenSrc] = useState('');
  const decodeFailed = !!src && brokenSrc === src;
  return {
    verify,
    src: decodeFailed ? '' : src,
    state: decodeFailed ? 'unreadable' as const : state,
    onError: () => { if (src) setBrokenSrc(src); },
    retry: () => {
      setResult(last => last && last.url === url ? { ...last, state: 'checking' } : last);
      setRetryCount(count => count + 1);
    },
  };
}
