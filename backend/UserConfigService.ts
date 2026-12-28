import { resolve } from 'node:path';
import { runBlood } from './native/BloodSession';
import { CoreError } from './native/CoreError';

type Operation = 'read' | 'write' | 'delete' | 'video-read' | 'video-write';
type Result = {
  status?: number;
  body: { key: string; value?: unknown; stale?: boolean; success: boolean };
  notify?: boolean;
  recovered?: boolean;
};

export function userConfigService(user: string, notify?: (key: string, value: unknown) => void) {
  const directory = resolve(user);
  const root = process.platform === 'win32' ? directory.replaceAll('\\', '/') : directory;
  const pending = new Map<string, Promise<Result>>();

  async function request(action: Operation, key?: unknown, value?: unknown, host = false) {
    // Keep same-key ordering across the independent read and write pipes.
    // The worker is the only source of filenames and access decisions.
    const token = action.startsWith('video-') ? 'video-controls'
      : typeof key === 'string' ? key.trim().toLowerCase() : '';
    const preset = token === 'umbra-ui-lora-presets' && action === 'write';
    const lane = preset ? 'preset-write' : action.endsWith('read') ? 'config-read' : 'config-write';
    const previous = pending.get(token);
    const send = async () => {
      if (previous) await previous.catch(() => undefined);
      const reply = await runBlood<Result>('user-config', { root, action, key, value, host }, { lane });
      if (reply.recovered) console.warn('[UserConfig] Recovered damaged session ' + token + '. Original saved beside the session.');
      if (reply.notify) notify?.(reply.body.key, reply.body.value ?? null);
      return reply;
    };
    const operation = send();
    pending.set(token, operation);
    try {
      return await operation;
    } catch (error) {
      if (preset && error instanceof CoreError && error.status === 413) {
        throw new CoreError('Invalid or oversized LoRA preset library.', 400);
      }
      throw error;
    } finally {
      if (pending.get(token) === operation) pending.delete(token);
    }
  }

  return {
    request,
    read: async (key: string) => (await request('read', key)).body.value,
    drain: () => Promise.allSettled(pending.values()),
  };
}
