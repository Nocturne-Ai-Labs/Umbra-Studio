import { randomBytes, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { captionProgressReader } from '../DatasetTaggingProgress';
import { CaptionAdmission, CaptionAttempt } from './CaptionInputRules';
import { generationRules } from './GenerationRules';
import { runBlood } from './BloodSession';
import { parseStoredJson } from './UploadJson';
import { setImmediate as yieldTurn } from 'node:timers/promises';

export interface WaifuTaggerRunOptions {
  device?: 'auto' | 'cpu' | 'cuda';
  onProgress?: (progress: { completed: number; failed: number; filename: string }) => void;
  imagePath: string;
  modelRepo: string;
  generalThreshold: number;
  characterThreshold: number;
  ratingThreshold: number;
  generalMcutEnabled: boolean;
  characterMcutEnabled: boolean;
  maxTags: number;
}

export interface NaturalCaptionRunOptions {
  onProgress?: WaifuTaggerRunOptions['onProgress'];
  imagePaths: string[];
  modelRepo: string;
  device: 'auto' | 'cpu' | 'cuda';
  maxNewTokens: number;
}

// Large replies share the cooperative Blood structural scanner used by
// Studio uploads. A helper can also surround a complete JSON line with logs.
async function parseJsonFromProcessOutput(raw: string) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) throw new Error('No JSON output');
  try {
    return await parseStoredJson(trimmed);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    // Python helpers may log progress or warnings around their reply.
    // Search backwards without splitting a large manifest response into
    // an array of every previous progress record.
    let deadline = performance.now() + 4;
    let lines = 0;
    for (let end = trimmed.length; end > 0;) {
      const newline = trimmed.lastIndexOf('\n', end - 1);
      if (newline < 0 && end === trimmed.length) break;
      const line = trimmed.slice(newline + 1, end).trim();
      if (line) {
        try { return await parseStoredJson(line); } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
        }
      }
      if ((++lines & 255) === 0 && performance.now() >= deadline) {
        await yieldTurn();
        deadline = performance.now() + 4;
      }
      end = newline;
    }
  }
  throw new Error('Invalid JSON output');
}

type TaggerSettings = Omit<WaifuTaggerRunOptions, 'imagePath'>;
type Candidate = { command: string; prefixArgs: string[] };
type Interpreter = {
  area: 'configured' | 'helpers' | 'bundled' | 'runtime' | 'comfy' | 'path';
  leaf: string; prefixArgs: string[]; group: number; receipt: string;
};
type Lookup = { roots: ('root' | 'app' | 'source' | 'user')[]; path: string };
type Plan = {
  candidates: Interpreter[]; comfy: number | null; fallback: string;
  task: number; script: Lookup; modelRoot: Lookup; temp: Lookup; folder: string | null; manifestPrefix: string;
  beforeRoot: string[]; afterRoot: string[]; inputFlag: string;
  failureCount: number; failureMessage: string; mcutBlocked: boolean;
};
type Launch = Plan & { comfyRoot: string };
type Host = {
  root: string; source: string; user: string; tools: string;
  windows: boolean; configured: () => string; waifuRoot: () => string; captionRoot: () => string;
  which: (command: string) => boolean;
  capture: (command: string, args: string[], cwd: string, progress?: (chunk: string) => void) =>
    Promise<{ code: number | null; stdout: string; stderr: string; error?: string }>;
};

const exists = async (path: string) => {
  try { await fs.access(path); return true; } catch { return false; }
};

async function locate(host: Host, lookup: Lookup, required = false) {
  const roots = { root: host.root, app: join(host.root, 'resources', 'app'), source: host.source, user: host.user };
  const paths = [...new Set(lookup.roots.map(key => join(roots[key], lookup.path)))];
  if (!required && paths.length === 1) return paths[0];
  const found = await Promise.all(paths.map(exists));
  return paths.find((_, i) => found[i]) || (required ? '' : paths[0]);
}

