export type BooruTransferRules = {
  booruTarget(ptr: number, length: number, web: number, credentials: number, customPort: number): number;
  booruExchange(original: number, status: number, hop: number, next: number, aborted: number): number;
  booruHeader(ptr: number, length: number, field: number): number;
  booruStream(phase: number, accepted: number, body: number, encoded: number, bytes: number, declared: number, aborted: number): number;
  booruDeadline(original: number): number;
};
