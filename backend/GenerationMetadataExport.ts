import { Readable } from 'node:stream';
import type { ImageMetadata } from './MetadataParser';
import { createJpegGenerationMetadata, JpegMetadataWireBudget } from './JpegMetadataText';
import { generationRules } from './native/GenerationRules';
import { MAX_METADATA_TEXT_BYTES } from './native/ImageMetadataRules';
import { replacePngMetadata } from './PngTextMetadata';

const structured = ['prompt', 'workflow', 'umbra_api_workflow', 'umbra_power_prompter', 'umbra_inpaint', 'umbra_metadata'] as const;
const labels = ['Steps', 'Sampler', 'Schedule type', 'CFG scale', 'Seed', 'Model', 'Size'];

export function generationMetadataChunks(metadata: ImageMetadata): Record<string, string> {
  const api = generationRules();
  const source = metadata.source_file || metadata.sourceFile;
  const fields = [source, metadata.positive_prompt, metadata.negative_prompt, metadata.model,
    metadata.seed != null, metadata.sampler, metadata.scheduler, metadata.cfg != null, metadata.width, metadata.height];
  let flags = 0;
  for (const [i, key] of structured.entries()) if (metadata[key] !== undefined) flags |= 1 << i;
  for (const [i, value] of fields.entries()) if (value) flags |= 64 << i;
  const plan = api.metadataExport(flags);
  const chunks: Record<string, string> = {};
  let remaining = MAX_METADATA_TEXT_BYTES;
  function append(key: string, value: string) {
    const bytes = Buffer.byteLength(key) + 5 + Buffer.byteLength(value);
    remaining = api.pngAllowance(bytes, bytes, remaining);
    if (remaining < 0) throw new Error('Generation metadata exceeds the export limit');
    chunks[key] = value;
  }
  for (const [i, key] of structured.entries()) if (plan & (1 << i)) append(key, JSON.stringify(metadata[key]));
  if (plan & 64) append('source_file', source!);
  if (plan & 128) {
    const values = [metadata.steps ?? '', metadata.sampler, metadata.scheduler, metadata.cfg, metadata.seed,
      metadata.model, (plan & 16384) ? `${metadata.width}x${metadata.height}` : ''];
    const parts: string[] = [];
    if (plan & 32768) parts.push(metadata.positive_prompt!);
    if (plan & 65536) parts.push('Negative prompt: ' + metadata.negative_prompt);
    parts.push(labels.flatMap((label, i) => plan & (256 << i) ? [label + ': ' + values[i]] : []).join(', '));
    append('parameters', parts.join('\n'));
  }
  return chunks;
}

export function embedPngGenerationMetadata(buffer: Buffer, chunks: Record<string, string>): Buffer {
  return replacePngMetadata(buffer, new Map(Object.entries(chunks)), true);
}

export function embedJpegGenerationMetadata(buffer: Buffer, chunks: Record<string, string>): Buffer {
  if (!Object.keys(chunks).length) return buffer;
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8) throw new Error('Invalid JPEG export signature');
  const parts = [buffer.subarray(0, 2), ...createJpegGenerationMetadata(chunks), buffer.subarray(2)];
  const budget = new JpegMetadataWireBudget();
  for (const part of parts) budget.consume(part);
  budget.finish();
  return Buffer.concat(parts);
}

// Keep the JPEG archive encoder streaming; only metadata is assembled in memory.
export function jpegGenerationMetadataStream(image: Readable, metadata: Promise<ImageMetadata>): Readable {
  // Cancellation can happen before Readable.from enters the generator. Observe
  // metadata rejection immediately and close its encoder on either path.
  void metadata.catch(() => {});
  const output = Readable.from((async function* () {
    try {
      const chunks = generationMetadataChunks(await metadata);
      const segments = Object.keys(chunks).length ? createJpegGenerationMetadata(chunks) : [];
      const budget = segments.length ? new JpegMetadataWireBudget() : null;
      // An encoder may fragment the two-byte SOI marker. Never concatenate
      // the following image block just to read its first byte.
      const signature = Buffer.alloc(2);
      let seen = 0;
      let started = !segments.length;
      for await (const value of image) {
        const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
        if (started) { budget?.consume(bytes); yield bytes; continue; }
        const taken = bytes.copy(signature, seen, 0, 2 - seen);
        seen += taken;
        if (seen < 2) continue;
        if (signature[0] !== 0xff || signature[1] !== 0xd8) throw new Error('Invalid JPEG export signature');
        const rest = bytes.subarray(taken);
        budget?.consume(signature); yield signature;
        for (const segment of segments) { budget?.consume(segment); yield segment; }
        budget?.consume(rest); yield rest;
        started = true;
      }
      if (!started) throw new Error('JPEG export is truncated');
      budget?.finish();
    } finally {
      image.destroy();
    }
  })(), { objectMode: false });
  output.once('close', () => image.destroy());
  return output;
}
