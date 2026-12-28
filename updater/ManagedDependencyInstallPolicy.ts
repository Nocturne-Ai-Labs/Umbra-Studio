import { assertInventory, localConstraints, maintenanceRecipe, optionalHolds } from './ManagedDependencyRules';
import { tritonRecipe } from './ManagedPolicy';
import { planSetupPolicy } from '../backend/native/SetupPolicy';
import { managedProbe } from './ManagedProbe';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { managedChildPath, type ManagedRuntimePackage } from '../setup/ManagedToolRequirements';

type InstalledDistribution = { name: string; version: string; tritonRequirement?: string };
export type ManagedMaintenanceAction = 'repair' | 'torch' | 'sage';

export function managedMaintenanceAction(arg: string): { tool: 'ComfyUI' | 'AI-Toolkit'; action: ManagedMaintenanceAction; pythonMigration: boolean } {
  return maintenanceRecipe(arg);
}

export const REVIEWED_SAGE_SOURCE = 'git+https://github.com/thu-ml/SageAttention.git@eb615cf6cf4d221338033340ee2de1c37fbdba4a';

export function reviewedSageTriton(torch: string, platform: string, metadataPin = ''): string {
  // Blood gives exact Linux wheel metadata precedence and selects the
  // reviewed compatibility row. The host alone formats installation text.
  const recipe = tritonRecipe(torch, platform, metadataPin);
  if (recipe === 9) return metadataPin;
  if (recipe === 10) throw new Error(`SageAttention maintenance is held: Torch ${torch} needs Triton 3.1, which has no reviewed Windows CPython 3.13 wheel. Update the managed Python/Torch stack before retrying. Existing packages were preserved.`);
  if (recipe < 1 || recipe > 8) throw new Error(`SageAttention maintenance is held: Torch ${torch || 'unavailable'} has no reviewed Triton compatibility pin in this Setup version. Existing packages were preserved.`);
  if (platform === 'win32') {
    // Reviewed Windows CPython 3.13 x64 wheel releases, indexed by Triton minor.
    const wheels = ['', '', '3.2.0.post21', '3.3.1.post21', '3.4.0.post21', '3.5.1.post24', '3.6.0.post26', '3.7.1.post27', '3.8.0.post29'];
    if (!wheels[recipe]) throw new Error('A reviewed Windows Triton wheel is required.');
    return 'triton-windows==' + wheels[recipe];
  }
  return `triton>=3.${recipe}.0,<3.${recipe + 1}`;
}

export function invalidateManagedPythonSetupEvidence(runtimeRoot: string, target: string): void {
  const comfyRoot = join(runtimeRoot, 'Tools', 'ComfyUI');
  const root = target === 'ComfyUI' ? comfyRoot : managedChildPath(join(comfyRoot, 'custom_nodes'), target);
  const marker = join(root, target === 'ComfyUI' ? '.requirements_installed' : '.umbra-requirements-installed');
  if (!existsSync(marker)) return;
  const content = readFileSync(marker, 'utf8');
  const cache = join(runtimeRoot, 'User', 'Cache', 'UmbraUpdater');
  mkdirSync(cache, { recursive: true });
  writeFileSync(join(cache, `requirements-evidence-${randomUUID()}.json`), JSON.stringify({ target, priorMarker: content, updatedAt: new Date().toISOString() }), { flag: 'wx' });
  // Setup's unchanged-hash fast path cannot repair a subsequently damaged environment.
  // Retain the old evidence, then invalidate only its generated marker so the existing installer does the sync.
  if (readFileSync(marker, 'utf8') !== content) throw new Error('Managed Python Setup evidence changed during admission. Review and retry.');
  unlinkSync(marker);
}

function distributionEvidence(installed: InstalledDistribution[], optional: string[], action: ManagedMaintenanceAction, platform: string) {
  const normalize = (name: string) => name.toLowerCase().replace(/[-_.]+/g, '-');
  const packages = new Map<string, string>();
  for (const entry of installed) {
    if (!entry || typeof entry.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(entry.name)
      || typeof entry.version !== 'string' || !/^[0-9][A-Za-z0-9.!+_-]*$/.test(entry.version)) {
      throw new Error('Managed Python package versions could not be safely constrained. Existing packages were preserved; review Setup before retrying.');
    }
    const name = normalize(entry.name);
    if (packages.has(name) && packages.get(name) !== entry.version) throw new Error(`Multiple installed versions of ${name} need review before managed repair.`);
    packages.set(name, entry.version);
  }
  const held = new Set(optional.map(normalize));
  for (const name of held) if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error('Invalid optional dependency hold.');
  const torch = installed.find(entry => normalize(entry.name) === 'torch');
  // Keep the same locale collation and reviewed platform table across native
  // planning and a first-time bootstrap with no core executable.
  return {
    action, platform, optional: [...held],
    packages: [...packages].sort(([a], [b]) => a.localeCompare(b)).map(([name, version]) => ({ name, version })),
    torchRequiresTriton: /^triton==\d+\.\d+\.\d+$/.test(torch?.tritonRequirement || ''),
    sageTriton: action === 'sage' ? reviewedSageTriton(torch?.version || '', platform, torch?.tritonRequirement) : '',
  };
}

