import { generationRules } from './native/GenerationRules';
import { createHash } from 'node:crypto';
import { MAX_METADATA_TEXT_BYTES } from './native/ImageMetadataRules';

const XMP = Buffer.from('http://ns.adobe.com/xap/1.0/\0');
const EXTENDED_XMP = Buffer.from('http://ns.adobe.com/xmp/extension/\0');
const NAMESPACE = 'urn:umbra-studio:generation-metadata:1';
const XML_START = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:umbra="${NAMESPACE}"`;
const XML_END = '</rdf:Description></rdf:RDF></x:xmpmeta>';

// Each stream owns its state. Share only the scratch space during a
// synchronous call so that interleaved exports cannot alter each other.
const WINDOW = 256;
const HEADER = 6 * Uint32Array.BYTES_PER_ELEMENT;
const errors = [
  '', 'Invalid JPEG export signature', 'Invalid JPEG export marker',
  'JPEG export exceeds the marker limit', 'Invalid JPEG export segment length',
  'JPEG metadata exceeds the wire limit', 'JPEG export metadata is truncated',
];
let scratch: number | undefined;

export class JpegMetadataWireBudget {
  private readonly state = new Uint32Array(6);

  consume(bytes: Buffer): void {
    if (!bytes.length || this.state[0] === 7) return;
    const rules = generationRules();
    scratch ??= rules.blood_alloc(HEADER + WINDOW, 8);
    const state = new Uint32Array(rules.memory.buffer, scratch, this.state.length);
    const data = new Uint8Array(rules.memory.buffer, scratch + HEADER, WINDOW);
    state.set(this.state);
    for (let offset = 0; offset < bytes.length && state[0] !== 7;) {
      const available = Math.min(0x40000000, bytes.length - offset);
      const count = Math.min(available, WINDOW);
      data.set(bytes.subarray(offset, offset + count));
      const n = rules.jpegInspect(state.byteOffset, state.length, data.byteOffset, count, available, MAX_METADATA_TEXT_BYTES);
      if (n <= 0 || n > available) throw new Error(errors[-n] || errors[6]);
      offset += n;
    }
    this.state.set(state);
  }

  finish(): void { if (this.state[0] !== 7) throw new Error(errors[6]); }
}

function app1(payload: Buffer): Buffer {
  if (payload.length > 65533) throw new Error('JPEG metadata segment is too large');
  const header = Buffer.from([0xff, 0xe1, 0, 0]);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

// Adobe's ExtendedXMP framing avoids the 64KiB APP1 ceiling without discarding
// a large Power Prompter restore snapshot. MD5 here identifies the XMP packet.
export function createJpegGenerationMetadata(chunks: Record<string, string>): Buffer[] {
  const json = Buffer.from(JSON.stringify(chunks), 'utf8');
  const prefix = `${XML_START}><umbra:chunks>`;
  const suffix = `</umbra:chunks>${XML_END}`;
  const mainPrefix = `${XML_START} xmlns:xmpNote="http://ns.adobe.com/xmp/note/"><xmpNote:HasExtendedXMP>`;
  const mainSuffix = `</xmpNote:HasExtendedXMP>${XML_END}`;
  const portionSize = generationRules().jpegPlan(json.length, Buffer.byteLength(prefix) + Buffer.byteLength(suffix),
    XMP.length, Buffer.byteLength(mainPrefix) + 32 + Buffer.byteLength(mainSuffix), EXTENDED_XMP.length, MAX_METADATA_TEXT_BYTES);
  if (portionSize === -1) throw new Error('Generation metadata exceeds the decoded limit');
  if (portionSize < 0) throw new Error('Generation metadata exceeds the wire limit');
  const packet = Buffer.from(prefix + json.toString('base64') + suffix, 'utf8');
  if (!portionSize) return [app1(Buffer.concat([XMP, packet]))];
  const guid = createHash('md5').update(packet).digest('hex').toUpperCase();
  const main = mainPrefix + guid + mainSuffix;
  const segments = [app1(Buffer.concat([XMP, Buffer.from(main)]))];
  const identifier = Buffer.from(guid);
  for (let offset = 0; offset < packet.length; offset += portionSize) {
    const sizes = Buffer.alloc(8);
    sizes.writeUInt32BE(packet.length, 0);
    sizes.writeUInt32BE(offset, 4);
    segments.push(app1(Buffer.concat([EXTENDED_XMP, identifier, sizes, packet.subarray(offset, offset + portionSize)])));
  }
  return segments;
}
