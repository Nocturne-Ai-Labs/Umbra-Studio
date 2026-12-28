import type { SetupTab } from '../SetupLaunchService';
import type { ToolOperationClaim } from '../ToolOperationAdmission';
import { generationRules } from './GenerationRules';

type Reply<R> = (body: unknown, status?: number) => R;
type Body = Pick<Request, 'json'>;
type Tool = 'comfyui' | 'aitoolkit';
const invalid = () => new Error('Invalid Studio tool action decision.');
const tabs: SetupTab[] = ['tools', 'models', 'updates', 'onboarding'];
const tools: Tool[] = ['comfyui', 'aitoolkit'];
const actions = ['install', 'update', 'update_pytorch', 'install_sageattention', 'custom_nodes', 'h3_nodes'];

// ABI values shared with tool_actions.blood. Command and instruction
// indexes start at one. A command can also carry the cache flush bit.
const request = { setup: 1, tools: 2, maintenance: 3 };
const kind = { tab: 1, backend: 2, action: 3 };
const admissionPhase = { begin: 0, decoded: 1, busy: 2, claimed: 3, running: 4, stopped: 5 };
const decision = {
  read: 1, setupDenied: 2, maintenanceDenied: 3, unknownTab: 4,
  missingTool: 5, invalidTool: 6, claim: 7, busy: 8, invalidAction: 9,
  tabBase: 10, sageOnly: 15, nodesOnly: 16, probe: 17,
  commandBase: 20, flush: 32, runningBase: 40,
};

// Only these constant operands may be passed to setup-tools by this API.
// The caller supplies neither a command, executable nor argument list.
const commands = [
  'comfyui', 'aitoolkit', 'update-comfyui', 'update-aitoolkit', 'update-pytorch-comfyui',
  'update-pytorch-aitoolkit', 'install-sageattention-comfyui', 'comfy-nodes', 'comfy-h3-nodes',
];

// The caller handles JS coercion and casing. Use one bounded scratch area
// synchronously, even if asynchronous probes interleave across requests.
let pointer: number | undefined;
let bytes: Uint8Array | undefined;
function token(type: keyof typeof kind, value: unknown) {
  if (typeof value !== 'string' || !value.length || value.length > 64) return 0;
  const api = generationRules();
  pointer ??= api.blood_alloc(64, 16);
  if (bytes?.buffer !== api.memory.buffer) bytes = new Uint8Array(api.memory.buffer, pointer, 64);
  for (let i = 0; i < value.length; i++) {
    const byte = value.charCodeAt(i);
    if (byte > 127) return 0;
    bytes[i] = byte;
  }
  return api.toolActionToken(kind[type], pointer, value.length);
}

export async function toolSetup<R>(toolsOnly: boolean, host: boolean, req: Body,
  open: (tab: SetupTab) => Promise<string>, reply: Reply<R>) {
  const step = generationRules().toolMaintenanceStep;
  const operation = toolsOnly ? request.tools : request.setup;
  let next = step(operation, +host, admissionPhase.begin, 0, 0);
  if (next === decision.setupDenied) return reply({ error: 'Umbra Setup is only available from the host PC.' }, 403);
  try {
    if (next === decision.read) {
      const body = await req.json() as { tab?: unknown };
      const tab = body.tab;
      next = step(operation, +host, admissionPhase.decoded, 0, tab ? token('tab', tab) : 5);
    }
    if (next === decision.unknownTab) return reply({ error: 'Unknown Setup tab.' }, 400);
    const tab = tabs[next - decision.tabBase - 1];
    if (!tab) throw invalid();
    return reply({ success: true, url: await open(tab) });
  } catch (error) {
    return reply({ error: error instanceof Error ? error.message : String(error) }, 500);
  }
}

interface Maintenance {
  claim(tool: Tool, action: string): ToolOperationClaim | null;
  busy(tool: Tool): unknown;
  status(tool: Tool): Promise<{ running: boolean }>;
  invalidate(): void;
  launch(action: string, args: string[], tool: Tool, claim: ToolOperationClaim): { id: string; status: string };
}

const instructions = [
  'installing or repairing it.', 'running update.', 'updating CUDA/PyTorch.', 'installing SageAttention.',
  'installing or updating custom nodes, then restart it afterward.',
];