// The plan currently contains at most 19 commands. One synchronous
// frame per probe batch, with no async yield while the buffer is borrowed.
let candidatePtr: number | undefined;
function selectedCandidates(plan: Launch, probes: (Candidate | undefined)[]): Candidate[] {
  if (probes.length > 31) throw new Error('Too many caption runtime candidates.');
  const api = generationRules();
  candidatePtr ||= api.blood_alloc(31 * 4, 16);
  if (!candidatePtr) throw new Error('Unable to allocate caption command storage.');
  const rows = new Uint32Array(api.memory.buffer, candidatePtr, probes.length);
  const identities = new Map<string, number>();
  for (let i = 0; i < rows.length; i++) {
    const item = probes[i];
    if (!item) { rows[i] = 0; continue; }
    const key = item.command + '::' + item.prefixArgs.join(' ');
    let id = identities.get(key);
    if (!id) {
      id = identities.size + 1;
      identities.set(key, id);
    }
    rows[i] = id | (plan.candidates[i].group << 8);
  }
  const mask = api.captionCandidates(candidatePtr, rows.length);
  if (!mask) return [{ command: plan.fallback, prefixArgs: [] }];
  return probes.filter((row, i): row is Candidate => !!row && !!(mask & (1 << i)));
}

async function resolveInterpreters(host: Host, plan: Launch): Promise<Candidate[]> {
  const helpers = join(host.root, 'Runtime', 'PythonHelpers');
  const roots = { helpers, bundled: join(helpers, 'bundled'), runtime: host.root, comfy: plan.comfyRoot };
  const configured = host.configured().trim();
  const available = new Map<string, Promise<boolean>>();
  const probes = await Promise.all(plan.candidates.map(async ({ area, leaf, prefixArgs, receipt }) => {
    if (area === 'bundled' && !await exists(join(roots.bundled, receipt))) return;
    const command = area === 'configured' ? configured : area === 'path' ? leaf
      : roots[area] && join(roots[area], leaf);
    if (!command) return;
    let found = available.get(command);
    if (!found) {
      found = /[\\/]/.test(command) ? exists(command) : Promise.resolve(host.which(command));
      available.set(command, found);
    }
    if (await found) return { command, prefixArgs };
  }));
  return selectedCandidates(plan, probes);
}

type Capture = Awaited<ReturnType<Host['capture']>>;

// Only status bits cross the synchronous rules boundary. In particular,
// a successful batch never joins stdout to stderr or copies its JSON.
async function readAttempt(task: number, run: Capture, command: string, prefix: string[]) {
  const { captionAttempt } = generationRules();
  const facts = +!!run.error | (+(run.code !== 0) << 1) | (+!!run.stdout << 2) | (+!!run.stderr << 3);
  let action = captionAttempt(task, facts);
  let invalid: Error | undefined;
  let parsed: any;
  if (action === CaptionAttempt.ParseStdout || action === CaptionAttempt.ParseStderr) {
    try {
      parsed = await parseJsonFromProcessOutput(action === CaptionAttempt.ParseStdout ? run.stdout : run.stderr);
    } catch (error: any) { invalid = error; }
    action = captionAttempt(task, 16 | (+!invalid << 5) | (+Array.isArray(parsed?.results) << 6));
  }
  const label = () => [command, ...prefix].join(' ') + ': ';
  switch (action) {
    case CaptionAttempt.Accept: return { parsed };
    case CaptionAttempt.Invalid: throw invalid;
    case CaptionAttempt.Missing: throw new Error('Tagger returned no image results.');
    case CaptionAttempt.RetryInvalid: return { failure: label() + (invalid?.message || 'Invalid JSON response') };
    case CaptionAttempt.RetryMissing: return { failure: label() + 'Caption process returned no results' };
    case CaptionAttempt.RawError: return { failure: run.error! };
    case CaptionAttempt.LaunchError: return { failure: label() + run.error };
    case CaptionAttempt.ExitCode: return { failure: command + ': exit ' + run.code };
    case CaptionAttempt.ExitStdout: return { failure: command + ': ' + run.stdout };
    case CaptionAttempt.ExitStderr: return { failure: command + ': ' + run.stderr };
    case CaptionAttempt.ExitCombined:
      return { failure: label() + ((run.stdout + '\n' + run.stderr).trim() || 'exit ' + run.code) };
    default: throw new Error('Invalid caption helper state.');
  }
}