type DistributionEvidence = ReturnType<typeof distributionEvidence>;
type Constraints = { modes: string[]; block: number[] };

function renderConstraints(input: DistributionEvidence, { modes, block }: Constraints) {
  const invalid = new Error('Invalid managed Python package plan. Existing packages were preserved.');
  if (!Array.isArray(modes) || !Array.isArray(block) || modes.length !== input.packages.length) throw invalid;
  const lines: string[] = [];
  for (const [i, { name, version }] of input.packages.entries()) {
    switch (modes[i]) {
      case 'omit': break;
      case 'release': lines.push(name + '>=' + version.split('+')[0]); break;
      case 'freeze': lines.push(name + '==' + version); break;
      case 'minimum': lines.push(name + '>=' + version); break;
      default: throw invalid;
    }
  }
  for (const index of block) {
    if (!Number.isInteger(index) || !input.optional[index]) throw invalid;
    lines.push(input.optional[index] + '<0');
  }
  if (input.sageTriton) lines.push('sageattention==2.2.0', input.sageTriton);
  return lines.join('\n') + '\n';
}

// The synchronous bootstrap API remains usable before the native core exists.
export function managedDependencyConstraints(installed: InstalledDistribution[], optional: string[], action: ManagedMaintenanceAction = 'repair', platform: string = process.platform): string {
  const facts = distributionEvidence(installed, optional, action, platform);
  return renderConstraints(facts, localConstraints(facts));
}

export async function planManagedDependencyConstraints(runtimeRoot: string, installed: InstalledDistribution[], optional: string[], action: ManagedMaintenanceAction, platform: string = process.platform) {
  const facts = distributionEvidence(installed, optional, action, platform);
  const { sageTriton: _, ...evidence } = facts;
  const result = await planSetupPolicy(runtimeRoot, { operation: 'constraints', ...evidence }, () => localConstraints(facts));
  return renderConstraints(facts, result);
}

export async function prepareManagedDependencyInstallPolicy(runtimeRoot: string, dependencies: ManagedRuntimePackage[], selection: { tool: 'ComfyUI' | 'AI-Toolkit'; action: ManagedMaintenanceAction } = { tool: 'ComfyUI', action: 'repair' }): Promise<{ path: string; cleanup: () => void }> {
  assertInventory(!!process.env.PIP_CONSTRAINT?.trim());
  const python = join(runtimeRoot, 'Tools', selection.tool, 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  let installed: InstalledDistribution[] = [];
  if (existsSync(python)) {
    const script = "import importlib.metadata as m,json\ntry:\n from packaging.requirements import Requirement\nexcept ImportError:\n from pip._vendor.packaging.requirements import Requirement\nresult=[]\nfor d in m.distributions():\n entry={'name':d.metadata['Name'],'version':d.version}\n if entry['name'].lower()=='torch':\n  pins=[r.name+str(r.specifier) for text in d.requires or [] for r in [Requirement(text)] if r.name=='triton' and (not r.marker or r.marker.evaluate())]\n  if len(pins)==1: entry['tritonRequirement']=pins[0]\n result.append(entry)\nprint(json.dumps(result))";
    const probe = await managedProbe(python, ['-I', '-c', script]);
    const clean = probe.status === 0 && !probe.error;
    let data: unknown;
    if (clean) {
      try { data = JSON.parse(probe.stdout.trim()); } catch { /* Invalid inventory holds repair. */ }
    }
    assertInventory(false, true, clean, Array.isArray(data));
    installed = data as InstalledDistribution[];
  }
  const optional = optionalHolds(dependencies);
  const content = await planManagedDependencyConstraints(runtimeRoot, installed, optional, selection.action);
  const cache = join(runtimeRoot, 'User', 'Cache', 'UmbraUpdater');
  mkdirSync(cache, { recursive: true });
  const path = join(cache, `dependency-constraints-${randomUUID()}.txt`);
  writeFileSync(path, content, { flag: 'wx' });
  return { path, cleanup: () => unlinkSync(path) };
}