export async function toolMaintenance<R>(host: boolean, req: Body, io: Maintenance, reply: Reply<R>) {
  const step = generationRules().toolMaintenanceStep;
  const first = step(request.maintenance, +host, admissionPhase.begin, 0, 0);
  if (first === decision.maintenanceDenied) return reply({ error: 'Tool install and update actions are only available from the host PC.' }, 403);
  if (first !== decision.read) throw invalid();
  const body = await req.json() as { tool?: unknown; action?: unknown };
  const raw = String(body?.action || '').toLowerCase();
  const actionId = token('action', raw);
  const toolId = body.tool ? token('backend', body.tool) : 4;
  const decide = (stage: number) => step(request.maintenance, +host, stage, toolId, actionId);
  const admission = decide(admissionPhase.decoded);
  if (admission === decision.missingTool) return reply({ error: 'Tool is required for this action' }, 400);
  if (admission === decision.invalidTool) return reply({ success: false, error: 'Invalid tool' }, 400);
  const tool = tools[toolId - 1];
  if (admission !== decision.claim || !tool) throw invalid();
  const action = actions[actionId - 1];
  const claim = io.claim(tool, action ?? raw);
  let transferred = false;
  try {
    const check = decide(claim ? admissionPhase.claimed : admissionPhase.busy);
    if (check === decision.busy) return reply(io.busy(tool), 409);
    if (check === decision.invalidAction) return reply({ error: 'Invalid action' }, 400);
    if (check === decision.sageOnly) return reply({ error: 'SageAttention install is only available for ComfyUI.' }, 400);
    if (check === decision.nodesOnly) return reply({ error: 'Custom nodes are only available for ComfyUI workflows' }, 400);
    if (check !== decision.probe || !action || !claim) throw invalid();

    const plan = decide((await io.status(tool)).running ? admissionPhase.running : admissionPhase.stopped);
    const instruction = instructions[plan - decision.runningBase - 1];
    if (instruction) {
      const label = tool === 'comfyui' ? 'ComfyUI' : 'AI-Toolkit';
      return reply({ error: 'Stop ' + label + ' before ' + instruction }, 400);
    }
    const command = commands[(plan & ~decision.flush) - decision.commandBase - 1];
    if (!command) throw invalid();
    if (plan & decision.flush) io.invalidate();
    const job = io.launch(action, [command], tool, claim);
    transferred = true;
    return reply({ success: true, actionId: job.id, status: job.status, action, tool });
  } finally {
    if (!transferred) claim?.release();
  }
}

interface BackendIO {
  extendTimeout(): void;
  allowGallery(): void;
  startComfy(): Promise<object>;
  startToolkit(): Promise<object>;
  startGallery(): Promise<object>;
  stopComfy(): Promise<object>;
  stopToolkit(): Promise<object>;
  stopGallery(): Promise<object>;
  log(event: string, details: Record<string, unknown>): void;
  print(message: string): void;
}
const backendOperations = { start: 1, stop: 2, stopAll: 3 };
const backendSteps = [
  'invalid', 'read', 'logStop', 'logStopAll', 'invalidTarget',
  'startComfy', 'startToolkit', 'startGallery', 'stopComfy', 'stopToolkit', 'stopGallery',
  'collectComfy', 'collectToolkit', 'collectGallery', 'complete',
] as const;

export async function toolBackend<R>(operation: keyof typeof backendOperations, path: string,
  req: Body & Pick<Request, 'headers'>, io: BackendIO, reply: Reply<R>) {
  const step = generationRules().toolBackendStep;
  const op = backendOperations[operation];
  let target = 0;
  let backend: unknown;
  const metadata = () => ({ path, userAgent: req.headers.get('user-agent') || '', referer: req.headers.get('referer') || '' });
  const results: Record<string, object> = {};
  for (let phase = 0; phase <= 4; ++phase) {
    switch (backendSteps[step(op, phase, target, 0)]) {
      case 'read':
        ({ backend } = await req.json() as { backend: unknown });
        target = token('backend', backend);
        break;
      case 'logStop':
        io.log('backend_stop_endpoint_called', { backend, ...metadata() });
        break;
      case 'logStopAll':
        io.print('\x1b[33m[Server]\x1b[0m Stopping all backends...');
        io.log('backend_stop_all_endpoint_called', metadata());
        break;
      case 'invalidTarget': return reply({ error: 'Invalid backend' }, 400);
      case 'startComfy': {
        io.extendTimeout();
        const result = await io.startComfy();
        const status = step(op, phase + 1, target, +('busy' in result && !!result.busy));
        if (status !== 200 && status !== 409) throw invalid();
        return reply(result, status);
      }
      case 'startToolkit': return reply(await io.startToolkit());
      case 'startGallery':
        io.allowGallery();
        return reply(await io.startGallery());
      case 'stopComfy': return reply(await io.stopComfy());
      case 'stopToolkit': return reply(await io.stopToolkit());
      case 'stopGallery': return reply(await io.stopGallery());
      case 'collectComfy': results.comfyui = await io.stopComfy(); break;
      case 'collectToolkit': results.aitoolkit = await io.stopToolkit(); break;
      case 'collectGallery': results.gallery = await io.stopGallery(); break;
      case 'complete':
        io.print('\x1b[32m[Server]\x1b[0m All backends stopped');
        return reply({ success: true, results });
      default: throw invalid();
    }
  }
  throw invalid();
}

export function evictionCount(size: number, limit: number) {
  return generationRules().toolActionResult(0, size, limit, 0);
}

export function toolCompletion(tool: Tool | undefined, action: string, error: boolean, failed: boolean, code: number | null,
  verified: boolean, malformedFailure: boolean) {
  const flags = +error | (+failed << 1) | (+(code === 0) << 2) | (+verified << 3) | (+malformedFailure << 4);
  const plan = generationRules().toolActionResult(1, token('backend', tool), token('action', action), flags);
  if (plan < 1 || plan > 5) throw invalid();
  return {
    status: plan <= 2 ? 'completed' as const : 'failed' as const,
    useSage: plan === 2, processError: plan === 3, exitError: plan === 5,
  };
}
