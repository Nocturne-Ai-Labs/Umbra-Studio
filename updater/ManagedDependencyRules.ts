import { stat } from 'node:fs/promises';
import { inspectionRules } from './ManagedPolicy';
import { collectManagedEvidence } from './ManagedProbe';

// Fresh source inspections can run before the first build. Packaged and
// detached callers require the embedded rules.
export function maintenanceRecipe(arg: string) {
  const toolkit = arg.includes('aitoolkit'), torch = arg.startsWith('update-pytorch-');
  const sage = /^install-sage-?attention-comfyui$/.test(arg);
  const migration = arg === 'update-python-comfyui' || arg === 'update-python-aitoolkit';
  const flags = inspectionRules()?.managedInstaller(0, +toolkit, +torch, +sage, +migration)
    ?? (+toolkit | (torch ? 2 : sage ? 4 : 0) | (migration ? 8 : 0));
  return { tool: flags & 1 ? 'AI-Toolkit' : 'ComfyUI', action: flags & 2 ? 'torch' : flags & 4 ? 'sage' : 'repair',
    pythonMigration: !!(flags & 8) } as const;
}

export function optionalHolds(dependencies: readonly { optional?: boolean; module: string; distribution: string }[]) {
  const api = inspectionRules();
  const optional: string[] = [];
  let triton = false;
  for (const dep of dependencies) {
    const code = api?.managedInstaller(1, +!!dep.optional, +(dep.module === 'triton'), 0, 0)
      ?? (!dep.optional ? 0 : dep.module === 'triton' ? 2 : 1);
    if (code) optional.push(dep.distribution);
    if (code === 2) triton = true;
  }
  if (triton) optional.push('triton', 'triton-windows');
  return optional;
}
export function repairArguments(kind: string, target: string) {
  const code = inspectionRules()?.managedInstaller(2, +(kind === 'package'), +(kind === 'comfyui'), 0, 0)
    ?? (kind === 'package' ? 1 : kind === 'comfyui' ? 2 : 3);
  switch (code) {
    case 1: return ['background-compatibility'];
    case 2: return ['managed-comfyui'];
    case 3: return ['comfy-node', target];
    default: throw new Error('Invalid managed installation step.');
  }
}

export function assertInventory(custom: boolean, interpreter = false, clean = false, valid = false) {
  const code = inspectionRules()?.managedInstaller(3, +custom, +interpreter, +clean, +valid)
    ?? (custom ? 1 : !interpreter ? 0 : !clean ? 2 : !valid ? 3 : 0);
  switch (code) {
    case 0: return;
    case 1: throw new Error('A custom PIP_CONSTRAINT is active. Review that policy before managed repair; it was not overridden.');
    case 2: throw new Error('Installed managed Python package versions are unavailable. No package repair was started.');
    default: throw new Error('Installed managed Python package versions are unverified. No package repair was started.');
  }
}

const families = new Map([['torch', 1], ['torchvision', 2], ['torchaudio', 2], ['triton', 3], ['triton-windows', 4], ['sageattention', 5]]);
const operations = ['', 'omit', 'release', 'freeze', 'minimum'];
export function localConstraints(input: {
  packages: { name: string; version: string }[]; optional: string[];
  action: string; platform: string; torchRequiresTriton: boolean;
}) {
  const api = inspectionRules();
  const held = new Set(input.optional), installed = new Set(input.packages.map(entry => entry.name));
  const action = ['repair', 'torch', 'sage'].indexOf(input.action) + 1;
  const os = input.platform === 'linux' ? 1 : input.platform === 'win32' ? 2 : 0;
  const torch = installed.has('torch'), requires = input.torchRequiresTriton;
  const choose = (optional: boolean, name: string, local = false) => {
    const kind = families.get(name) ?? (name.startsWith('nvidia-') ? 2 : 0);
    if (api) return api.managedConstraint(+optional, action, os, kind, +held.has(name), +local, +installed.has(name), +torch, +requires);
    const released = action === 2 && kind >= 1 && kind <= 3;
    const sage = action === 3 && (kind === 5 || kind === (os === 2 ? 4 : 3));
    if (optional) return +(!installed.has(name) && !released && !sage && !(kind === 3 && os === 1 && (!torch || requires)));
    return sage ? 1 : released ? 2 : action !== 1 || held.has(name) || local ? 3 : 4;
  };
  return {
    modes: input.packages.map(({ name, version }) => operations[choose(false, name, version.includes('+'))]),
    block: input.optional.flatMap((name, index) => choose(true, name) ? [index] : []),
  };
}

export const enum Flow {
  Begin, Observe, Idle, Intent, Recheck, Install, Verify, Complete, Preserve, Skip, Changed, Missing, Held,
}
export const enum Probe { Done, Snapshot, Classes, Pipelines, Official, Confirm, Frontend }

type ModelFile = { destination: string; bytes: number };
type Observed = { isFile(): boolean; size: number };

// Deduplicate normalized paths for this observation only. A model may be
// declared by several workflows, with different sizes and output orders.
export async function observeModelFiles(files: number[][], declarations: readonly ModelFile[],
  resolveFile: (name: string) => string, inspect: (path: string) => Promise<Observed> = path => stat(path)) {
  const api = inspectionRules();
  const targets = new Map<string, number>();
  const rows = files.map(indices => indices.map(i => {
    const file = declarations[i];
    const target = resolveFile(file.destination);
    if (!targets.has(target)) targets.set(target, targets.size);
    return targets.get(target)!;
  }));
  const sizes = await collectManagedEvidence([...targets.keys()], async path => {
    try {
      const info = await inspect(path);
      return info.isFile() ? info.size : null;
    } catch { return null; }
  });
  return rows.map((row, i) => {
    const missing: string[] = [];
    for (const [j, slot] of row.entries()) {
      const file = declarations[files[i][j]], size = sizes[slot];
      const valid = api ? api.managedModelFile(+(size !== null), size ?? 0, file.bytes) : size !== null && size === file.bytes;
      if (!valid) missing.push(file.destination);
    }
    return missing;
  });
}
