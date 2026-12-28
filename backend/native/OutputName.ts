import { generationRules } from './GenerationRules';

const kinds = { style: 0, video: 1, backup: 2, workflow: 3 } as const;
const start = 123, windowSize = 1024;
let base: number | undefined;
let bytes: Buffer | undefined;

export function outputSegment(text: string, kind: keyof typeof kinds) {
  if (!text) return '';
  const api = generationRules();
  base ??= api.blood_alloc((start + windowSize) * 2, 16);
  if (!bytes || bytes.buffer !== api.memory.buffer) {
    bytes = Buffer.from(api.memory.buffer, base, (start + windowSize) * 2);
  }
  bytes.fill(0, 0, 6);
  let result = 0;
  for (let i = 0; i < text.length; i += windowSize) {
    const chunk = text.slice(i, i + windowSize);
    bytes.write(chunk, start * 2, chunk.length * 2, 'utf16le');
    result = api.outputSegment(base, start + chunk.length, kinds[kind]);
    if (result & 256) break;
  }
  const name = bytes.toString('utf16le', 6, 6 + (result & 255) * 2);
  return kind === 'style' ? name.trim() : name;
}
