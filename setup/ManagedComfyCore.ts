import { spawnSync } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { compareUmbraVersions, normalizeUmbraVersion } from '../shared/appUpdate';
import { inspectionRules } from '../updater/ManagedPolicy';
import { compareReviewedVersions, reviewedCoreVersion, reviewedPins, validMetadata } from '../updater/ManagedInspection';
import { sameGitCheckout } from './GitMaintenance';

type GitResult = { status: number | null; stdout: string; stderr?: string };
type GitRunner = (args: string[], cwd: string) => GitResult;

const enum Step {
  Start = 0, Root = 1, Clean = 2, Head = 3, Pins = 4, Installed = 5,
  Fetch = 6, Stable = 7, FetchPins = 8, Coverage = 9, Shallow = 10, Deepen = 11, RetryInstalled = 12,
  Candidate = 13, Advance = 14, Version = 15, Ancestry = 16, Official = 17, Confirm = 18,
  RecheckRoot = 19, RecheckClean = 20, RecheckHead = 21, Checkout = 22, Verify = 23,
  Updated = 24, Unchanged = 25, Retain = 26,
}
const enum Facts { Sufficient = 1, Valid = 2, Official = 4, Pinned = 8, Keeping = 16 }

// Only before the first source build. Packaged and detached repairs must
// use the embedded policy. Even bootstrap has the same fixed Git surface.
function bootstrap(done: Step, flags: number, result: number, more: number): number {
  const ok = result === 1;
  const enough = flags & Facts.Sufficient, pins = flags & Facts.Pinned;
  if ((done === Step.RetryInstalled || done === Step.Candidate) && result === 2) return -12;
  switch (done) {
    case Step.Root: case Step.RecheckRoot: return ok ? done + 1 : -1;
    case Step.Clean: case Step.RecheckClean: return ok ? done + 1 : -2;
    case Step.Head: return ok ? Step.Pins : -3;
    case Step.Pins:
      if (!ok) return -4;
      if (enough) return pins ? Step.Installed : Step.Retain;
      return flags & Facts.Valid ? Step.Fetch : -5;
    case Step.Installed: return ok ? Step.Retain : flags & Facts.Valid ? Step.Fetch : -5;
    case Step.Stable: return !ok ? -3 : pins ? Step.FetchPins : Step.Candidate;
    case Step.Coverage: if (!ok) return Step.Shallow; break;
    case Step.Shallow: if (ok) return Step.Deepen; break;
    case Step.Deepen: break;
    case Step.RetryInstalled: return ok ? Step.Retain : Step.Candidate;
    case Step.Candidate: return ok ? pins ? Step.Version : Step.Ancestry : more ? Step.Advance : -6;
    case Step.Advance: return Step.Candidate;
    case Step.Version: return result === 3 ? Step.Ancestry : -7;
    case Step.Ancestry: return ok ? Step.RecheckRoot : result === 0 && (flags & Facts.Official) ? Step.Official : -8;
    case Step.Confirm: return ok ? Step.RecheckRoot : -8;
    case Step.RecheckHead: return !ok ? -9 : flags & Facts.Keeping ? Step.Unchanged : Step.Checkout;
    case Step.Verify: return ok ? Step.Updated : -10;
    case Step.Retain: return Step.RecheckRoot;
    case Step.Start: case Step.Fetch: case Step.FetchPins: case Step.Official: case Step.Checkout: return done + 1;
    default: return -11;
  }
  return enough ? Step.RetryInstalled : Step.Candidate;
}

const failures = [
  '',
  'Existing ComfyUI is not an independent managed Git checkout. Its files were preserved.',
  'ComfyUI contains local tracked changes or modified submodules. They were preserved; review them before repairing the core/frontend bundle.',
  'The ComfyUI checkout returned an invalid revision. Its files were preserved.',
  'Invalid reviewed ComfyUI commit.',
  'The reviewed ComfyUI release version is invalid.',
  'The reviewed ComfyUI requirements have no single compatible revision. The checkout was preserved.',
  'The reviewed native-node revision would downgrade ComfyUI. Its checkout was preserved; update the reviewed requirements first.',
  'ComfyUI has divergent or local commits. Its version was preserved; review it before retrying.',
  'ComfyUI changed during release verification. Its checkout was preserved.',
  'ComfyUI changed while switching revisions. Review the checkout before retrying.',
  'Invalid managed checkout policy.',
  'Could not verify the reviewed ComfyUI ancestry. Its checkout was preserved.',
];

function atLeast(left: string, right: string) {
  return (compareReviewedVersions(normalizeUmbraVersion(left), normalizeUmbraVersion(right))
    ?? compareUmbraVersions(left, right)) >= 0;
}

