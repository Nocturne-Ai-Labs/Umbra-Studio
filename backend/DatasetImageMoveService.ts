import * as fs from 'node:fs/promises';
import { resolve } from 'node:path';
import { runBlood, withFileStream } from './native/BloodSession';

type Operations = Pick<typeof fs, 'link' | 'unlink'>;
type Frame = true | { fold: string[] } | { link: string; target: string } | { unlink: string }
  | { ready: unknown } | { bytes: string } | { verifying: true };

// The concept locks belong to the route. One Blood lane owns the plan,
// receipts and rollback. No image or caption bytes cross the pipe.
export async function moveDatasetImages(fromPath: string, toPath: string, filenames: unknown, operations?: Operations): Promise<number> {
  if (!Array.isArray(filenames) || !filenames.length || filenames.some(name => typeof name !== 'string')) {
    throw new Error('Select images to move.');
  }
  const names = [...filenames] as string[];
  const [source, destination] = await Promise.all([fs.realpath(resolve(fromPath)), fs.realpath(resolve(toPath))]);
  if (process.platform === 'win32' ? source.toLowerCase() === destination.toLowerCase() : source === destination) {
    throw new Error('Select a different destination concept.');
  }

  return withFileStream('dataset-move-stream', async lane => {
    const send = (body: object) => runBlood<Frame>('dataset-move-stream', body, { lane, timeoutMs: 120_000 });
    const folds: Array<{ text: string; lower: string }> = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      let frame = await send({ source, destination, names, folds, hooks: !!operations });
      while (frame !== true) {
        if ('fold' in frame) {
          for (const text of new Set(frame.fold)) folds.push({ text, lower: text.toLowerCase() });
          break;
        }
        let reply: object = { next: true };
        try {
          if ('link' in frame) await (operations ?? fs).link(frame.link, frame.target);
          else if ('unlink' in frame && operations) await operations.unlink(frame.unlink);
          else if (!('bytes' in frame || 'ready' in frame || 'verifying' in frame)) {
            throw new Error('Unexpected dataset move event');
          }
        } catch (error) {
          // Return OS failures to the worker so it can restore earlier entries.
          const issue = error as NodeJS.ErrnoException;
          reply = { code: issue?.code || 'io', message: issue?.message || 'Dataset move failed' };
        }
        frame = await send(reply);
      }
      if (frame === true) return names.length;
    }
    throw new Error('Dataset folders are changing. Refresh before retrying the move.');
  });
}
