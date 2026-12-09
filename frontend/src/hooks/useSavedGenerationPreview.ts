import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { galleryPathKey } from '@/lib/galleryPathIdentity';

const VERIFIED_PREVIEW = 'umbra.ui.verified-preview-revision.v1';

function restoredRevision(url: string) {
  try {
    const previous = JSON.parse(sessionStorage.getItem(VERIFIED_PREVIEW) || 'null');
    return previous?.url === url && typeof previous.etag === 'string' ? previous.etag : null;
  } catch { return null; }
}

type FileState = 'checking' | 'available' | 'missing' | 'unreadable';

interface PreviewFile { path: string; imageUrl: string; ppuid?: string; revision?: string; restored?: boolean }

function usePreviewFile(image: PreviewFile | null, visible: boolean) {
  const path = image?.path;
  const url = image?.imageUrl;
  const ppuid = image?.ppuid;
  const savedRevision = image?.revision;
  const restored = image?.restored === true;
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
    const bookmarkRevision = savedRevision || (restored ? restoredRevision(url) : null);
    let rejectedRevision: string | null = null;
    let retryTimer: number | undefined;
    let retryDelay = 1000;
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
      window.clearTimeout(retryTimer);
      const controller = new AbortController();
      request = controller;
      let mismatchedRevision = false;
      let timedOut = false;
      const timeout = window.setTimeout(() => { timedOut = true; controller.abort(); }, 8000);
      const transientFailure = () => {
        if (!disposed) setResult(last => last?.url === url && (last.state === 'available' || last.state === 'missing')
          ? last : { url, state: 'checking', attempt: retryCount });
        if (!disposed) {
          retryTimer = window.setTimeout(check, retryDelay);
          retryDelay = Math.min(10_000, retryDelay * 2);
        }
      };
      try {
        // Range keeps this check cheap and uses the same authorization as the actual image.
        const signal = controller.signal;
        const response = await fetch(url, { cache: 'no-store', headers: { Range: 'bytes=0-0' }, signal });
        void response.body?.cancel().catch(() => {});
        if (disposed || controller.signal.aborted) return false;
        if (response.status === 404 || response.status === 410) { publish('missing'); return false; }
        if (response.status >= 500) { transientFailure(); return false; }
        if (!response.ok) { publish('unreadable'); return false; }
        const revision = response.headers.get('etag');
        const original = revisions.current.get(url) ?? bookmarkRevision;
        const changed = !!revision && !!original && revision !== original;
        if (changed || (restored && (!revision || !original))) {
          mismatchedRevision = true;
          // Gallery metadata edits can change the file revision without changing the generation.
          if (!ppuid || (revision && revision === rejectedRevision)) { publish('missing'); return false; }
          const metadata = await fetch(`/api/fs/metadata?${new URLSearchParams({ path })}`, { cache: 'no-store', signal });
          if (!metadata.ok) throw new Error('Output metadata unavailable');
          const identity = (await metadata.json()).umbra_power_prompter?.ppuid;
          if (disposed || controller.signal.aborted) return false;
          if (identity !== ppuid) { rejectedRevision = revision; publish('missing'); return false; }
        }
        if (revision && revision !== revisions.current.get(url)) {
          revisions.current.set(url, revision);
          try { sessionStorage.setItem(VERIFIED_PREVIEW, JSON.stringify({ url, etag: revision })); }
          catch { /* The in-memory revision still protects this session. */ }
          const oldest = revisions.current.keys().next().value;
          if (revisions.current.size > 32 && oldest) revisions.current.delete(oldest);
        }
        retryDelay = 1000;
        publish('available', changed);
        return true;
      } catch {
        if (!disposed && request === controller && (timedOut || !controller.signal.aborted)) {
          if (mismatchedRevision) publish('unreadable');
          else transientFailure();
        }
        return false;
      } finally {
        window.clearTimeout(timeout);
        if (request === controller) request = undefined;
      }
    };
    const cancel = () => { window.clearTimeout(retryTimer); request?.abort(); request = undefined; };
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
  }, [path, url, ppuid, savedRevision, restored, visible, retryCount]);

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

// Keep the displayed file subscribed to deletion and access changes while verifying the next
// receipt. Actions, privacy shielding, and pixels all follow the same selected slot.
export function useSavedGenerationPreview<T extends PreviewFile>(image: T | null, visible: boolean) {
  const [slots, setSlots] = useState<[T | null, T | null]>([image, null]);
  const displayed = useRef<0 | 1>(0);
  const first = usePreviewFile(slots[0], visible);
  const second = usePreviewFile(slots[1], visible);
  const index = slots.findIndex(slot => !!slot && slot.imageUrl === image?.imageUrl && slot.ppuid === image?.ppuid);
  const incoming = index === 1 ? second : first;
  const previous = displayed.current === 1 ? second : first;
  const waiting = !!image && (index < 0 || incoming.state === 'checking');
  const showPrevious = waiting && !!previous.src;
  const file = showPrevious ? previous : incoming;
  const selected = showPrevious ? slots[displayed.current] : index >= 0 ? slots[index] : null;

  useLayoutEffect(() => {
    if (!image) {
      if (slots[0] || slots[1]) setSlots([null, null]);
      return;
    }
    if (index < 0) {
      setSlots(displayed.current === 0 ? [slots[0], image] : [image, slots[1]]);
    } else if (slots[index] !== image) {
      // An updated receipt may carry a new privacy classification for the same file.
      setSlots(index === 0 ? [image, slots[1]] : [slots[0], image]);
    } else if (incoming.state !== 'checking') {
      displayed.current = index === 0 ? 0 : 1;
      if (slots[1 - index]) setSlots(index === 0 ? [slots[0], null] : [null, slots[1]]);
    }
  }, [image, index, slots, incoming.state]);

  return { ...file, image: selected, src: selected ? file.src : '' };
}