export function createCaptionRuntime(host: Host, models: Pick<ReadonlySet<string>, 'has'>) {
  const planFor = async (kind: 'single' | 'batch' | 'natural' | 'python', options?: TaggerSettings | NaturalCaptionRunOptions) => {
    const tag = options && 'maxTags' in options ? options : undefined;
    // Snapshot the approved model and its argument values together,
    // before the first asynchronous directory read.
    const model = options?.modelRepo;
    if (tag && !models.has(model!)) throw new Error('Unsupported tagger model.');
    const request = {
      kind, windows: host.windows, model, device: options?.device,
      general: String(tag?.generalThreshold), character: String(tag?.characterThreshold),
      rating: String(tag?.ratingThreshold), generalMcut: !!tag?.generalMcutEnabled, characterMcut: !!tag?.characterMcutEnabled,
      maximum: String(options && 'maxNewTokens' in options ? options.maxNewTokens : tag?.maxTags),
    };
    const entries = await fs.readdir(host.tools, { withFileTypes: true }).catch(() => []);
    const dirs = entries.filter(e => e.isDirectory()).map(e => e.name);
    const plan = await runBlood<Plan>('caption-runtime', { ...request, tools: dirs.map(name => name.toLowerCase()) });
    return { ...plan, comfyRoot: plan.comfy == null ? '' : join(host.tools, dirs[plan.comfy]) };
  };

  async function invoke(plan: Launch, script: string, input: string, model: string,
    progress?: WaifuTaggerRunOptions['onProgress']) {
    const failures: string[] = [];
    const args = [script, plan.inputFlag, input, ...plan.beforeRoot, model, ...plan.afterRoot];
    for (const { command, prefixArgs } of await resolveInterpreters(host, plan)) {
      let reader = plan.manifestPrefix ? captionProgressReader(progress) : undefined;
      let run: Capture;
      try {
        run = await host.capture(command, [...prefixArgs, ...args], host.root,
          reader ? chunk => reader?.(chunk) : undefined);
      } finally {
        // A delayed chunk from a failed interpreter cannot advance a retry.
        reader = undefined;
      }
      const result = await readAttempt(plan.task, run, command, prefixArgs);
      if ('parsed' in result) return result.parsed;
      if (failures.length === plan.failureCount) failures.shift();
      failures.push(result.failure);
    }
    throw new Error(plan.failureMessage + ' ' + failures.join(' | '));
  }

  async function launch(kind: 'single' | 'batch' | 'natural', images: string[], options: TaggerSettings | NaturalCaptionRunOptions) {
    const plan = await planFor(kind, options);
    const script = await locate(host, plan.script, true);
    const { captionAdmission } = generationRules();
    const flags = +!!script | (+plan.mcutBlocked << 1) | (+(plan.folder == null) << 5);
    const route = captionAdmission(plan.task, flags);
    switch (route) {
      case CaptionAdmission.BatchScriptMissing: throw new Error('Tagger script is missing.');
      case CaptionAdmission.McutBlocked: throw new Error('MCUT is not supported by PixAI Tagger. Disable MCUT for this model.');
      case CaptionAdmission.TagScriptMissing: throw new Error('Tagger script not found: ' + join(host.root, plan.script.path));
      case CaptionAdmission.NaturalScriptMissing: throw new Error('Natural caption script not found: ' + join(host.root, plan.script.path));
      case CaptionAdmission.InvalidFolder: throw new Error('Invalid natural caption model folder.');
      case CaptionAdmission.Batch:
      case CaptionAdmission.Single:
      case CaptionAdmission.CheckModel: break;
      default: throw new Error('Invalid caption launch plan.');
    }
    const natural = route === CaptionAdmission.CheckModel;
    let model = (natural ? host.captionRoot() : host.waifuRoot()).trim() || await locate(host, plan.modelRoot);
    if (natural) {
      model = join(model, plan.folder!);
      const installed = !!plan.folder && await exists(join(model, 'config.json'));
      const ready = captionAdmission(plan.task, flags | 4 | (+!!plan.folder << 3) | (+installed << 4));
      if (ready !== CaptionAdmission.Natural) {
        throw new Error('Natural caption model is not installed at ' + model + '. Run "bun run models:caption:download" from the Umbra source folder.');
      }
    }
    if (route === CaptionAdmission.Single) return invoke(plan, script, images[0], model);
    const temp = await locate(host, plan.temp);
    await fs.mkdir(temp, { recursive: true });
    const nonce = natural ? Date.now() + '-' + randomBytes(5).toString('hex') : randomUUID();
    const path = join(temp, plan.manifestPrefix + nonce + '.json');
    const file = await fs.open(path, 'wx', 0o600);
    try {
      try {
        await file.writeFile(JSON.stringify({ images: images.map(path => ({ filename: basename(path), path })) }), 'utf8');
      } finally { await file.close(); }
      return await invoke(plan, script, path, model, options.onProgress);
    } finally { await fs.rm(path, { force: true }).catch(() => undefined); }
  }

  async function runTaggerBatch(images: string[], options: TaggerSettings) {
    const parsed = await launch('batch', images, options);
    const results = new Map<string, { result?: any; error?: string }>();
    for (const entry of parsed.results) {
      results.set(String(entry.filename || ''), { result: entry.result, error: entry.error });
    }
    return results;
  }
  return {
    getPythonCommandCandidates: async () => resolveInterpreters(host, await planFor('python')),
    runTaggerBatch,
    tag: (options: WaifuTaggerRunOptions) => launch('single', [options.imagePath], options),
    caption: (options: NaturalCaptionRunOptions) => launch('natural', options.imagePaths, options),
  };
}

