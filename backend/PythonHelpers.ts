import { readFile, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { closeBloodLane, runBlood } from './native/BloodSession';
import { trustedSetupCore } from './native/SetupPlan';
import { bundledHelperPython, bundledHelperRoot, helperPolicyHash } from '../shared/bundledPythonHelpers';
import policy from '../defaults/PythonHelpers/manifest.json';

const execute = promisify(execFile);
async function observeBundle(python: string, script: string) {
  const { stdout } = await execute(python, ['-I', '-B', '-c', script], {
    encoding: 'utf8', windowsHide: true, timeout: 15_000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024,
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', HF_HUB_OFFLINE: '1', PIP_NO_INDEX: '1' },
  });
  return stdout;
}

async function probeHelpers(runtimeRoot: string, observe: typeof observeBundle) {
  const python = bundledHelperPython(runtimeRoot);
  const result = { ready: false, modelsIncluded: false, pythonVersion: policy.pythonVersion, packages: [] as { name: string; version: string }[],
    detail: 'WD Tagger dependencies, pandas and image/ONNX utilities. Tagger models and larger PyTorch helpers are separate downloads through Setup.' };
  if (!python) return result;
  try {
    const installed = JSON.parse(await readFile(join(bundledHelperRoot(runtimeRoot), 'installed.json'), 'utf8'));
    if (installed.policySha256 !== helperPolicyHash()) return result;
    const script = `import importlib,importlib.metadata as m,json,sys\nfor name in ${JSON.stringify(policy.modules)}: importlib.import_module(name)\nprint(json.dumps({'python':sys.version.split()[0],'packages':[{'name':name,'version':m.version(name)} for name in ${JSON.stringify(policy.packages.map(name => name.split('==')[0]))}]}))`;
    const parsed = JSON.parse(await observe(python, script));
    const sourceRoot = trustedSetupCore(runtimeRoot);
    const lane = 'bundled';
    try {
      result.ready = await runBlood<boolean>('helper-probe', {
        python: parsed.python, packages: parsed.packages, required: policy.pythonVersion, pins: policy.packages,
      }, { sourceRoot, lane });
      result.pythonVersion = parsed.python;
      result.packages = parsed.packages;
    } finally {
      await closeBloodLane('helper-probe', lane, sourceRoot);
    }
  } catch { /* A damaged bundle remains unverified; explicit managed Setup is available. */ }
  return result;
}

export function createHelperInspector(observe = observeBundle) {
  const statusCache = new Map<string, { at: number; key: string; value: ReturnType<typeof probeHelpers> }>();
  return async function inspect(runtimeRoot: string) {
    let key = '';
    try {
      const info = await stat(join(bundledHelperRoot(runtimeRoot), 'installed.json'));
      key = String(info.mtimeMs) + '/' + info.size;
    } catch { /* Missing bundle. */ }
    const cached = statusCache.get(runtimeRoot);
    if (cached?.key === key && Date.now() - cached.at < 30_000) return cached.value;
    // Share the pending probe as well as its result. An older completion must
    // never replace an entry for a newly installed manifest.
    const entry = { key, at: Infinity, value: probeHelpers(runtimeRoot, observe) };
    if (statusCache.size >= 16) statusCache.delete(statusCache.keys().next().value!);
    statusCache.set(runtimeRoot, entry);
    try { return await entry.value; }
    finally { entry.at = Date.now(); }
  };
}

export const inspectBundledPythonHelpers = createHelperInspector();
