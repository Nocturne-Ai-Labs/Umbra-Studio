import { generationRules } from './GenerationRules';
import { bridgeTime } from './GallerySupervisor';

// The OS handle, server paths and bridge token stay on the host. Revision
// distinguishes two vacant slots separated by a replacement child.
type Child = { pid?: number; exitCode: number | null; stdin?: { writable: boolean; end(message: string): unknown } | null };
type State<T> = { owner: T | null; revision: number; epoch: number; desired: boolean; shutdown: boolean };
type Log = (event: string, details: Record<string, unknown>) => void;
type Report = {
  host: string; port: number; url: string; mode: string; success: boolean; healthy: boolean; running: boolean;
  message?: string; error?: string; stopped?: boolean; pid?: number | null;
};
type Settlement<T> = { report: Report; stamp: State<T> };
type Host<T> = {
  state(): State<T>;
  host: string; port: number; workspace: string; fallback: string; entry: string; enabled: boolean;
  alive(proc: T | null): boolean;
  healthy(fresh: boolean): Promise<boolean>;
  listeners(): Promise<number[]>;
  hasEntry(): Promise<boolean>;
  launch(): T;
  release(): void;
  onRunning(healthy: boolean): void;
  onStop(): void;
  onRestart(): void;
  refresh(): Promise<void>;
  terminate(proc: T, current: () => boolean): Promise<boolean>;
  log: Log;
  snapshot(event: string, proc: T | null, details: Record<string, unknown>): void;
  suppressed(reason: string, source: string): void;
  sleep(ms: number): Promise<unknown>;
  now(): number;
  uptime(): number | null;
};

const starts = ['inspect', 'cancel', 'running', 'unhealthy', 'external', 'occupied', 'missing',
  'spawn', 'exited', 'ready', 'timeout', 'poll', 'stat', 'probe', 'stopped', 'failed'] as const;
const intents = ['ignore', 'cancel', 'waitStop', 'joinStart', 'waitRecovery', 'proceed', 'retain',
  'retire', 'recover', 'joinStop'] as const;
const cleanup = ['keep', 'done', 'changed', 'join', 'drain', 'terminate', undefined, 'release'] as const;
const recovery = ['skip', 'recover', 'suppressed', 'stale', 'wait', 'probe', 'stop',
  'listeners', 'start', 'healthy', 'failed'] as const;
type Start = typeof starts[number];
const intentStages = { start: 0, stop: 1, spawn_error: 2, exit: 3, observe: 4 };
const startStages = { listener: 0, port: 1, file: 2, poll: 3, response: 4 };
const recoveryStages = { schedule: 0, prior: 1, verified: 2, drained: 3, inspected: 4 };

export class GalleryLifecycle<T extends Child> {
  private starting?: Promise<Settlement<T>>;
  private stopping?: Promise<Report>;
  private restart?: Promise<void>;
  private lastRestart?: number;
  private readonly drains = new WeakMap<T, Promise<boolean>>();

  constructor(private readonly io: Host<T>) {}
  get recovering() { return !!this.restart; }

  private ownership(stamp: State<T>, requestEpoch = stamp.epoch, pid = stamp.owner?.pid ?? null) {
    const state = this.io.state();
    const flags = generationRules().galleryLifecycleOwnership(+state.shutdown, +state.desired,
      state.epoch, stamp.epoch, requestEpoch, state.revision, stamp.revision,
      +(state.owner === stamp.owner), +!!stamp.owner, +!!state.owner, +((stamp.owner?.pid ?? null) === pid));
    return { state, current: flags & 1, same: flags & 2, released: flags & 4, active: flags & 8 };
  }

  private intent(stage: keyof typeof intentStages, stamp: State<T>, internal = false, requestEpoch = stamp.epoch) {
    const { state, current, same } = this.ownership(stamp, requestEpoch);
    return intents[generationRules().galleryLifecycleIntent(intentStages[stage],
      current, same, +state.desired, +(stage === 'spawn_error' && this.io.alive(stamp.owner)),
      +!!this.stopping, +!!this.starting, +this.recovering, +internal)];
  }