const extensions = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif']);
export const captionUploadLimit = 32 * 1024 * 1024;
export const captionSuffix = (name: string) => {
  const suffix = extname(name).toLowerCase();
  return extensions.has(suffix) ? suffix : '.png';
};

const formats = [null, 'jpeg', 'png', 'webp', 'gif', 'bmp'] as const;
let headerPtr: number | undefined;
export function captionFormat(data: Uint8Array) {
  if (data.length < 12) return null;
  const api = generationRules();
  headerPtr ||= api.blood_alloc(12, 16);
  if (!headerPtr) throw new Error('Unable to allocate caption header storage.');
  new Uint8Array(api.memory.buffer, headerPtr, 12).set(data.subarray(0, 12));
  return formats[api.captionHeader(headerPtr, 12)] ?? null;
}

async function readCaptionHeader(path: string) {
  const file = await fs.open(path, 'r');
  try {
    const head = Buffer.alloc(12);
    for (let offset = 0; offset < head.length;) {
      const { bytesRead } = await file.read(head, offset, head.length - offset, offset);
      if (!bytesRead) return null;
      offset += bytesRead;
    }
    return captionFormat(head);
  } finally { await file.close(); }
}

export async function captionFileIssue(path: string, display: string, kind: 'natural' | 'tag') {
  const stat = path ? await fs.stat(path).catch(() => null) : null;
  const size = stat?.size ?? 0;
  const extension = extname(path).toLowerCase();
  const location = kind === 'tag' ? { path: display } : {};
  switch (generationRules().captionFile(+!!stat, +!!stat?.isFile(), size, +extensions.has(extension))) {
    case 1: return { status: 404, body: { error: 'Image file not found', path: display } };
    case 2: return { status: 400, body: { error: 'Not a file' } };
    case 3: return { status: 400, body: { error: 'Image file is empty', ...location } };
    case 4: return { status: 413, body: { error: 'Image file is too large. Max 32 MB.', ...location, size } };
    case 5: return { status: 400, body: { error: 'Unsupported image type: ' + (extension || 'unknown') } };
  }
  if (await readCaptionHeader(path).catch(() => null)) return null;
  return { status: 400, body: kind === 'natural'
    ? { error: 'Natural captioning could not identify this image file.' }
    : { error: 'Waifu tagger could not identify this image file. The file may be incomplete, a placeholder, or a non-image saved with an image extension.', ...location, size } };
}
