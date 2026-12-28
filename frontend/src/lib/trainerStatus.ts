import { useEffect, useSyncExternalStore } from 'react';
import { isUmbraRemoteClient } from '../utils/hostOnly';

interface Status {
  installed: boolean;
  running: boolean;
  healthy: boolean;
  url: string;
}

export interface AIToolkitStatus extends Status {
  detected: boolean;
  path: string;
  uiPath: string;
  port: number;
  pid: number | null;
  uptime: number;
  ownership: string;
  nodeAvailable: boolean;
  nodeVersion: string;
  uiDependenciesInstalled: boolean;
  datasetsPath: string;
  datasetsShared: boolean;
  datasetsVerification: 'shared' | 'different' | 'unverified';
}

export interface FizgigStatus extends Status {
  ready: boolean;
  canStop: boolean;
  error: string;
  owned?: boolean;
  ownershipVerified?: boolean;
}

interface Sample<T> {
  value: T | null;
  error: string;
  checked: number;
}

// One read in flight and one timer per trainer. Every mounted view can
// request its own interval. Only the shortest active interval is scheduled.
class TrainerStatus<T extends Status> {
  private sample: Sample<T> = { value: null, error: '', checked: 0 };
  private listeners = new Set<() => void>();
  private periods = new Map<symbol, number>();
  private timer = 0;
  private pending: Promise<T> | null = null;
  private controller: AbortController | null = null;

  constructor(private service: 'ai-toolkit' | 'fizgig', private name: string) {}

  snapshot = () => this.sample;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private schedule = (initialDelay?: number) => {
    window.clearTimeout(this.timer);
    if (!this.periods.size || document.hidden || this.pending) return;
    const interval = Math.min(...this.periods.values());
    const elapsed = Date.now() - this.sample.checked;
    const wait = initialDelay !== undefined && elapsed >= 500 ? initialDelay : Math.max(0, interval - elapsed);
    this.timer = window.setTimeout(() => { void this.refresh().catch(() => {}); }, wait);
  };

  private visibility = () => this.schedule(0);

  watch(period: number, initialDelay: number) {
    if (!period || (this.service === 'fizgig' && isUmbraRemoteClient())) return;
    const id = Symbol();
    if (!this.periods.size) document.addEventListener('visibilitychange', this.visibility);
    this.periods.set(id, period);
    this.schedule(period <= 5000 || !this.sample.checked ? initialDelay : undefined);
    return () => {
      this.periods.delete(id);
      if (!this.periods.size) document.removeEventListener('visibilitychange', this.visibility);
      this.schedule();
    };
  }

  private async read(controller: AbortController): Promise<T> {
    if (this.service === 'fizgig' && isUmbraRemoteClient()) throw new Error('Fizgig is managed on the host.');
    try {
      const response = await fetch('/api/data-forge/' + this.service + '/status', {
        cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
      });
      if (!response.ok) throw new Error();
      const data = await response.json();
      controller.signal.throwIfAborted();
      if (typeof data?.installed !== 'boolean' || typeof data.running !== 'boolean' ||
          typeof data.healthy !== 'boolean' || (data.healthy && typeof data.url !== 'string')) throw new Error();
      this.sample = { value: data, error: '', checked: Date.now() };
      return data;
    } catch {
      controller.signal.throwIfAborted();
      const error = 'Could not check ' + this.name + '. Retry status.';
      this.sample = { ...this.sample, error, checked: Date.now() };
      throw new Error(error);
    }
  }

  refresh(): Promise<T> {
    if (this.pending) return this.pending;
    window.clearTimeout(this.timer);
    const controller = this.controller = new AbortController();
    this.pending = this.read(controller).finally(() => {
      if (this.controller !== controller) return;
      this.controller = null;
      this.pending = null;
      this.schedule();
      for (const update of this.listeners) update();
    });
    return this.pending;
  }

  afterAction() {
    // Don't let a slow pre-action read overwrite the confirmed launch/stop.
    this.controller?.abort();
    this.pending = null;
    return this.refresh();
  }
}

export const aiToolkit = new TrainerStatus<AIToolkitStatus>('ai-toolkit', 'AI Toolkit');
export const fizgigTrainer = new TrainerStatus<FizgigStatus>('fizgig', 'Fizgig');

export function useTrainerStatus<T extends Status>(feed: TrainerStatus<T>, period: number, initialDelay = 0) {
  const sample = useSyncExternalStore(feed.subscribe, feed.snapshot);
  useEffect(() => feed.watch(period, initialDelay), [feed, period, initialDelay]);
  return sample;
}
