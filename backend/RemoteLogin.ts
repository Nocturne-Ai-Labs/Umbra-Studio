import { pbkdf2 } from 'node:crypto';
import { generationRules } from './native/GenerationRules';

export function deriveRemotePassword(password: string, salt: string, iterations: number): Promise<string> {
  return new Promise((resolve, reject) => {
    pbkdf2(password, salt, iterations, 32, 'sha256', (error, hash) => {
      if (error) reject(error);
      else resolve(hash.toString('hex'));
    });
  });
}

type Window = { count: number; resetAt: number };
type Identity = { username: string; salt: string; iterations: number; passwordHash: string };

export class RemoteLogin {
  private readonly clients = new Map<string, Window>();
  private readonly sockets = new Map<string, Window>();
  private pending = 0;
  private tail = Promise.resolve();

  // Windows do not slide. New windows are always appended, so ordinarily
  // only expired entries are visited. Check the requested key as well
  // when the wall clock moves backwards and expiry order can change.
  private active(map: Map<string, Window>, key: string, now: number) {
    for (const [id, entry] of map) {
      if (entry.resetAt > now) break;
      map.delete(id);
    }
    const entry = map.get(key);
    if (entry && entry.resetAt <= now) map.delete(key);
    else return entry;
  }

  retry(client: string, socket: string, now = Date.now()) {
    const a = this.active(this.clients, client, now);
    const b = this.active(this.sockets, socket, now);
    return generationRules().remoteRetry(a?.count ?? 0, (a?.resetAt ?? now) - now,
      b?.count ?? 0, (b?.resetAt ?? now) - now);
  }

  failure(client: string, socket: string, now = Date.now()) {
    for (const [map, key] of [[this.clients, client], [this.sockets, socket]] as const) {
      const old = this.active(map, key, now);
      map.set(key, { count: (old?.count ?? 0) + 1, resetAt: generationRules().remoteWindow(now, old?.resetAt ?? now) });
    }
  }

  success(client: string) {
    this.clients.delete(client);
  }

  run<T>(setup: boolean, signal: AbortSignal, work: () => Promise<T>, unavailable: (aborted: boolean) => T): Promise<T> {
    const decision = generationRules().remoteQueue(this.pending, +setup, +signal.aborted);
    if (decision) return Promise.resolve(unavailable(decision === 2));
    this.pending++;
    const result = this.tail.then(() => signal.aborted ? unavailable(true) : work());
    const release = () => { this.pending--; };
    this.tail = result.then(release, release);
    return result;
  }

  claim(stopped: boolean, enabled: boolean, initial: Identity, current: Identity | null, username: string,
    candidate: string, equal: (left: string, right: string) => boolean) {
    const unchanged = current !== null && current.username === initial.username && current.salt === initial.salt
      && current.iterations === initial.iterations && equal(current.passwordHash, initial.passwordHash);
    const result = generationRules().remoteClaim(+stopped, +enabled, +unchanged, +(username === initial.username),
      +equal(candidate, initial.passwordHash));
    return (['accepted', 'canceled', 'changed', 'username_mismatch', 'password_mismatch'] as const)[result] ?? 'changed';
  }
}