  current(stamp: State<T>, requestEpoch = stamp.epoch) {
    return this.intent('observe', stamp, false, requestEpoch) === 'proceed';
  }

  childEvent(child: T, event: 'spawn_error' | 'exit', failures = 0) {
    const decision = this.intent(event, { ...this.io.state(), owner: child });
    if (decision === 'ignore') return false;
    if (decision === 'retire' || decision === 'recover') this.io.release();
    if (decision === 'recover') this.schedule(event, child.pid ?? null, failures);
    return true;
  }

  private report(outcome: Start, message: string, proc: T | null = null,
    stop?: { healthy: boolean; alive: boolean; stopped: boolean; had: boolean }): Settlement<T> {
    const flags = generationRules().galleryLifecycleResult(starts.indexOf(outcome), +!!stop?.alive,
      +!!stop?.healthy, +!!stop?.stopped, +!!stop?.had, +this.io.enabled);
    const success = !!(flags & 1), healthy = !!(flags & 4);
    if (flags & 512) this.io.release();
    if (flags & 256) this.io.suppressed('start_timeout', 'start_request');
    if (flags & 128) this.io.onRunning(healthy);
    if (stop && success) message = flags & 64 ? 'Gallery bridge stopped' : 'Gallery bridge already stopped';
    const report = {
      host: this.io.host, port: this.io.port, url: healthy ? this.io.workspace : this.io.fallback,
      mode: flags & 16 ? 'split-process-unhealthy' : 'split-process',
      success, running: !!(flags & 2), healthy, ...(success ? { message } : { error: message }),
      ...(flags & 8 ? { pid: proc?.pid ?? null } : {}),
      ...(stop ? { stopped: !!(flags & 32) } : {}),
    };
    return { report, stamp: this.io.state() };
  }

  private canceled() { return this.report('cancel', 'Gallery bridge start was cancelled by Stop or shutdown'); }

  async start() { return (await this.admit(this.io.state(), false)).report; }

  // Keep the original settlement stamp across the await. A failed launch
  // (especially an occupied port) cannot authorize an authenticated relay.
  async startForRelay() {
    const { report, stamp } = await this.admit(this.io.state(), false);
    return { stamp, accepted: report.success };
  }

  private async admit(stamp: State<T>, internal: boolean): Promise<Settlement<T>> {
    while (true) {
      const decision = this.intent('start', stamp, internal);
      if (decision === 'cancel') return this.canceled();
      if (decision === 'joinStart') return this.starting!;
      if (decision === 'waitStop') { await this.stopping!.catch(() => undefined); continue; }
      if (decision === 'waitRecovery') { await this.restart; continue; }
      break;
    }
    const owner = this.io.state();
    const request = this.begin(owner).then(result => {
      if (this.current(result.stamp, owner.epoch)) {
        void this.io.refresh().catch(error => this.io.log('status_refresh_failed', { message: String(error) }));
      }
      return result;
    }).finally(() => { if (this.starting === request) this.starting = undefined; });
    this.starting = request;
    return request;
  }

  private decide(stage: keyof typeof startStages, stamp: State<T>, facts: {
    occupied?: boolean; healthy?: boolean; entry?: boolean; elapsed?: number;
  } = {}) {
    const { state, current, same } = this.ownership(stamp);
    return starts[generationRules().galleryLifecycleStart(startStages[stage],
      current, same, +this.io.alive(state.owner),
      +!!facts.healthy, +!!facts.occupied, +!!facts.entry, facts.elapsed ?? 0)];
  }

