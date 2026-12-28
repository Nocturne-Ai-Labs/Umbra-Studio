import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existingUpdaterUrl } from '../launcher/UmbraUpdaterBootstrap';
import { SetupAction as Action, SetupStage as Stage, SetupFile, SetupTimer, setupTemplate, setupTimeout, setupOutput, setupStep as step } from './native/SetupLaunch';

export type SetupTab = 'tools' | 'models' | 'updates' | 'onboarding';

type Config = {
  root: string; source: string; appPort: number; appHost: string; updaterPort: number; development: boolean;
  maintenance(): boolean;
};
type Session = { token: string; origin: string; updaterUrl: string; reuse: boolean };
type Status = { success?: boolean; runtimeRoot?: string; busy?: boolean; needsReopen?: boolean; job?: { phase?: string } };
type Host = {
  exists(file: string): Promise<boolean>;
  existing(root: string, source: string): Promise<string>;
  probe(url: URL, timeout: number): Promise<{ ok: boolean; body: Status | null }>;
  start(args: string[], options: SpawnOptions): ChildProcess;
  timeout(expire: () => void, ms: number): () => void;
  now(): number;
  sleep(ms: number): Promise<void>;
};

const system: Host = {
  exists: file => access(file).then(() => true, () => false),
  existing: existingUpdaterUrl,
  async probe(url, timeout) {
    const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeout) });
    return { ok: response.ok, body: await response.json() as Status | null };
  },
  start: (args, options) => spawn(process.execPath, args, options),
  timeout(expire, ms) {
    const timer = setTimeout(expire, ms);
    return () => clearTimeout(timer);
  },
  now: () => performance.now(),
  sleep: ms => Bun.sleep(ms),
};

const busy = 'The standalone updater is already starting.';
const maintenance = 'Finish the current tool maintenance before opening updates.';
const unsupported = 'This build does not include unified Umbra Setup.';
const live = (child: ChildProcess) => child.exitCode === null && child.signalCode === null;
function endpoint(origin: string, token: string, path = '/api/health') {
  const url = new URL(path, origin);
  url.searchParams.set('token', token);
  return url;
}

