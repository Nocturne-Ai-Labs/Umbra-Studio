import { setupRules as rules } from './DependencyPolicy';

const pageSize = 65536;
const limit = 10000;
let buffer = 0;
const errors = [
  'Media tool archive has an invalid entry count.',
  'Media tool archive contains an unsafe or duplicate path.',
  'Media tool archive must have one root.',
  'Media tool archive is missing FFmpeg or ffprobe.',
  'Media tool archive has no license notice.',
  'Media tool archive entries must be regular files.',
];
const invalid = () => new Error('Invalid media archive decision. Rebuild or repair Studio before retrying.');

// Only a pristine source checkout may lack compiled setup rules. Match
// the same literal tar argument, Windows component and selection policy.
function bootstrap(path: string, windows: boolean) {
  if (/^-|[\x00-\x1f\x7f\\:*?\[\]]/.test(path)) return 0;
  const directory = path.endsWith('/');
  const parts = (directory ? path.slice(0, -1) : path).split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..') return 0;
    if (windows && (/[<>|"]|[. ]$/.test(part)
      || /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i.test(part))) return 0;
  }
  const span = parts[0].length * 8;
  if (directory) return span + 5;
  const rest = path.slice(parts[0].length);
  if (rest === (windows ? '/bin/ffmpeg.exe' : '/bin/ffmpeg')) return span + 2;
  if (rest === (windows ? '/bin/ffprobe.exe' : '/bin/ffprobe')) return span + 3;
  return span + (parts.length > 1 && /^(?:license|copying)/i.test(parts[parts.length - 1]) ? 4 : 1);
}

function classify(lines: string[], windows: boolean, details: boolean) {
  if (!rules) return lines.map(line => details ? +line.startsWith('-') : bootstrap(line, windows));
  buffer ||= rules.blood_alloc(pageSize * 2 + limit * 4, 16);
  if (!buffer) throw invalid();
  const units = new Uint16Array(rules.memory.buffer, buffer, pageSize);
  const rows = new Uint32Array(rules.memory.buffer, buffer + pageSize * 2, lines.length);
  let cursor = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    rows[i] = line.length;
    for (let j = 0; j < line.length; j++) units[cursor++] = line.charCodeAt(j);
  }
  if (rules.mediaArchivePage(buffer, cursor, rows.byteOffset, rows.length, +windows, +details) !== 1) throw invalid();
  return rows;
}

function scan(listing: string, windows: boolean, expected?: number) {
  const details = expected !== undefined;
  const seen = new Set<string>();
  const selected: string[] = new Array(2);
  const lines: string[] = [];
  let root = '', count = 0, flags = 0, size = 0;
  function flush() {
    if (!lines.length) return;
    const rows = classify(lines, windows, details);
    for (let i = 0; i < lines.length; i++) {
      const word = rows[i];
      if (word === 0) { flags |= 1; continue; }
      if (details) {
        if (word !== 1) throw invalid();
        continue;
      }
      const path = lines[i], span = word >>> 3, kind = word & 7;
      if (!span || span > path.length || kind < 1 || kind > 5) throw invalid();
      // JS supplies Unicode case conversion and exact identity across
      // pages. A directory and a file may not alias the same member.
      const key = (kind === 5 ? path.slice(0, -1) : path).toLowerCase();
      if (seen.has(key)) flags |= 1;
      seen.add(key);
      const name = path.slice(0, span);
      if (!root) root = name;
      else if (name !== root) flags |= 2;
      if (kind === 2 || kind === 3) { selected[kind - 2] = path; flags |= 1 << kind; }
      if (kind === 4) { selected.push(path); flags |= 16; }
    }
    size = lines.length = 0;
  }

  // Keep record boundaries intact. Stop at the first over-limit record
  // without splitting the entire listing or copying unbounded names.
  for (let at = 0; at < listing.length;) {
    const next = listing.indexOf('\n', at);
    const end = next < 0 ? listing.length : next - Number(listing.charCodeAt(next - 1) === 13);
    if (end > at) {
      if (++count > limit) break;
      const length = end - at;
      if (length > pageSize) flags |= 1;
      else {
        if (size + length > pageSize) flush();
        lines.push(listing.slice(at, end));
        size += length;
      }
    }
    if (next < 0) break;
    at = next + 1;
  }
  if (count <= limit) flush();
  const code = rules ? rules.mediaArchiveCheck(count, flags, +details, expected ?? 0)
    : details ? count > 0 && count <= limit && count === expected && !flags ? 0 : 6
    : !count || count > limit ? 1 : flags & 1 ? 2 : flags & 2 ? 3 : (flags & 12) !== 12 ? 4 : flags & 16 ? 0 : 5;
  if (code) throw errors[code - 1] ? new Error(errors[code - 1]) : invalid();
  return { root, selected };
}

export function selectMediaArchiveEntries(listing: string, platform: NodeJS.Platform) {
  return scan(listing, platform === 'win32');
}

export function verifyMediaArchiveDetails(details: string, expected: number) {
  if (!Number.isInteger(expected) || expected < 1 || expected > limit) throw new Error(errors[5]);
  scan(details, false, expected);
}
