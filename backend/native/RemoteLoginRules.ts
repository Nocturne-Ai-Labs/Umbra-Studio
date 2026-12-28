export interface RemoteLoginRules {
  remoteRetry(client: number, clientLeft: number, socket: number, socketLeft: number): number;
  remoteWindow(now: number, resetAt: number): number;
  remoteQueue(pending: number, setup: number, aborted: number): number;
  remoteClaim(stopped: number, enabled: number, unchanged: number, username: number, password: number): number;
}
