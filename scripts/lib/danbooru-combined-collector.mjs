import { collectRows, chunks, publicationRows } from './danbooru-native.mjs';
import { createCombinedProgress } from './danbooru-collection-progress.mjs';

// Keep discovery and attribute sampling in one bounded stream. Only completed
// character records are published; interrupted discovery can be replayed safely.
export function createCombinedCollector(options) {
  const progress = createCombinedProgress(options.initialRows ?? [], false);
  const { accept, finish } = runCombined(options, progress, () => progress.rows.size);
  return { accept, finish: () => finish() };
}

function runCombined({ concurrency, enrich, save, report, onRowComplete, checkpointMs = 5000 }, progress, catalogSize) {
  const { rows } = progress;
  const scheduled = new Set();
  const active = new Set();
  let failure;
  let writes = Promise.resolve();
  const notify = () => report(progress.attributes(catalogSize()));
  const checkpoint = (force = false) => {
    if (!progress.checkpoint(Date.now(), checkpointMs, force)) return writes;
    // A failed publication must not prevent the final recovery checkpoint.
    writes = writes.catch(() => {}).then(async () => save(await publicationRows(rows.values())));
    return writes;
  };
  async function accept(batch) {
    for (const incoming of batch) {
      if (failure) throw failure.error;
      const existing = rows.get(incoming.tag);
      const row = existing ?? incoming;
      if (!existing) rows.set(row.tag, row);
      if (!progress.schedule(row, !existing, scheduled.has(row.tag))) continue;
      while (active.size >= Math.max(1, concurrency)) {
        await Promise.race(active);
        if (failure) throw failure.error;
      }
      scheduled.add(row.tag);
      const task = Promise.resolve().then(async () => {
        const attributes = await enrich(row);
        if (!Array.isArray(attributes)) throw new TypeError('Expected collected character attributes.');
        row.attributes = attributes;
        // With no separate store this row can be published immediately.
        // Otherwise persist the complete payload while keeping the live
        // row hidden from snapshots until the commit acknowledges it.
        row.attributesCollected = !onRowComplete;
        await onRowComplete?.({ ...row, attributesCollected: true });
        row.attributesCollected = true;
        progress.complete(row);
        notify();
        await checkpoint();
      }).catch(error => { failure ??= { error }; }).finally(() => active.delete(task));
      active.add(task);
    }
    notify();
    await checkpoint();
    if (failure) throw failure.error;
  }
  async function finish(returnRows = true) {
    await Promise.all(active);
    notify();
    await checkpoint(true);
    if (failure) throw failure.error;
    // Intermediate flushes already saved the filtered snapshot. Only
    // materialize a second snapshot when it is actually returned.
    if (returnRows) return publicationRows(rows.values());
  }
  return { accept, finish };
}

// Discovery runs in large batches; network sampling begins only after a batch
// is full. The final short batch is also enriched before completion.
export function createBatchedCombinedCollector(options) {
  const batchSize = options.batchSize ?? 50000;
  const progress = createCombinedProgress(options.initialRows ?? [], true, options.batchNumber ?? 1, batchSize);
  const seen = new Set(progress.rows.keys());
  let pending = [];
  const inner = runCombined({ ...options, checkpointMs: options.checkpointMs ?? 60000 }, progress, () => seen.size);
  async function flush() {
    if (!progress.begin(pending.length)) return;
    const batch = pending;
    pending = [];
    const { batchNumber } = progress;
    await options.onBatchStart?.(batch, batchNumber);
    await inner.accept(batch);
    await inner.finish(false);
    await options.onBatchComplete?.(batch, batchNumber);
    progress.committed();
  }
  async function accept(rows) {
    for (const chunk of chunks(rows)) {
      const decisions = await collectRows(chunk, seen, pending.length, batchSize);
      let prior = 0, first = pending.length;
      for (const { index, flush: full } of decisions) {
        const row = chunk[index];
        seen.add(row.tag);
        pending.push(row);
        if (full) {
          progress.discover(index + 1 - prior, pending, first);
          prior = index + 1;
          await flush();
          first = 0;
        }
      }
      progress.discover(chunk.length - prior, pending, first);
    }
    options.report(progress.discovery(seen.size, pending.length));
  }
  async function finish() {
    await flush();
    return inner.finish();
  }
  async function checkpoint() {
    // No new sampling during cancellation. Discovered ordinary tags can still
    // be saved; durable pending records remain available on resume.
    await inner.accept(progress.recovery(pending)).catch(() => {});
    return inner.finish();
  }
  return { accept, finish, checkpoint, flushPending: flush };
}
