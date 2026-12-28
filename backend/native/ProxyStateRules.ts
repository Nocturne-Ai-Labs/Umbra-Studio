export type ProxyStateRules = {
  proxyTargetStep(event: number, value: number, a: number, b: number, c: number, d: number): number;
  proxyHttpHeader(ptr: number, size: number, response: number, local: number): number;
  proxyHttpStep(event: number, local: number, official: number, read: number, aborted: number, same: number): number;
  proxyTransferStep(event: number, bytes: number, limit: number, owned: number, aborted: number, done: number): number;
};
