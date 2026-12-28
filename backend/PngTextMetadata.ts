import { isUtf8 } from 'node:buffer';
import { crc32, inflateSync } from 'node:zlib';
import { open } from 'node:fs/promises';
import { generationRules } from './native/GenerationRules';
import { MAX_METADATA_TEXT_BYTES } from './native/ImageMetadataRules';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function createInternationalTextChunk(keyword: string, value: string): Buffer {
  const normalizedKeyword = String(keyword || '').trim();
  if (!normalizedKeyword || normalizedKeyword.length > 79 || /[^\x20-\x7e]/.test(normalizedKeyword)) {
    throw new Error('PNG metadata keyword must be 1-79 printable ASCII characters.');
  }
  // Write the final iTXt layout directly. Length excludes the type and
  // CRC, while the CRC covers the type plus data without a second copy.
  const text = String(value ?? '');
  const textStart = 8 + normalizedKeyword.length + 5;
  const payload = Buffer.byteLength(text, 'utf8');
  const chunk = Buffer.allocUnsafe(textStart + payload + 4);
  chunk.writeUInt32BE(chunk.length - 12, 0);
  chunk.write('iTXt', 4, 'ascii');
  chunk.write(normalizedKeyword, 8, 'ascii');
  chunk.fill(0, 8 + normalizedKeyword.length, textStart);
  chunk.write(text, textStart, payload, 'utf8');
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

// Insert the canvas chunks at IHDR in the same order as two prepends.
// Only the small metadata chunks are allocated. Pixel bytes remain views
// on the upload until the asynchronous file write completes.
export function canvasPngParts(png: Buffer, metadata: string, parameters: string): Buffer[] {
  const first = png.readUInt32BE(8);
  const details = createInternationalTextChunk('umbra_inpaint', metadata);
  const settings = createInternationalTextChunk('parameters', parameters);
  const offset = generationRules().canvasExportChunks(png.length, first, details.length);
  if (offset < 0) {
    const split = -offset;
    return [png, details.subarray(0, split), settings, details.subarray(split)];
  }
  return [png.subarray(0, offset), settings, details, png.subarray(offset)];
}

export async function writeCanvasPng(path: string, parts: readonly Buffer[]) {
  const file = await open(path, 'w');
  try {
    for (const part of parts) if (part.length) await file.writeFile(part);
  } finally {
    await file.close();
  }
}

// Only retained text consumes the export budget. Keep the encoded source
// as a view. No caller needs a second copy of its key or decoded strings.
function retainedTextBytes(type: number, data: Buffer, separator: number, remaining: number) {
  let start = separator + 1;
  const mode = generationRules().pngTextHeader(type, separator, data[start] ?? 256, data[start + 1] ?? 256);
  if (mode === -1) throw new Error('Invalid PNG metadata keyword');
  if (mode === -2) throw new Error('Unsupported PNG metadata compression method');
  if (mode < 0) throw new Error('Invalid PNG metadata compression header');
  if (mode & 2) {
    start += 2;
    for (let field = 0; field < 2; field++) {
      const end = data.indexOf(0, start);
      if (end < 0) throw new Error('PNG metadata header is truncated');
      start = end + 1;
    }
  } else if (mode & 1) start++;
  let payload = data.subarray(start);
  if (mode & 1) {
    const options = { maxOutputLength: Math.max(1, remaining), info: true };
    const result = inflateSync(payload, options) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
    if (result.engine.bytesWritten !== payload.length) throw new Error('PNG metadata compression contains trailing data');
    payload = result.buffer;
  }
  if (payload.length > remaining) throw new Error('PNG metadata exceeds the decoded read limit');
  if ((mode & 2) && !isUtf8(payload)) throw new TypeError('The encoded data was not valid for encoding utf-8');
  return payload.length;
}

// Scan once and retain slices of the source. An export may replace several
// fields, but the pixels are copied only once, when the output is assembled.
export function replacePngMetadata(input: Buffer, fields: ReadonlyMap<string,string>, exporting = false): Buffer {
  if (!fields.size) return input;
  if (!input.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    throw new Error(exporting ? 'Invalid PNG export signature' : 'The selected file is not a PNG image.');
  }
  const rules = generationRules();
  let wire = 0, decoded = 0;
  const allowance = () => {
    const left = rules.pngAllowance(wire, decoded, MAX_METADATA_TEXT_BYTES);
    if (left < 0) throw new Error('PNG metadata exceeds the export limit');
    return left;
  };
  if (exporting) {
    for (const [key, value] of fields) {
      const bytes = Buffer.byteLength(value);
      wire += Buffer.byteLength(key) + 5 + bytes;
      decoded += bytes;
    }
    allowance();
  }
  const parts: Buffer[] = [];
  let offset = PNG_SIGNATURE.length, start = 0;
  for (let index = 0; ; index++) {
    const available = input.length - offset;
    const length = available >= 12 ? input.readUInt32BE(offset) : 0;
    const type = available >= 12 ? input.readUInt32BE(offset + 4) & 0x7f7f7f7f : 0;
    const record = rules.pngRecord(type, length, available, index, +exporting);
    if (record === 5) throw new Error('PNG export is missing IEND or exceeds the chunk limit');
    if (record === 4) {
      if (exporting) throw new Error('PNG export metadata is truncated');
      throw new Error(available < 12 ? 'PNG is missing its IEND chunk.' : 'PNG metadata is truncated.');
    }
    if (record === 3) throw new Error(exporting && length + 12 > available
      ? 'PNG export metadata is truncated' : 'PNG chunk is too large to process safely.');
    if (record === 2) {
      parts.push(input.subarray(start, offset));
      for (const [key, value] of fields) parts.push(createInternationalTextChunk(key, value));
      parts.push(input.subarray(offset));
      return Buffer.concat(parts);
    }
    const end = offset + 12 + length;
    if (record === 1) {
      const data = input.subarray(offset + 8, end - 4);
      // A valid keyword ends within 80 bytes. Never allocate a string
      // the size of an untrusted chunk just to check a replacement key.
      const separator = data.subarray(0, 80).indexOf(0);
      const key = separator <= 0 ? '' : data.toString('latin1', 0, separator);
      if (fields.has(key)) {
        parts.push(input.subarray(start, offset));
        start = end;
      } else if (exporting) {
        wire += length;
        decoded += retainedTextBytes(type, data, separator, allowance());
      }
    }
    offset = end;
  }
}
