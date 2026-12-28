import { managedPin, managedStep, ManagedAction } from './ComfyNodePolicy';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { managedChildPath, type ManagedNodeRequirement } from './ManagedToolRequirements';
import { gitMaintenanceFailure, sameGitCheckout } from './GitMaintenance';

type GitResult = { status: number | null; stdout: string; stderr?: string };
type GitRunner = (args: string[], cwd: string) => GitResult;
export type ManagedNodeRepairHooks = {
  git?: GitRunner;
  beforeUpdate?: (nodePath: string) => void;
  afterUpdate?: (nodePath: string) => void;
  log?: (message: string) => void;
};

export function repairManagedNodeCheckout(
  nodesRoot: string,
  node: { name: string; repo: string },
  requirements: ManagedNodeRequirement[],
  hooks: ManagedNodeRepairHooks = {},
): string {
  if (!requirements.length || requirements.some((requirement) => requirement.name !== node.name)) {
    throw new Error('The custom node has no declared managed requirement.');
  }
  const nodePath = managedChildPath(nodesRoot, node.name);
  const git: GitRunner = hooks.git || ((args, cwd) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
    return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || result.error?.message };
  });
  const checked = (args: string[], cwd = nodePath) => {
    const result = git(args, cwd);
    if (result.status !== 0) throw new Error(`Managed ${node.name} repair failed: git ${args[0]}. ${result.stderr?.trim() || 'Review Git access and retry.'}`);
    return result.stdout.trim();
  };
  const cloned = !existsSync(nodePath);
  if (cloned) {
    // Populate the initial checkout so a later fetch failure leaves a clean,
    // retryable tree rather than tracked deletions that resemble user edits.
    checked(['clone', '--', node.repo, node.name], nodesRoot);
  }
  const topLevel = git(['rev-parse', '--show-toplevel'], nodePath);
  if (topLevel.status !== 0) throw new Error(gitMaintenanceFailure(node.name, topLevel.stderr || ''));
  if (!sameGitCheckout(topLevel.stdout.trim(), nodePath)) {
    throw new Error(`${node.name} is not an independent Git checkout. Its local files were preserved.`);
  }
  const head = checked(['rev-parse', 'HEAD']);
  const commits = [...new Set(requirements.map((requirement) => requirement.minimumCommit))];
  const contains = (ancestor: string, descendant: string) => ancestor === descendant
    || git(['merge-base', '--is-ancestor', ancestor, descendant], nodePath).status === 0;
  const covered = commits.every(commit => contains(commit, head));
  const complete = covered && existsSync(managedChildPath(nodePath, '__init__.py'));
  if (managedStep('existing', cloned, covered, complete) === ManagedAction.Reuse) {
    hooks.afterUpdate?.(nodePath);
    hooks.log?.(`${node.name}: installed commit already includes all reviewed requirements.`);
    return head;
  }
  for (const commit of commits) checked(['fetch', 'origin', commit]);
  const target = managedPin(commits, contains);
  const decision = managedStep('target', cloned, !!target, !!target && !cloned && contains(head, target));
  if (decision === ManagedAction.Incompatible || !target) throw new Error(`${node.name} has incompatible managed pins; update Umbra Studio before repairing this suite.`);
  if (decision === ManagedAction.Diverged) throw new Error(`${node.name} has local or divergent commits. Its checkout was preserved; review it before retrying.`);

  let patchRemoved = false;
  try {
    if (decision === ManagedAction.Prepare) hooks.beforeUpdate?.(nodePath);
    patchRemoved = true;
    const clean = decision !== ManagedAction.Prepare || !checked(['status', '--porcelain', '--untracked-files=no']);
    if (managedStep('local', cloned, clean) === ManagedAction.Dirty) {
      throw new Error(`${node.name} contains local tracked changes. Save or review them before retrying; Setup did not overwrite them.`);
    }
    // An intervening local commit can leave a perfectly clean tree while
    // invalidating the ancestry check above. Never detach from that revision.
    if (managedStep('revision', cloned, checked(['rev-parse', 'HEAD']) === head) !== ManagedAction.Checkout) {
      throw new Error(`${node.name} changed during repair. Its checkout was preserved. Review the current commit before retrying.`);
    }
    // A non-forced checkout also refuses collisions with user-owned untracked files.
    checked(['checkout', '--detach', target]);
    hooks.log?.(`${node.name}: installed reviewed commit ${target}.`);
    return target;
  } finally {
    if (patchRemoved) hooks.afterUpdate?.(nodePath);
  }
}