export function repairManagedComfyCheckout(
  toolDir: string,
  repository: string,
  installedVersion: string,
  minimumVersion: string,
  hooks: { git?: GitRunner; log?: (message: string) => void; minimumCommits?: string[] } = {},
): { previous: string; current: string } {
  const git: GitRunner = hooks.git || ((args, cwd) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
    return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || result.error?.message };
  });
  const checked = (args: string[]) => {
    const result = git(args, toolDir);
    if (result.status !== 0) throw new Error(`Managed ComfyUI repair failed: git ${args[0]}. ${result.stderr?.trim() || 'Review Git access and retry.'}`);
    return result.stdout.trim();
  };
  const next = inspectionRules()?.managedCheckoutStep ?? bootstrap;
  const commits = [...new Set(hooks.minimumCommits || [])];
  const ancestor = (base: string, revision: string) => {
    const { status } = git(['merge-base', '--is-ancestor', base, revision], toolDir);
    return status === 0 ? 1 : status === 1 ? 0 : 2;
  };
  const coverage = (revision: string) => {
    for (const commit of commits) {
      const result = ancestor(commit, revision);
      if (result !== 1) return result;
    }
    return 1;
  };
  const object = (id: string) => validMetadata('revision', id) || /^[a-f0-9]{64}$/.test(id);
  const fetch = (ref: string) => checked(['fetch', '--no-tags', repository, ref]);
  const installed = installedVersion || '0.0.0';
  let previous = '', target = '', index = 0;
  let flags = (atLeast(installed, minimumVersion) ? Facts.Sufficient : 0)
    | (validMetadata('core', minimumVersion) ? Facts.Valid : 0)
    | (validMetadata('core', installedVersion || '') ? Facts.Official : 0)
    | (commits.length ? Facts.Pinned : 0);

  let done: Step = Step.Start, result = 1;
  for (;;) {
    const step: number = next(done, flags, result, +(index < commits.length));
    result = 1;
    switch (step) {
      case Step.Root: case Step.RecheckRoot: {
        const root = checked(['rev-parse', '--show-toplevel']);
        result = +(isAbsolute(root) && sameGitCheckout(root, toolDir));
        break;
      }
      case Step.Clean: case Step.RecheckClean:
        result = +!checked(['status', '--porcelain', '--untracked-files=no']);
        break;
      case Step.Head:
        previous = checked(['rev-parse', 'HEAD']);
        result = +object(previous);
        break;
      case Step.Pins:
        hooks.log?.(`ComfyUI prior commit retained for recovery: ${previous}`);
        result = +reviewedPins(commits);
        break;
      case Step.Installed: case Step.RetryInstalled: result = coverage(previous); break;
      case Step.Fetch: fetch(`v${minimumVersion}`); break;
      case Step.Stable:
        // Keep this immutable object ID across subsequent FETCH_HEAD changes.
        target = checked(['rev-parse', 'FETCH_HEAD']);
        result = +object(target);
        break;
      case Step.FetchPins: for (const commit of commits) fetch(commit); break;
      case Step.Coverage: case Step.Candidate: result = coverage(target); break;
      case Step.Shallow: result = +(checked(['rev-parse', '--is-shallow-repository']) === 'true'); break;
      case Step.Deepen:
        hooks.log?.('Fetching complete ComfyUI history to verify reviewed native support.');
        checked(['fetch', '--unshallow', '--no-tags', repository]);
        break;
      case Step.Advance: target = commits[index++]; break;
      case Step.Version: {
        const version = reviewedCoreVersion(checked(['show', `${target}:comfyui_version.py`]));
        result = !version ? 0 : +atLeast(version, installed) | (+atLeast(version, minimumVersion) << 1);
        break;
      }
      case Step.Ancestry: result = ancestor(previous, target); break;
      case Step.Official: fetch(`v${installedVersion}`); break;
      case Step.Confirm:
        result = +(checked(['rev-parse', 'FETCH_HEAD']) === previous);
        if (result) hooks.log?.(`Verified official ComfyUI v${installedVersion} release before switching to reviewed v${minimumVersion}.`);
        break;
      case Step.Retain: flags |= Facts.Keeping; break;
      case Step.RecheckHead: result = +(checked(['rev-parse', 'HEAD']) === previous); break;
      // Never force checkout over user changes or untracked paths.
      case Step.Checkout: checked(['checkout', '--detach', target]); break;
      case Step.Verify: result = +(checked(['rev-parse', 'HEAD']) === target); break;
      case Step.Updated: return { previous, current: target };
      case Step.Unchanged: return { previous, current: previous };
      default: throw new Error(failures[-step] || 'Invalid managed checkout policy.');
    }
    done = step;
  }
}
