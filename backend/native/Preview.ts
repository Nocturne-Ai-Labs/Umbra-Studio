import { generationRules } from './GenerationRules';

const formats = ['', 'image/jpeg', 'image/png', 'image/webp', 'video/mp4'];
let address: number | undefined;
let bytes: Uint8Array | undefined;
function scratch() {
  const api = generationRules();
  address ||= api.blood_alloc(32, 16);
  if (!address) throw new Error('Unable to allocate preview storage.');
  if (!bytes || bytes.buffer !== api.memory.buffer) bytes = new Uint8Array(api.memory.buffer, address, 32);
  return bytes;
}

export function previewAction(type: string, done: boolean) {
  if (type.length > 32) return 0;
  const buf = scratch();
  for (let i = 0; i < type.length; ++i) {
    const c = type.charCodeAt(i);
    if (c > 127) return 0;
    buf[i] = c;
  }
  return generationRules().previewAction(buf.byteOffset, type.length, +done);
}

function signature(data: Buffer, offset: number, paint: boolean) {
  const buf = scratch(), prefix = data.subarray(offset, offset + 12);
  buf.set(prefix);
  return generationRules().previewMagic(buf.byteOffset, prefix.length, +paint);
}

export async function previewPayload(data: unknown): Promise<Buffer | null> {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (typeof Blob !== 'undefined' && data instanceof Blob) return Buffer.from(await data.arrayBuffer());
  return null;
}

// Call only after rechecking ownership following an async Blob decode.
// No payload copy is needed for the common ArrayBuffer path.
export function previewDataUrl(data: Buffer | null, target: 'inpaint' | 'prompter') {
  if (!data || data.byteLength < 8) return '';
  const api = generationRules();
  const paint = target === 'inpaint';
  const event = data.readUInt32BE(0), header = data.readUInt32BE(4);
  const embedded = event === 1 && data.byteLength > 32 ? signature(data, 32, paint) : 0;
  const start = api.inpaintFrame(event, header, data.byteLength, +!!embedded);
  if (!start) return '';
  const code = api.previewFormat(event, header, embedded || signature(data, start, paint), +paint);
  let mime = formats[code] || 'image/jpeg';
  if (code === 0) {
    try {
      const json = paint ? new TextDecoder().decode(data.subarray(8, start)) : data.toString('utf8', 8, start);
      const metadata = JSON.parse(json);
      mime = String(metadata?.image_type || metadata?.mimeType || '').trim() || mime;
    } catch { /* Advisory metadata can be malformed on legacy frames. */ }
  }
  const length = data.byteLength - start;
  if (!(paint ? api.inpaintBudget(length, mime.length) : api.previewBudget(length, mime.length))) return '';
  return 'data:' + mime + ';base64,' + data.toString('base64', start);
}
