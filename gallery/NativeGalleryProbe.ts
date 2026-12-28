import { mediaFileRevision } from '../backend/mediaFileRevision';
import { metadataFileRevision } from '../backend/metadataFileRevision';
import { runBlood } from '../backend/native/BloodSession';
import { galleryMediaStats } from '../backend/native/GalleryHandlers';

type ProbeStat = { size: number; ino: number; birthtimeMs: number; ctimeMs: number; mtimeMs: number };
type ProbeRow = { source: ProbeStat; parser: string; sidecar: ProbeStat | null; retrySidecar: boolean };

// Inputs have passed the caller's root authorization. Keep the JS number
// formatter shared with thumbnail and metadata readers for exact cache keys.
export async function probeGalleryFiles(paths: string[], lane: 'index' | 'page', signal?: AbortSignal) {
  signal?.throwIfAborted();
  const rows = await runBlood<(ProbeRow | null)[]>('gallery-probe', { paths }, { lane });
  signal?.throwIfAborted();
  if (rows.length !== paths.length) throw new Error('Incomplete Gallery probe');
  const output: (ReturnType<typeof galleryMediaStats> & { revision: string; metadataRevision: string } | null)[] = [];
  for (const [index, row] of rows.entries()) {
    if (!row) {
      output.push(null);
      continue;
    }
    const revision = mediaFileRevision(row.source);
    let metadataRevision = revision;
    if (row.retrySidecar) {
      metadataRevision = await metadataFileRevision(paths[index], revision).catch(() => '');
      signal?.throwIfAborted();
    } else if (row.parser) {
      metadataRevision = JSON.stringify([row.parser, revision, row.sidecar ? mediaFileRevision(row.sidecar) : null]);
    }
    output.push({ ...galleryMediaStats(row.source), revision, metadataRevision });
  }
  return output;
}
