import * as fs from 'node:fs/promises';
import { posix, win32 } from 'node:path';
import {
  chooseLayout, normalizeComfySecurityLevel, selectDirectory, selectRoot, upsertComfySecurityLevelInIni, useLegacyConfig,
} from './native/ToolInstall';

type Name = 'comfyui' | 'aitoolkit';
export type DetectedTool = {
  name: Name;
  path: string;
  detected: boolean;
  pythonPath?: string;
  mainScript?: string;
  uiPath?: string;
};

type Host = {
  tools: string;
  windows: boolean;
  configured(name: Name): string;
  securityLevel(): unknown;
};

type SecurityResult = { applied: boolean; changed: boolean; path?: string; level: string; error?: string };
export type DiscoveryIO = {
  directories(path: string): Promise<string[]>;
  kind(path: string): Promise<0 | 1 | 2>;
  read(path: string): Promise<string | null>;
  write(path: string, value: string, create: boolean): Promise<void>;
};

const filesystem: DiscoveryIO = {
  async directories(path) {
    const entries = await fs.readdir(path, { withFileTypes: true });
    return entries.filter(entry => entry.isDirectory()).map(entry => entry.name);
  },
  async kind(path) {
    const info = await fs.stat(path);
    return info.isFile() ? 1 : info.isDirectory() ? 2 : 0;
  },
  async read(path) {
    try { return await fs.readFile(path, 'utf8'); }
    catch (error: any) {
      if (error?.code !== 'ENOENT') throw error;
      return null;
    }
  },
  async write(path, value, create) {
    const { dirname } = process.platform === 'win32' ? win32 : posix;
    await fs.mkdir(dirname(path), { recursive: true });
    await fs.writeFile(path, value, { encoding: 'utf8', flag: create ? 'wx' : 'w' });
  },
};

export function createToolDiscovery(host: Host, io: DiscoveryIO = filesystem) {
  const { join, resolve, dirname } = host.windows ? win32 : posix;
  const executable = host.windows ? ['Scripts', 'python.exe'] : ['bin', 'python'];

  // Scope observations to one discovery request. Status can share one
  // directory scan for both tools; verification before spawn is always fresh.
  function snapshot() {
    let listing: Promise<string[]> | undefined;
    const observed = new Map<string, Promise<number>>();
    function kind(path: string) {
      let pending = observed.get(path);
      if (!pending) {
        pending = io.kind(path).catch(() => 0);
        observed.set(path, pending);
      }
      return pending;
    }

    async function root(tool: Name | 'manager', configured: string, preferred = '') {
      const info = configured && !preferred ? await kind(configured) : 0;
      switch (selectRoot(tool, !!configured, info, !!preferred)) {
        case 'preferred': return resolve(preferred);
        case 'configured': return configured;
        case 'parent': return dirname(configured);
        case 'detect': {
          listing ??= io.directories(host.tools).catch(() => []);
          const entry = selectDirectory(await listing, tool === 'aitoolkit');
          return entry ? join(host.tools, entry) : '';
        }
      }
    }

    async function files(paths: string[]) {
      const observations = await Promise.all(paths.map(kind));
      return observations.reduce((mask, type, i) => type === 1 ? mask | (1 << i) : mask, 0);
    }

    async function detect(name: Name): Promise<DetectedTool> {
      const configured = host.configured(name);
      const path = await root(name, configured);
      const toolkit = name === 'aitoolkit';
      const directory = !!path && await kind(path) === 2;
      const uiPath = join(path, 'ui');
      const entries = toolkit ? [join(uiPath, 'package.json')] : [join(path, 'main.py'), join(path, 'source', 'main.py')];
      const interpreters = ['venv', 'env', '.venv'].map(folder => join(path, folder, ...executable));
      const [entry, python] = directory ? await Promise.all([files(entries), files(interpreters)]) : [0, 0];
      const layout = chooseLayout(toolkit, directory, entry, python);
      // Never use an old configured location if settings changed during I/O.
      if (configured !== host.configured(name)) return { name, path: '', detected: false };
      const tool = { name, path, detected: layout.detected };
      if (layout.ui) return { ...tool, pythonPath: interpreters[layout.python], uiPath };
      if (layout.detected) return { ...tool, pythonPath: interpreters[layout.python], mainScript: entries[layout.entry] };
      return tool;
    }

    return { root, detect, kind };
  }

  async function applySecurity(preferred: string, configured: string, level: string): Promise<SecurityResult> {
    const scan = snapshot();
    const root = await scan.root('manager', configured, preferred);
    if (!root || await scan.kind(root) !== 2) {
      return { applied: false, changed: false, level, error: 'ComfyUI path is not available yet.' };
    }
    const modern = join(root, 'user', '__manager', 'config.ini');
    const legacy = join(root, 'user', 'default', 'ComfyUI-Manager', 'config.ini');
    const [hasModern, hasLegacy] = await Promise.all([scan.kind(modern), scan.kind(legacy)]);
    const path = useLegacyConfig(!!hasModern, !!hasLegacy) ? legacy : modern;
    try {
      const previous = await io.read(path);
      const current = previous ?? '';
      const updated = upsertComfySecurityLevelInIni(current, level);
      const changed = current !== updated;
      if (changed) {
        await io.write(path, updated.endsWith('\n') ? updated : updated + '\n', previous === null);
        console.log('[ComfyUI] Applied security_level=' + level + ' to ' + path);
      }
      return { applied: true, changed, path, level };
    } catch (error: any) {
      const message = error?.message || 'Failed to write ComfyUI config.ini';
      console.warn('[ComfyUI] Failed to apply security_level: ' + message);
      return { applied: false, changed: false, path, level, error: message };
    }
  }

  // A settings save and a launch may request the same INI concurrently.
  // Snapshot committed values before enqueueing the read/modify/write.
  let writes: Promise<void> = Promise.resolve();
  return {
    detectComfyUI: () => snapshot().detect('comfyui'),
    detectAIToolkit: () => snapshot().detect('aitoolkit'),
    async detectAllTools() {
      const scan = snapshot();
      const [comfyui, aitoolkit] = await Promise.all([scan.detect('comfyui'), scan.detect('aitoolkit')]);
      return { comfyui, aitoolkit };
    },
    applyComfySecurityLevelSetting(preferred = '') {
      const configured = host.configured('comfyui');
      const level = normalizeComfySecurityLevel(host.securityLevel()) || 'normal';
      const result = writes.then(() => applySecurity(preferred, configured, level));
      writes = result.then(() => undefined, () => undefined);
      return result;
    },
  };
}
