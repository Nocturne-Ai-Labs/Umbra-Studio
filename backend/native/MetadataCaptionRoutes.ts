import { randomUUID } from 'node:crypto';
import { mkdir, open, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { captionOptions } from './CaptionRules';
import { captionFileIssue, captionFormat, captionSuffix, captionUploadLimit, type createCaptionRuntime } from './CaptionRuntime';
import { generationRules } from './GenerationRules';
import { captionModelKind, captionResultIssue, captionTaggerSettings } from './MetadataCaption';

type Kind = 'natural' | 'tag';
type Host = Pick<ReturnType<typeof createCaptionRuntime>, 'tag' | 'caption'> & {
  user: string;
  root: string;
  resolvePath(path: string, options: { allowOutsideRoot: boolean }): { fullPath: string } | null;
  isAbsolutePathInput(path: string): boolean;
  json(data: unknown, status?: number): Response;
};
const defaults = { mkdir, open, rm, stat, tmpdir, randomUUID, captionOptions, captionFileIssue };

export function createMetadataCaptionHandler(host: Host, io = defaults) {
  const { json } = host;
  async function run(kind: Kind, source: Parameters<typeof captionOptions>[0], imagePath: string,
    sourcePath: string, sourceName: string) {
    const natural = kind === 'natural';
    const field = (key: string) => typeof source.get === 'function' ? source.get(key) : (source as Record<string, unknown>)[key];
    // Preserve JS Number syntax and the historical blank token value (zero)
    // before applying the shared Blood settings and device normalization.
    const deviceName = natural ? String(field('device') || '').trim().toLowerCase() : '';
    const options = await io.captionOptions(natural ? {
      // The settings service accepts short device IDs. Never send an
      // unbounded device field to it, even when the request is multipart.
      naturalDevice: deviceName.length <= 4 ? deviceName : '',
      naturalMaxNewTokens: Number(String(field('maxNewTokens') ?? '').trim()),
    } : source);
    const modelRepo = natural
      ? String(field('modelRepo') || '').trim() || options.naturalModelRepo
      : options.modelRepo;
    const { metadataCaptionInput } = generationRules();
    const flags = +natural | (captionModelKind(modelRepo) << 1);
    let action = metadataCaptionInput(3, flags, 0);
    if (action === 3) {
      const issue = await io.captionFileIssue(imagePath, sourcePath || imagePath, kind);
      action = metadataCaptionInput(3, flags | 8 | (+!!issue << 4), 0);
      if (action === 4 && issue) return json(issue.body, issue.status);
    }
    const origin = { success: true, sourcePath: sourcePath || sourceName, name: sourceName || basename(imagePath) };
    if (action === 2) {
      const { naturalDevice: device, naturalMaxNewTokens: maxNewTokens } = options;
      const reply = await host.caption({ imagePaths: [imagePath], modelRepo, device, maxNewTokens });
      const row = Array.isArray(reply?.results) ? reply.results[0] : null;
      const caption = row?.success ? String(row.caption || '').trim() : '';
      if (captionResultIssue(2, +!!row?.success | (+!!caption << 1))) {
        return json({ error: String(row?.error || 'Natural caption result was missing') }, 500);
      }
      return json({ ...origin, modelRepo, device: String(reply?.device || device), maxNewTokens, caption });
    }
    if (action === 1) {
      const result = await host.tag({ imagePath, ...captionTaggerSettings(options) });
      if (captionResultIssue(1, +(typeof result === 'object') | (+!!result?.error << 1))) {
        return json({ error: String(result.error), details: result.traceback || null }, 500);
      }
      return json({ ...origin, ...result });
    }
    return json({ error: natural ? 'Unsupported natural caption model: ' + modelRepo : 'Unsupported tagger model.' }, 400);
  }

  return async (req: Request, kind: Kind) => {
    try {
      const { metadataCaptionInput } = generationRules();
      if (!req.headers.get('content-type')?.includes('multipart/form-data')) {
        const body = await req.json() as Record<string, unknown>;
        const raw = String(body.path || '').trim();
        const resolved = raw && host.resolvePath(raw, { allowOutsideRoot: true })?.fullPath;
        const flags = +!!raw | (+!!resolved << 1) | (+(!!raw && !resolved && host.isAbsolutePathInput(raw)) << 2);
        let path: string;
        switch (metadataCaptionInput(0, flags, 0)) {
          case 1: path = resolved!; break;
          case 2: path = raw; break;
          case 3:
            path = join(host.user, raw);
            if (!await io.stat(path).catch(() => null)) path = join(host.root, raw);
            break;
          default: return json({ error: 'Path required' }, 400);
        }
        return await run(kind, body, path, raw, basename(raw));
      }

      const form = await req.formData();
      const blob = form.get('image');
      const file = blob instanceof Blob ? blob : null;
      const admission = metadataCaptionInput(1, +!!file, file?.size ?? 0);
      if (!file) return json({ error: 'Image file required' }, admission);
      const tooLarge = 'Upload is too large. Max ' + (captionUploadLimit / 1024 / 1024) + ' MB.';
      if (admission === 413) return json({ error: tooLarge, size: file.size }, 413);
      const name = String((file as File).name || '').trim() || 'upload.png';
      const buffer = Buffer.from(await file.arrayBuffer());
      const check = metadataCaptionInput(2, +!!captionFormat(buffer), buffer.length);
      if (check === 413) return json({ error: tooLarge, size: buffer.length }, 400);
      if (check !== 1) return json(kind === 'natural'
        ? { error: 'Natural captioning could not identify this upload as an image.' }
        : { error: 'Waifu tagger could not read this upload as an image. Drop the original image file or use a saved file path.',
          name, size: buffer.length }, 400);

      const directory = join(io.tmpdir(), kind === 'natural' ? 'umbra-natural-captioner' : 'umbra-waifu-tagger');
      await io.mkdir(directory, { recursive: true });
      const path = join(directory, Date.now() + '-' + io.randomUUID() + captionSuffix(name));
      // A rejected upload never creates a file. Exclusive creation grants
      // cleanup ownership only after open succeeds, even on a partial write.
      const handle = await io.open(path, 'wx', 0o600);
      try {
        try { await handle.writeFile(buffer); }
        finally { await handle.close(); }
        return await run(kind, form, path, '', name);
      } finally { await io.rm(path, { force: true }).catch(() => undefined); }
    } catch (error: any) {
      return json({ error: error?.message || (kind === 'natural' ? 'Failed to caption image' : 'Failed to tag image') }, 500);
    }
  };
}
