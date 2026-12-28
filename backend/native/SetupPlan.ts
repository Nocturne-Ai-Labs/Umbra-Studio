import { lstatSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { compareUmbraVersions } from '../../shared/appUpdate';
import type { ManagedFeatureStatus } from '../../updater/ManagedDependencyStatus';
import type { readModelSetupManifest } from '../../setup/ModelSetupCatalog';
import { closeBloodLane, runBlood } from './BloodSession';
import type { ManagedRepairStep } from '../../updater/ManagedDependencyRepair';
import type { BackgroundCompatibilityStatus } from '../../setup/BackgroundRemovalCompatibility';

type Version = { value: string; rank: number };
export type SetupDecision = {
  files: number[][];
  repairOrder: string[];
  minimumRequired: string;
  minimumFrontendRequired: string;
  minimumCommits: string[];
  suites: {
    target: string; pins: string[]; installedVersion: string; installedCommit: string; requiredVersion: Version;
    filesVerified: boolean; pythonDependenciesVerified: boolean; runtimeReadiness: 'held' | 'ready' | 'unverified';
  }[];
  groups: {
    id: string; selection: number[]; suites: number[]; workflowIds: string[]; modelProfiles: string[];
    holds: string[]; core: Version; frontend: Version; commits: string[]; coreVerified: boolean;
    repair: {
      label: string; featureIds: string[]; steps: ManagedRepairStep[]; filesVerified: boolean;
      issues: string[]; classes: string[]; api: string[]; official: string[];
    };
  }[];
};

// Setup is copied to a temporary session. Never take the executable from the
// session folder, --ui-source, a manifest, UMBRA_SOURCE_ROOT or an update stage.
// In source mode use the importing backend's own tree, just as the CLI does.
export function trustedSetupCore(runtimeRoot: string) {
  const dir = import.meta.dir;
  const sourceModule = basename(import.meta.path) === 'SetupPlan.ts'
    && basename(dir) === 'native' && basename(dirname(dir)) === 'backend';
  const root = sourceModule ? resolve(dir, '../..') : resolve(runtimeRoot, 'resources', 'app');
  const native = join(root, 'native'), bin = join(native, 'bin');
  const path = join(bin, process.platform === 'win32' ? 'umbra-core.exe' : 'umbra-core');
  const directories = sourceModule ? [root, native, bin] : [dirname(root), root, native, bin];
  if (directories.some(folder => !lstatSync(folder).isDirectory()) || !lstatSync(path).isFile()) {
    throw new Error('The managed Studio core is unavailable. Repair the application before checking dependencies.');
  }
  return root;
}

export async function planSetupDependencies(runtimeRoot: string, features: ManagedFeatureStatus[],
  models: ReturnType<typeof readModelSetupManifest>['models'],
  core: { installed: boolean; filesVerified: boolean; version: string; frontendVersion: string;
    installedCommit: string; pythonDependencies: { verified: boolean } },
  background: BackgroundCompatibilityStatus, backgroundTarget: string) {
  // Preserve the shared release comparator, including prerelease and build
  // metadata ties. Blood chooses the last declaration among equal maxima.
  const versions = new Set([core.version || '0.0.0', core.frontendVersion || '0.0.0']);
  for (const feature of features) {
    versions.add(feature.minimumComfyVersion);
    versions.add(feature.minimumFrontendVersion);
    for (const node of feature.customNodes) versions.add(node.requiredVersion);
  }
  const ranks = new Map<string, number>([['', 0]]);
  let previous = '', rank = 0;
  for (const value of [...versions].filter(Boolean).sort(compareUmbraVersions)) {
    if (!previous || compareUmbraVersions(previous, value) !== 0) rank++;
    ranks.set(value, rank);
    previous = value;
  }
  const version = (value: string) => ({ value, rank: ranks.get(value)! });
  const sourceRoot = trustedSetupCore(runtimeRoot);
  const lane = 'inspection';
  try {
    return await runBlood<SetupDecision>('setup-plan', {
      installed: core.installed && core.filesVerified,
      observation: {
        installedVersion: core.version, installedFrontendVersion: core.frontendVersion,
        installedCommit: core.installedCommit, pythonVerified: core.pythonDependencies.verified,
        background: background.status, backgroundVerified: background.verified, backgroundDetail: background.detail,
        backgroundVersion: background.versions['transparent-background'] || '', backgroundTarget,
      },
      core: ranks.get(core.version || '0.0.0'), frontend: ranks.get(core.frontendVersion || '0.0.0'),
      features: features.map(feature => ({
        id: feature.id, label: feature.label, builtins: feature.requiredBuiltinClasses,
        optIn: !!feature.optIn, profiles: feature.modelProfiles, workflows: feature.workflowIds,
        core: version(feature.minimumComfyVersion), frontend: version(feature.minimumFrontendVersion),
        commit: feature.minimumComfyCommit || '', commitVerified: !!feature.comfyCommitVerified,
        nodes: feature.customNodes.map(node => ({
          status: node.status, reason: node.reason || '', classes: node.requiredClasses,
          name: node.name, pin: node.minimumCommit, requiredVersion: version(node.requiredVersion),
          installedVersion: node.installedVersion, installedCommit: node.installedCommit,
          missing: node.status === 'missing', filesVerified: node.filesVerified,
          pythonDependenciesVerified: node.pythonDependencies.verified, runtimeReadiness: node.runtimeReadiness,
        })),
        dependencies: feature.runtimePackages.map(entry => ({
          missing: entry.status === 'missing', unverified: entry.moduleStatus === 'unverified', optional: !!entry.optional,
          enabled: !!entry.requiredWhen?.defaultEnabled, detail: entry.detail + ' ' + entry.reason,
        })),
      })),
      models: models.map(model => model.installPolicy === 'automatic'
        ? { automatic: true, profiles: model.profiles, keys: model.files.map(file => file.destination.toLowerCase()) }
        : { automatic: false, profiles: [], keys: [] }),
    }, { sourceRoot, lane });
  } finally {
    // An updater may next replace the application. Release the binary now.
    await closeBloodLane('setup-plan', lane, sourceRoot);
  }
}