  private async begin(stamp: State<T>): Promise<Settlement<T>> {
    const io = this.io;
    const { port, host } = io;
    const result = this.decide('listener', stamp, { healthy: await io.healthy(false) });
    switch (result) {
      case 'cancel': return this.canceled();
      case 'running': return this.report(result, 'Gallery bridge already running', stamp.owner);
      case 'unhealthy':
        io.log('unhealthy_tracked_process_detected', { pid: stamp.owner?.pid ?? null, host, port });
        return this.report(result, 'Gallery bridge process is running but health check failed; using fallback until it responds', stamp.owner);
      case 'external':
        io.log('external_process_detected', { host, port, url: io.workspace });
        return this.report(result, 'Gallery bridge already running (external process)');
    }
    const pids = await io.listeners();
    const portAction = this.decide('port', stamp, { occupied: pids.length !== 0 });
    if (portAction === 'occupied') {
      io.log('unowned_port_listener_preserved', { port, pids });
      return this.report(portAction, 'Gallery bridge port ' + port + ' belongs to another process. Choose a different UMBRA_GALLERY_PORT.');
    }
    if (portAction !== 'stat') return this.canceled();
    const next = this.decide('file', stamp, { entry: await io.hasEntry() });
    if (next === 'missing') return this.report(next, 'Gallery bridge entry not found: ' + io.entry);
    if (next !== 'spawn') return this.canceled();

    let child: T | undefined;
    try {
      child = io.launch();
      const started = io.now();
      const launched = { ...io.state(), epoch: stamp.epoch, owner: child };
      while (true) {
        let action = this.decide('poll', launched);
        if (action === 'probe') {
          const healthy = await io.healthy(false);
          action = this.decide('response', launched, { healthy, elapsed: io.now() - started });
        }
        if (action === 'cancel') return this.canceled();
        if (action === 'ready') return this.report(action, 'Gallery bridge started', child);
        if (action === 'timeout') {
          return this.report(action, 'Gallery bridge process started but did not become ready before the readiness check completed', child);
        }
        if (action === 'exited') {
          return this.report(action, child.exitCode == null ? 'Gallery bridge did not become ready in time'
            : 'Gallery bridge exited with code ' + child.exitCode, io.state().owner === child ? child : null);
        }
        await io.sleep(bridgeTime('readiness'));
      }
    } catch (error: any) {
      if (child) this.releaseDead(child);
      const message = String(error?.message || 'Failed to start gallery bridge');
      io.log('start_failed', { message, stack: error?.stack });
      return this.report('failed', message);
    }
  }

  private releaseDead(child: T | null) {
    const action = generationRules().galleryLifecycleCleanup(2, +(this.io.state().owner === child),
      +this.io.alive(child), 0, 0, 0);
    if (cleanup[action] === 'release') this.io.release();
  }

  // Manual Stop, shutdown and self-heal share one pipe drain per child.
  stopChild(child: T | null): Promise<boolean> {
    const pending = child ? this.drains.get(child) : undefined;
    const action = cleanup[generationRules().galleryLifecycleCleanup(0,
      +(this.io.state().owner === child), +this.io.alive(child), +!!pending, +!!child?.stdin?.writable, 0)];
    if (!child || action === 'done') return Promise.resolve(true);
    if (action === 'changed') return Promise.resolve(false);
    if (action === 'join') return pending!;
    const request = this.drain(child, action === 'drain').finally(() => this.drains.delete(child));
    this.drains.set(child, request);
    return request;
  }

  private async drain(child: T, graceful: boolean) {
    const io = this.io;
    const current = () => io.state().owner === child;
    if (graceful) {
      try { child.stdin!.end('Q'); }
      catch { graceful = false; }
    }
    const started = io.now();
    while (true) {
      const command = generationRules().galleryLifecycleCleanup(1, +current(), +io.alive(child),
        0, +graceful, io.now() - started);
      const action = cleanup[command];
      if (action === 'done') return true;
      if (action === 'changed') return false;
      if (action === 'terminate') return io.terminate(child, current);
      await io.sleep(command);
    }
  }

  stop() {
    const action = this.intent('stop', this.io.state());
    this.io.onStop();
    this.starting = undefined;
    this.restart = undefined;
    if (action === 'joinStop') return this.stopping!;
    const request = this.finish(this.io.state().owner)
      .finally(() => { if (this.stopping === request) this.stopping = undefined; });
    this.stopping = request;
    return request;
  }