// Each server has one launch lane. Requests arriving during discovery join
// its promise and select their own tab. The standalone updater reserves the
// same lane until Studio has released its listener and consumed the handoff.
export function createSetupLaunchService(config: Config, host: Host = system) {
  const { root, source, appPort, appHost, updaterPort, development } = config;
  // Resolve lazily so constructing the service never requires loaded rules.
  function files() {
    const required = setupTemplate(SetupFile.Required).map((path, i) => join(i ? source : root, path));
    return { required, bootstrap: required[2], bundle: required[4] };
  }
  function argv(mode: Action, token: string, tab?: SetupTab) {
    const values: Record<string, string | undefined> = {
      root, source, port: String(updaterPort), tab, token,
      pid: String(process.pid), appPort: String(appPort), host: appHost,
      launcher: String(process.env.UMBRA_WEB_LAUNCHER === '1' ? Math.max(0, process.ppid) : 0),
    };
    return setupTemplate(mode).map(arg => {
      if (!arg.startsWith('@')) return arg;
      const value = values[arg.slice(1)];
      if (value === undefined) throw new Error('Missing Setup argument.');
      return value;
    });
  }
  let active: { url: string; child: ChildProcess } | undefined;
  let pending: Promise<string> | undefined;
  let handoff: { session?: Session } | undefined;

  async function available() {
    const foundFiles = development ? [] : await Promise.all(files().required.map(file => host.exists(file)));
    const mask = foundFiles.reduce((bits, found, index) => bits | (+found << index), 0);
    return step(Stage.Available, +development, mask) === Action.Available;
  }

  async function healthy(origin: string, token: string, timeout: number) {
    const { ok, body } = await host.probe(endpoint(origin, token), timeout);
    return step(Stage.Verified, +ok, +(body?.success === true), +(body?.runtimeRoot === root)) === Action.Reuse;
  }

  function start(script: string, mode: Action, tab: SetupTab) {
    const token = randomUUID();
    const args = [script, ...argv(mode, token, tab)];
    // Setup must outlive the Studio process during installations.
    const child = host.start(args, { cwd: root, env: { ...process.env, UMBRA_ROOT: root },
      detached: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const read = setupOutput();
      const cancel = host.timeout(() => {
        if (settled) return;
        finish(new Error('Umbra Setup did not become ready.'));
        if (live(child)) {
          try { child.kill(); } catch { /* Preserve the timeout. */ }
        }
      }, setupTimeout(SetupTimer.Ready));
      function finish(error?: Error, url?: string) {
        if (settled) return;
        settled = true;
        cancel();
        child.stdout?.off('data', data);
        child.stdout?.resume();
        if (error) { reject(error); return; }
        child.unref();
        resolve(url!);
      }
      function data(chunk: Buffer) {
        if (settled) return;
        try {
          read(chunk, url => {
            const decision = step(Stage.Ready, +settled, +(mode === Action.Bootstrap), +live(child),
              +(new URL(url).searchParams.get('token') === token));
            if (decision === Action.Ignore) return false;
            if (decision === Action.Track) active = { url, child };
            finish(undefined, url);
            return true;
          });
        } catch (error) { finish(error as Error); }
      }
      child.once('error', error => finish(error));
      child.once('exit', () => { if (active?.child === child) active = undefined; });
      // exit can precede the last stdout data from a short-lived bootstrap.
      child.once('close', () => {
        if (active?.child === child) active = undefined;
        finish(new Error('Umbra Setup closed before becoming ready.'));
      });
      child.stderr?.resume();
      child.stdout?.on('data', data);
    });
  }

  async function discover(tab: SetupTab) {
    const { bootstrap, bundle } = files();
    const [packaged, bundled] = await Promise.all([host.exists(bootstrap), host.exists(bundle)]);
    const observed = active;
    let action = step(Stage.Files, +packaged, +bundled, +(!!observed && live(observed.child)));
    if (action === Action.Discover) {
      const existing = await host.existing(root, source);
      action = step(Stage.Found, +!!existing);
      if (action === Action.Reuse) return existing;
    } else if (action === Action.Probe && observed) {
      const url = new URL(observed.url);
      const verified = await healthy(url.origin, url.searchParams.get('token') || '', setupTimeout(SetupTimer.Discovery)).catch(() => false);
      action = step(Stage.Health, +verified, +(active === observed), +live(observed.child), +bundled);
      if (action === Action.Reuse) return observed.url;
    }
    if (action === Action.Bootstrap) return start(bootstrap, action, tab);
    if (action === Action.Bundle) return start(bundle, action, tab);
    if (action === Action.Source) return start(join(source, setupTemplate(SetupFile.Source)[0]), action, tab);
    throw new Error('Invalid Setup discovery decision.');
  }

  async function open(tab: SetupTab = 'tools') {
    const decision = step(Stage.Open, +!!pending, +!!handoff);
    if (decision === Action.Busy) throw new Error(busy);
    if (decision === Action.Check) pending = Promise.resolve().then(() => discover(tab));
    const work = pending;
    if (!work) throw new Error('Missing Setup launch reservation.');
    try {
      const url = new URL(await work);
      url.searchParams.set('tab', tab);
      return url.toString();
    } finally {
      if (pending === work) pending = undefined;
    }
  }

  async function prepare(): Promise<Session> {
    const existing = await host.existing(root, source);
    const decision = step(Stage.Session, +!!existing, +config.maintenance());
    if (decision === Action.Maintenance) throw new Error(maintenance);
    if (decision === Action.Status) {
      const url = new URL(existing);
      url.searchParams.set('tab', 'updates');
      const token = url.searchParams.get('token') || '';
      const { ok, body } = await host.probe(endpoint(url.origin, token, '/api/status'), setupTimeout(SetupTimer.Session));
      const flags = +!!body?.busy | (+!!body?.needsReopen << 1) | (+(body?.job?.phase === 'running') << 2);
      const use = step(Stage.Status, +ok, +(body?.success === true), flags, +config.maintenance());
      if (use === Action.Maintenance) throw new Error(maintenance);
      if (use !== Action.Reuse) throw new Error('Finish the current Setup job before opening updates.');
      return { token, origin: url.origin, updaterUrl: url.toString(), reuse: true };
    }
    if (decision !== Action.Fresh) throw new Error('Invalid standalone updater decision.');
    const token = randomBytes(24).toString('hex');
    const origin = 'http://127.0.0.1:' + updaterPort;
    return { token, origin, updaterUrl: origin + '/?token=' + encodeURIComponent(token) + '&tab=updates', reuse: false };
  }

  // Reserve the reason before returning the HTTP response. A second
  // caller cannot replace it during the response grace period.
  function reserveShutdown(onboardingBusy: boolean) {
    if (step(Stage.ReserveShutdown, +onboardingBusy, +!!handoff) === Action.Busy) return false;
    handoff = {};
    return true;
  }

  async function requestUpdate(onboardingBusy = false) {
    const decision = step(Stage.Claim, +!!pending, +onboardingBusy, +!!handoff);
    if (decision === Action.Busy) return { error: busy, status: 409 } as const;
    const owner: { session?: Session } = {};
    handoff = owner;
    try {
      const plan = step(Stage.Preflight, +(await available()), +development, +config.maintenance());
      if (plan === Action.Development) return { error: 'Portable self-updates are disabled in the development source.', status: 400 } as const;
      if (plan === Action.Unavailable) return { error: unsupported, status: 400 } as const;
      if (plan === Action.Maintenance) throw new Error(maintenance);
      owner.session = await prepare();
      return { updaterUrl: owner.session.updaterUrl, status: 202 } as const;
    } finally {
      // Only an unsuccessful owner may release its reservation.
      if (step(Stage.Release, +(handoff === owner), +!!owner.session) === Action.Release) handoff = undefined;
    }
  }

  async function launchUpdate() {
    const owner = handoff;
    if (step(Stage.Consume, +!!owner?.session) !== Action.Consume) throw new Error('No standalone updater is pending.');
    const session = owner!.session!;
    owner!.session = undefined;
    const decision = step(Stage.Shutdown, +(await available()), +session.reuse);
    if (decision === Action.Unavailable) throw new Error(development
      ? 'App updates through Umbra Setup are available only in a packaged portable build.' : unsupported);
    const { origin, token } = session;
    if (decision === Action.Probe) {
      if (!await healthy(origin, token, setupTimeout(SetupTimer.Session))) {
        throw new Error('The existing Setup session closed. Open UmbraSetup from the installation folder.');
      }
      return;
    }
    if (decision !== Action.Bootstrap) throw new Error('Invalid standalone updater launch.');
    const child = host.start([files().bootstrap, ...argv(Action.Standalone, token)], { cwd: root, detached: true, stdio: 'ignore', windowsHide: true,
      env: { ...process.env, UMBRA_ROOT: root, UMBRA_SOURCE_ROOT: source } });
    let failure: Error | undefined;
    child.once('error', error => { failure = error; });
    child.unref();
    const started = host.now();
    let ready = false, polled = false;
    for (;;) {
      const failed = step(Stage.Child, +(child.signalCode !== null), +(child.exitCode !== null), +(child.exitCode === 0)) === Action.Failed;
      const delay = step(Stage.Poll, +!!failure, +failed, +ready, +polled, host.now() - started);
      if (!delay) return;
      if (failure) throw failure;
      if (delay < 0) throw new Error('Umbra Setup could not bind to 127.0.0.1:' + updaterPort + '. Close anything using that port and try again.');
      if (polled) await host.sleep(delay);
      else ready = await healthy(origin, token, delay).catch(() => false);
      polled = !polled;
    }
  }
  return { open, available, requestUpdate, reserveShutdown, updateBusy: () => !!handoff, pendingUpdate: () => !!handoff?.session, launchUpdate };
}
