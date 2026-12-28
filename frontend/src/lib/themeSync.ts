import { applyThemeSettingsSnapshot, getThemeSettingsSnapshot, useThemeStore } from '@/store/useThemeStore';

const acceptedEvent = 'umbra-theme-accepted';
const channelName = 'umbra-theme-sync';
type Snapshot = Record<string, unknown>;
type Reply = { success: true; themeRevision: string; bundle: { themeSettings: Snapshot | null } };
const record = (v: unknown): v is Snapshot => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function confirmed(value: unknown): value is Reply {
  if (!record(value) || value.success !== true || typeof value.themeRevision !== 'string' || !value.themeRevision ||
      !record(value.bundle) || !Object.hasOwn(value.bundle, 'themeSettings')) return false;
  const theme = value.bundle.themeSettings;
  if (theme === null) return true;
  if (!record(theme)) return false;
  const state = 'state' in theme ? theme.state : theme;
  return record(state) && (!('colors' in state) || record(state.colors)) &&
    (!('cursorSettings' in state) || record(state.cursorSettings));
}

// Carry across only the controls that changed while a read was in flight.
function overlayEdits(base: Snapshot, local: Snapshot, remote: Snapshot): Snapshot {
  const result = { ...remote };
  for (const [key, value] of Object.entries(local)) {
    const prior = base[key];
    const current = remote[key];
    if (same(prior, value)) continue;
    result[key] = record(prior) && record(value) && record(current)
      ? overlayEdits(prior, value, current) : value;
  }
  return result;
}

// Explicit imports/resets have already been saved. Treat them as a new
// baseline in this window without scheduling another POST.
export function acceptSavedTheme(response: unknown) {
  if (confirmed(response)) window.dispatchEvent(new CustomEvent(acceptedEvent, { detail: response }));
}

export function startThemeSync() {
  let channel: BroadcastChannel | undefined;
  let disposed = false;
  let applying = false;
  let baseline = getThemeSettingsSnapshot();
  let revision = '';
  let epoch = 0;
  let working = false;
  let needsRead = true;
  let failures = 0;
  let timer: number | undefined;
  const lifetime = new AbortController();
  try { channel = new BroadcastChannel(channelName); } catch { /* Storage partition or private window. */ }

  const schedule = (delay: number) => {
    if (disposed) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { void sync(); }, delay);
  };
  function accept(reply: Reply, keepEdits: boolean) {
    const pending = getThemeSettingsSnapshot();
    const previous = baseline;
    applying = true;
    try {
      applyThemeSettingsSnapshot(reply.bundle.themeSettings);
      baseline = getThemeSettingsSnapshot();
      revision = reply.themeRevision;
      if (keepEdits && !same(previous, pending)) {
        applyThemeSettingsSnapshot(overlayEdits(previous, pending, baseline));
      }
    } finally { applying = false; }
  }
  async function sync() {
    if (disposed || working) return;
    const reading = needsRead || !revision;
    const sent = getThemeSettingsSnapshot();
    if (!reading && same(baseline, sent)) return;
    working = true;
    if (reading) needsRead = false;
    const requestEpoch = epoch;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), reading ? 5500 : 15000);
    const cancel = () => controller.abort();
    lifetime.signal.addEventListener('abort', cancel);
    try {
      const response = await fetch('/api/settings/bundle', {
        signal: controller.signal,
        ...(reading ? { cache: 'no-store' as const } : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ themeRevision: revision, bundle: { schemaVersion: 1, themeSettings: sent } }),
        }),
      });
      if (!response.ok) throw new Error('Settings request failed (' + response.status + ')');
      const reply: unknown = await response.json();
      if (!confirmed(reply)) throw new Error('Invalid settings response');
      if (disposed || epoch !== requestEpoch) return;
      if (reading) accept(reply, true);
      else {
        baseline = sent;
        revision = reply.themeRevision;
        channel?.postMessage({ type: 'theme-updated' });
      }
      failures = 0;
    } catch (error) {
      if (disposed || epoch !== requestEpoch) return;
      // Re-read even after an interrupted write. The server may have committed.
      needsRead = true;
      if (++failures === 1) console.warn('[Theme] Keeping the current theme until settings are available.', error);
    } finally {
      window.clearTimeout(timeout);
      lifetime.signal.removeEventListener('abort', cancel);
      working = false;
      if (!disposed) {
        // Releasing the splash is independent of permission to autosave.
        if (!useThemeStore.getState().hasHydrated) useThemeStore.getState().setHasHydrated(true);
        if (needsRead) {
          if (failures <= 4) schedule(failures ? 400 * 3 ** (failures - 1) : 0);
        } else if (!same(baseline, getThemeSettingsSnapshot())) schedule(600);
      }
    }
  }

  function refresh() {
    failures = 0;
    needsRead = true;
    if (!working) schedule(0);
  }
  function imported(event: Event) {
    const response = (event as CustomEvent).detail;
    if (!confirmed(response)) return;
    ++epoch;
    needsRead = working;
    failures = 0;
    accept(response, false);
    channel?.postMessage({ type: 'theme-updated' });
  }
  const unsubscribe = useThemeStore.subscribe(() => {
    if (applying || disposed || working || same(baseline, getThemeSettingsSnapshot())) return;
    failures = 0;
    schedule(600);
  });
  if (channel) channel.onmessage = refresh;
  window.addEventListener('online', refresh);
  window.addEventListener(acceptedEvent, imported);
  void sync();
  return () => {
    disposed = true;
    lifetime.abort();
    window.clearTimeout(timer);
    window.removeEventListener('online', refresh);
    window.removeEventListener(acceptedEvent, imported);
    unsubscribe();
    channel?.close();
  };
}
