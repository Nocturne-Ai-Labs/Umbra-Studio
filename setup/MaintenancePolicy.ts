import { setupRules as api } from './DependencyPolicy';

const tools = ['comfyui', 'aitoolkit', 'fizgig'];
const actions = ['install', 'update', 'update_python', 'update_pytorch', 'install_core', 'nodes_only',
  'custom_nodes', 'h3_nodes', 'install_sageattention', 'set_comfyui_version'];
const commands = [
  '', 'comfyui', 'aitoolkit', 'fizgig', 'update-comfyui', 'update-aitoolkit', 'update-fizgig',
  'update-python-comfyui', 'update-python-aitoolkit', 'update-pytorch-comfyui', 'update-pytorch-aitoolkit',
  'managed-comfyui', 'comfy-nodes-only', 'comfy-nodes', 'comfy-h3-nodes', 'install-sageattention-comfyui',
  'set-comfyui-version',
];
const invalid = () => new Error('Invalid tool maintenance rules. Build or repair Studio before continuing.');

let capacity = 0, pointer = 0;
function reserve(bytes: number) {
  if (!api) throw invalid();
  if (bytes > capacity || !pointer) {
    const size = Math.max(256, capacity * 2, bytes);
    const next = api.blood_alloc(size, 8);
    if (!next) throw invalid();
    capacity = size;
    pointer = next;
  }
  return pointer;
}

// Only the Setup route issues these commands. That route already requires
// the verified embedded policy. No untrusted name becomes a CLI switch.
export function toolMaintenanceArgs(tool: unknown, action: unknown, ref: unknown = ''): string[] {
  if (!api) throw invalid();
  const toolId = typeof tool === 'string' ? tools.indexOf(tool) + 1 : 0;
  const actionId = typeof action === 'string' ? actions.indexOf(action) + 1 : 0;
  const name = typeof ref === 'string' && ref.length <= 128 ? ref : '';
  const ptr = reserve(name.length * 2);
  Buffer.from(api.memory.buffer, ptr, name.length * 2).write(name, 'utf16le');
  const result = api.maintenanceArgs(toolId, actionId, ptr, name.length);
  if (result === -1) throw new Error('Choose ComfyUI, AI Toolkit, or Fizgig.');
  if (result === -2) throw new Error('Use Install / Repair or Update for Fizgig.');
  if (result === -3) throw new Error('Choose a supported tool maintenance action.');
  const command = commands[result];
  if (!command) throw invalid();
  return command === 'set-comfyui-version' ? [command, name] : [command];
}

type ToolkitProbe = {
  windows: boolean;
  endpoint(): Promise<URL>;
  folder(): Promise<{ path: string; id: string | null }>;
  refused(host: string, port: number): Promise<boolean>;
  inventory(windows: boolean, target: string): Promise<string | null>;
};

// setup-tools can check the toolkit before the first build in a source
// checkout. DependencyPolicy alone permits this narrow bootstrap path.
function shutdown(windows: boolean, stage: number, observation: number, port = 0) {
  if (api) return api.maintenanceShutdown(stage, +windows, observation, port);
  if (stage === 0) return observation >= 5 && port > 0 && port <= 65535 ? 1 : -1;
  if (stage === 1) return !observation ? -2 : windows ? 2 : 3;
  if (stage === 2 && observation) return 4;
  if (stage === 3) return observation === 7 ? 0 : -5;
  return -3;
}

function processStatus(windows: boolean, target: string, raw: string) {
  // Keep ECMAScript's full Unicode case folding. Windows supplies only a
  // status marker. Unix supplies one bounded inventory, never one IPC per row.
  const rows = windows ? raw.trim() : raw.toLowerCase();
  if (!api) {
    if (windows) return rows === 'active' ? -4 : rows === 'stopped' ? 0 : -3;
    if (/[\r\n]/.test(target)) return -3;
    return rows.replace(/\\/g, '/').includes(target) ? -4 : 0;
  }
  const width = windows ? 0 : target.length;
  const length = rows.length + width, aligned = Math.ceil(length / 2) * 4;
  const ptr = reserve(aligned + width * 4);
  const bytes = Buffer.from(api.memory.buffer, ptr, length * 2);
  if (width) bytes.write(target, 'utf16le');
  bytes.write(rows, width * 2, 'utf16le');
  try {
    return api.maintenanceProcess(+windows, ptr, length, width, ptr + aligned, width);
  } finally {
    // Do not leave command lines resident in the shared setup scratch.
    bytes.fill(0);
  }
}

const hosts = ['localhost', '127.0.0.1', '[::1]'];
const canonical = (path: string) => path.replace(/\\/g, '/').toLowerCase() + '/';
export async function requireStoppedToolkit(io: ToolkitProbe) {
  const endpoint = await io.endpoint();
  const host = hosts.indexOf(endpoint.hostname) + 1, port = Number(endpoint.port || 80);
  if (shutdown(io.windows, 0, host | (+(endpoint.protocol === 'http:') << 2), port) !== 1) {
    throw new Error('AI Toolkit maintenance requires a local managed endpoint.');
  }
  const refused = await io.refused(endpoint.hostname.replace(/[\[\]]/g, ''), port);
  const next = shutdown(io.windows, 1, +refused);
  if (next !== 2 && next !== 3) {
    throw new Error('Stop AI Toolkit through Umbra before installing or updating it. Its configured port is still in use or could not be verified.');
  }
  const original = await io.folder(), target = canonical(original.path);
  const raw = await io.inventory(next === 2, target);
  const verified = shutdown(io.windows, 2, +(raw !== null));
  const result = verified === 4 ? processStatus(next === 2, target, raw!) : verified;
  if (result === -4) throw new Error('Stop AI Toolkit and its training workers before installing or updating it.');
  if (result !== 0) throw new Error('AI Toolkit process shutdown could not be verified.' +
    (io.windows ? ' Stop the toolkit and training workers, then retry.' : ''));
  const [current, folder] = await Promise.all([io.endpoint(), io.folder()]);
  const evidence = +(endpoint.origin === current.origin) | (+(original.path === folder.path) << 1)
    | (+(original.id === folder.id) << 2);
  if (shutdown(io.windows, 3, evidence) !== 0) {
    throw new Error('AI Toolkit settings or installation changed during inspection. Check the tool and retry.');
  }
}
