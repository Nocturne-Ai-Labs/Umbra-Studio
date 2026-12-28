import { open, lstat, rename, rm } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { basename, dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { generationRules } from './GenerationRules';

const LIMIT = 65536;
const NEXT = 262144;
let pointer: number | undefined;

// The input is the back half of scratch memory. Copy the result to a
// JS string before any yield, so multiple simultaneous exports can share it.
function transform(text: string, mode: number) {
  const rules = generationRules();
  pointer ??= rules.blood_alloc((2 * LIMIT + 1) * 2, 8);
  const length = 2 * text.length + 1;
  const data = Buffer.from(rules.memory.buffer, pointer, length * 2);
  data.write(text, 2 * (text.length + 1), text.length * 2, 'utf16le');
  const result = rules.forgeArtistBlock(pointer, length, mode);
  return { text: data.toString('utf16le', 0, (result & (NEXT - 1)) * 2), more: !!(result & NEXT) };
}

function longArtistRow(row: string, header: boolean) {
  if (header || !row.trim()) return row;
  const parts: string[] = [];
  for (let i = 0; i < row.length; i += LIMIT) {
    const result = transform(row.slice(i, i + LIMIT), i ? 3 : 2);
    parts.push(result.text);
    if (!result.more) {
      parts.push(row.slice(i + LIMIT));
      break;
    }
  }
  return parts.join('');
}

export async function streamArtistRows(lines: AsyncIterable<string>, write: (text: string) => Promise<void>) {
  let first = true;
  let size = 0;
  const rows: string[] = [];
  async function flush() {
    if (!rows.length) return;
    const block = transform(rows.join('\n'), +first);
    await write((first ? '' : '\n') + block.text);
    rows.length = 0;
    size = 0;
    first = false;
  }
  for await (const line of lines) {
    if (size + line.length + 1 > LIMIT) await flush();
    if (line.length > LIMIT) {
      await write((first ? '' : '\n') + longArtistRow(line, first));
      first = false;
    } else {
      size += line.length + (rows.length ? 1 : 0);
      rows.push(line);
    }
  }
  await flush();
}

export async function applyAnimaArtistTokenTransform(outFile: string) {
  const source = await open(outFile, 'r');
  const temporary = join(dirname(outFile), '.' + basename(outFile) + '.anima-' + randomBytes(8).toString('hex') + '.tmp');
  let owned = false;
  try {
    const before = await source.stat({ bigint: true });
    if (!before.isFile()) throw new Error('Expected an artist CSV file.');
    const output = await open(temporary, 'wx');
    owned = true;
    try {
      let trailingNewline = false;
      const input = source.createReadStream({ encoding: 'utf8', autoClose: false });
      const lines = createInterface({ input, crlfDelay: Infinity });
      input.on('data', chunk => { trailingNewline = String(chunk).endsWith('\n'); });
      try {
        await streamArtistRows(lines, text => output.writeFile(text, 'utf8'));
        if (trailingNewline) await output.writeFile('\n', 'utf8');
      } finally {
        lines.close();
        input.destroy();
      }
      await output.sync();
    } finally {
      await output.close();
    }
    const after = await lstat(outFile, { bigint: true });
    if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size
        || before.ctimeNs !== after.ctimeNs || before.mtimeNs !== after.mtimeNs) {
      throw new Error('Artist CSV changed before replacement.');
    }
    await rename(temporary, outFile);
    owned = false;
  } finally {
    await source.close().catch(() => {});
    if (owned) await rm(temporary, { force: true }).catch(() => {});
  }
}
