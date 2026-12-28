import { generationRules } from './GenerationRules';

// No views survive an await or a possible WASM memory growth.
let pointer = 0, capacity = 0;
function reserve(bytes: number) {
  const api = generationRules();
  if (bytes > 2 * 1024 * 1024) throw new Error('Pinned video path or ID is too long.');
  if (bytes > capacity) {
    const size = 2 ** Math.ceil(Math.log2(Math.max(256, bytes)));
    const address = api.blood_alloc(size, 16);
    if (!address) throw new Error('Pinned video rules could not allocate memory.');
    capacity = size;
    pointer = address;
  }
  return api;
}
function pair(first: string, second: string) {
  const length = (first.length + second.length) * 2;
  const api = reserve(Math.max(2, length));
  const data = Buffer.from(api.memory.buffer, pointer, length);
  data.write(first, 0, 'utf16le');
  data.write(second, first.length * 2, 'utf16le');
  return { api, data, args: [pointer, first.length, pointer + first.length * 2, second.length] as const };
}

export function pinnedHistory(subfolder: string, kind: string, direct: boolean, named: boolean) {
  const { api, args, data } = pair(subfolder, kind);
  const route = api.pinnedVideoSource(...args, +direct, +named);
  if (route < 0 || route > 4) throw new Error('Invalid pinned video source.');
  return { route: (['empty', 'direct', 'output', 'temp', 'input'] as const)[route],
    subfolder: data.toString('utf16le', 0, subfolder.length * 2) };
}

export function pinnedLabel(source: string, promptId: string, allowStill: boolean) {
  const { api, args, data } = pair(promptId, source.slice(-5));
  const length = api.pinnedVideoLabel(...args, +allowStill);
  return length === -1 ? null : data.toString('utf16le', 0, 2 * length);
}
