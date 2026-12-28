export interface ProxyRules {
  proxyPath(ptr: number, length: number): number;
  proxyStatic(ptr: number, length: number, directory: number): number;
  proxyBody(ptr: number, length: number, local: number, path: number, head: number, status: number, bytes: number): number;
  proxyGzip(ptr: number, length: number, bytes: number): number;
  proxyQueue(count: number, bytes: number, added: number): number;
  proxyDeadline(read: number, stage: number): number;
  proxyRetry(status: number): number;
  proxyRoute(ptr: number, length: number, local: number, get: number, upgrade: number): number;
  proxyCookie(ptr: number, length: number, mode: number, scope: number): number;
}