  private async finish(child: T | null) {
    const io = this.io;
    const { port } = io;
    const trackedPid = child?.pid ?? null;
    let hadRunning = await io.healthy(false);
    io.log('stop_requested', { trackedPid, port, hadRunning, uptimeMs: io.uptime() });
    io.snapshot('before_stop', child, { port, hadRunning });
    hadRunning ||= io.alive(child);
    const stopped = await this.stopChild(child);
    this.releaseDead(child);
    const stillHealthy = await io.healthy(true);
    const owner = io.state().owner;
    const processStillRunning = io.alive(owner);
    io.log('stop_completed', { trackedPid, port, hadRunning, stopped, processStillRunning, stillHealthy });
    const { report } = this.report('stopped', 'Failed to fully stop Gallery bridge', processStillRunning ? owner : null,
      { alive: processStillRunning, healthy: stillHealthy, stopped, had: hadRunning });
    await io.refresh();
    return report;
  }

  private checkRecovery(stage: keyof typeof recoveryStages, stamp: State<T>, pid: number | null, healthy = false) {
    const { state, current, same, released, active } = this.ownership(stamp, stamp.epoch, pid);
    return recovery[generationRules().galleryLifecycleRecovery(recoveryStages[stage], +this.io.enabled,
      active, current, same, released, +this.recovering,
      this.lastRestart === undefined ? Infinity : this.io.now() - this.lastRestart,
      +this.io.alive(state.owner), +healthy, +!!this.starting)];
  }

  schedule(reason: string, expectedPid = this.io.state().owner?.pid ?? null, failures = 0) {
    const stamp = this.io.state();
    const action = this.checkRecovery('schedule', stamp, expectedPid);
    if (action === 'suppressed') this.io.suppressed(reason, 'self_heal_request');
    if (action !== 'recover') return;
    this.io.log('self_heal_scheduled', {
      reason, trackedPid: stamp.owner?.pid ?? null, expectedPid, failureCount: failures,
    });
    this.lastRestart = this.io.now();
    const request = Promise.resolve().then(() => this.recover(stamp, reason, expectedPid))
      .catch(error => this.io.log('self_heal_restart_failed', { reason, success: false, error: String(error) }))
      .finally(() => { if (this.restart === request) this.restart = undefined; });
    this.restart = request;
    return request;
  }

  private async recover(stamp: State<T>, reason: string, expectedPid: number | null) {
    const io = this.io;
    const { port } = io;
    const next = (stage: keyof typeof recoveryStages, healthy = false) => {
      const action = this.checkRecovery(stage, stamp, expectedPid, healthy);
      const currentPid = io.state().owner?.pid ?? null;
      if (action === 'stale' || action === 'skip') {
        io.log(action === 'stale' ? 'stale_self_heal_ignored' : 'self_heal_cancelled_by_stop',
          { reason, expectedPid, currentPid, port });
      }
      if (action === 'failed') io.log('self_heal_stop_failed', { reason, trackedPid: currentPid, port });
      return action;
    };

    let action = next('prior');
    while (action === 'wait') {
      await this.starting!.catch(() => undefined);
      action = next('prior');
    }
    const proc = io.state().owner;
    const trackedPid = proc?.pid ?? null;
    if (action === 'probe') action = next('verified', await io.healthy(true));
    if (action !== 'stop' && action !== 'listeners') return;
    io.log('self_heal_restart_started', { reason, trackedPid, expectedPid, port });
    if (action === 'stop') {
      io.snapshot('before_self_heal_restart', proc, { reason, port });
      await this.stopChild(proc);
      if (next('drained') !== 'listeners') return;
    }
    const pids = (await io.listeners()).filter(pid => pid !== trackedPid);
    if (next('inspected') !== 'start') return;
    if (pids.length) io.log('self_heal_unowned_port_listener_preserved', { reason, port, trackedPid, pids });
    io.release();
    io.onRestart();
    const { report: result, stamp: finished } = await this.admit(io.state(), true);
    if (!this.current(finished, stamp.epoch)) return;
    io.log(result.success ? 'self_heal_restart_completed' : 'self_heal_restart_failed', {
      reason, preservedPortPids: pids, success: result.success, message: result.message,
      error: result.error, pid: result.pid ?? null, healthy: result.healthy,
    });
  }
}
