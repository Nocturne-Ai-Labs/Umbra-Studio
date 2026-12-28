export type TransferRules = {
  modelTransferProgress(active: number, total: number, completed: number, nextTotal: number, next: number): number;
  modelTransferUnits(announced: number, reported: number, items: number): number;
  modelTransferFailures(running: number, requested: number, successful: number): number;
  galleryJobRetention(timer: number, owner: number, running: number, finished: number, now: number, ttl: number): number;
  galleryJobPercent(completed: number, total: number): number;
  galleryProgressGate(closed: number, owner: number, running: number, mutable: number,
    phase: number, units: number, stamp: number): 0 | 1;
  transferProgress(progress: number, read: number, total: number): number;
  transferWindow(count: number, incoming: number): number;
  transferEvent(pending: number, bytes: number, size: number, cancel: number, blocked: number): 0 | 1 | 2 | 3;
  transferResponse(booru: number, ok: number, accepted: number, body: number, declared: number): 0 | 1 | 2 | 3;
  transferPublish(committed: number, durable: number, copying: number, target: number): 0 | 1 | 2;
  booruDestination(media: number, replace: number, source: number, sameMedia: number, sameSource: number): -4 | -3 | -2 | -1 | 1 | 2 | 3;
  booruSource(named: number, saved: number, matching: number, usable: number, refresh: number, malformed: number): -2 | -1 | 1 | 2 | 3;
  booruProviderAt(index: number, preferred: number, count: number): number;
  booruVerify(ptr: number, length: number, format: number): 0 | 1 | 2;
};
