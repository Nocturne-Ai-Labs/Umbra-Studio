import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { GalleryWorkQueue } from '../gallery/GalleryWorkQueue';
import { mediaFileRevision } from './mediaFileRevision';
import { mediaBudget, mediaQueue, verifyMediaSource } from './native/MediaWorkers';
import { runFfprobe } from './FfmpegPreviewProcess';

export class VideoMetadataProbe {
  private queue?: GalleryWorkQueue;

  constructor(private readonly runProbe = runFfprobe) {}

  async read(filePath: string): Promise<Buffer | null> {
    const path = resolve(filePath);
    const revision = mediaFileRevision(await stat(path));
    this.queue ??= new GalleryWorkQueue(...mediaQueue('ffprobe'));
    return this.queue.run(JSON.stringify([path, revision]), async () => {
      await verifyMediaSource(path, revision, 'ffprobe', 'before');
      const output = await this.runProbe([
        '-v', 'error', '-threads', '1', '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height:format_tags', '-of', 'json', path,
      ], mediaBudget('ffprobe'));
      await verifyMediaSource(path, revision, 'ffprobe', 'after');
      return output;
    });
  }
}

const sharedProbe = new VideoMetadataProbe();

export function probeVideoMetadata(filePath: string): Promise<Buffer | null> {
  return sharedProbe.read(filePath);
}
