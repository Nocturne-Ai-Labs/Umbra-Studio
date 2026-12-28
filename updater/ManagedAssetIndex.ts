import { inspectionRules } from './ManagedPolicy';

// The manifest caps a suite at 64 registrations and 256 classes,
// 160 UTF-16 code units each. One synchronous WASM workspace is reused
// across I/O. A suite owns only its own compiled index between reads.
let textAddress: number | undefined, indexAddress: number | undefined;
const maxNames = 320, maxLabelUnits = 161 * maxNames, maxTextUnits = 2_000_000;

export function managedAssetIndex(registrations: string[], classes: string[]) {
  const api = inspectionRules();
  if (!api) {
    // Source checkout before the first Blood build. Never selected by
    // packaged Setup, even if the embedded policy is damaged.
    let missing = classes;
    return {
      scan(content: string, ordinal: number) {
        if (/\bregisterNodeType\s*\(/.test(content)) missing = missing.filter(name => !content.includes(name));
        return /\bregisterExtension\s*\(/.test(content) && content.includes(registrations[ordinal]);
      },
      missing: () => missing,
    };
  }
  const names = [...registrations, ...classes];
  const labels = names.join('\0') + '\0';
  const count = names.length;
  const invalid = () => new Error('Invalid managed asset inspection.');
  if (!count || count > maxNames || labels.length > maxLabelUnits) throw invalid();
  textAddress ??= api.blood_alloc(2 * maxTextUnits, 8);
  indexAddress ??= api.blood_alloc(4 * (maxNames + 256 + 6 * maxLabelUnits), 8);
  const data = textAddress, index = indexAddress;
  const write = (value: string) => {
    if (value.length > maxTextUnits ||
      Buffer.from(api.memory.buffer, data, 2 * value.length).write(value, 'utf16le') !== 2 * value.length) throw invalid();
  };
  write(labels);
  const used = api.managedAssetIndex(index, count + 256 + 6 * labels.length, data, labels.length, count);
  if (used < count + 256) throw invalid();
  const compiled = new Uint32Array(api.memory.buffer, index, used).slice();
  return {
    scan(content: string, ordinal: number) {
      write(content);
      const page = new Uint32Array(api.memory.buffer, index, used);
      page.set(compiled);
      try {
        const result = api.managedAssetScan(index, used, data, content.length, count, registrations.length, ordinal);
        if (!result) throw invalid();
        compiled.set(page.subarray(registrations.length, count), registrations.length);
        return result === 2;
      } finally {
        // Keep only class coverage across observations, never script text.
        new Uint16Array(api.memory.buffer, data, content.length).fill(0);
      }
    },
    missing: () => classes.filter((_, i) => compiled[i + registrations.length] !== 0),
  };
}
