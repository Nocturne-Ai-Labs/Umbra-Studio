import { resolve } from 'node:path';
import { runBlood, withFileStream } from '../../backend/native/BloodSession.ts';

// A dedicated pipe pins the native staging file until the final page.
// A materialization failure retires the pipe before another save can use it.
export function writeCollectionCheckpoint(destination, total, pages) {
  return withFileStream('worker-write', async lane => {
    const send = request => runBlood('worker-write', request, { lane });
    let offset = await send({ path: resolve(destination), csvRows: total, offset: 0, content: '', last: false });
    for (const page of pages) {
      if (offset !== page.count) throw new Error('Unexpected CSV checkpoint position.');
      offset = await send(page);
    }
    if (typeof offset !== 'boolean') throw new Error('Incomplete CSV checkpoint.');
  });
}
