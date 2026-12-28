import { mediaCancelStep, pruneMediaCancellations } from './native/MediaLease';

/** A bounded cancel capability is bound to the submitting session. */
export class UmbraUiMediaToolCancellation {
  private readonly active = new Map<string, AbortController>();
  private readonly canceled = new Map<string, number>();
  private earliest = Infinity;

  static validId(value: string): boolean {
    return mediaCancelStep('validate', value) === 'admit';
  }

  private request(event: 'register' | 'cancel', id: string, owner: string, aborted = false) {
    // Avoid constructing an unbounded key for a malformed request. Blood
    // validates the version, variant, separators and every hex digit.
    const key = typeof id === 'string' && id.length === 36 ? `${owner}\0${id.toLowerCase()}` : '';
    const now = Date.now();
    const decide = () => mediaCancelStep(event, id, this.active.has(key), now, this.earliest,
      this.canceled.size, this.active.size, this.canceled.has(key), aborted);
    let action = decide();
    if (action === 'prune') {
      this.earliest = pruneMediaCancellations(this.canceled, now);
      action = decide();
    }
    switch (action) {
      case 'duplicate': throw new Error('This media request is already running.');
      case 'full': throw new Error('Too many media requests are running.');
      case 'admit': case 'abort': return { key, abort: action === 'abort' };
      case 'evict': case 'remember': {
        if (action === 'evict') this.canceled.delete(this.canceled.keys().next().value!);
        this.canceled.set(key, now);
        // A refresh can leave an earlier conservative bound until the next
        // sweep. It must not move the entry to the back of the map.
        this.earliest = Math.min(this.earliest, now);
        return { key, abort: true };
      }
      default: throw new Error('Invalid media cancel ID.');
    }
  }

  register(id: string, owner: string, requestSignal: AbortSignal): { signal: AbortSignal; release: () => void } {
    const { key, abort } = this.request('register', id, owner, requestSignal.aborted);
    const controller = new AbortController();
    const disconnect = () => controller.abort(requestSignal.reason);
    if (abort) controller.abort(new DOMException('Media processing canceled.', 'AbortError'));
    else requestSignal.addEventListener('abort', disconnect, { once: true });
    this.active.set(key, controller);
    return {
      signal: controller.signal,
      release: () => {
        const owns = this.active.get(key) === controller;
        if (mediaCancelStep('release', '', owns) !== 'release') return;
        if (!abort) requestSignal.removeEventListener('abort', disconnect);
        this.active.delete(key);
      },
    };
  }

  cancel(id: string, owner: string): void {
    const { key } = this.request('cancel', id, owner);
    this.active.get(key)?.abort(new DOMException('Media processing canceled.', 'AbortError'));
  }
}
